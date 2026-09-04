"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { authorize, AppError, resolveBranchId } from "@/lib/auth-helpers";
import { runAction, str, optionalStr, rows, type ActionState } from "@/lib/action-utils";
import { allocateFefo, applyMovement } from "@/server/inventory";
import { nextReceiptNumber, withNumberRetry } from "@/lib/numbering";
import { PaymentMethod, StockMovementType } from "@/generated/prisma/enums";
import { can } from "@/lib/permissions";
import { round2, toNumber, formatMoney } from "@/lib/money";
import { FEFO_OVERRIDE_REASONS, type FefoOverrideReason } from "@/lib/constants";
import { audit, auditTx } from "@/server/audit";
import { AuditCategory } from "@/generated/prisma/enums";

/**
 * Retail sale (architecture section 5.1).
 *
 * Prices are re-read from the catalog server-side — the browser only sends
 * product ids and quantities, so a tampered cart cannot change what is charged.
 */
export async function createSale(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let saleId: string | null = null;

  const result = await runAction(async () => {
    const user = await authorize("pos.operate");
    const branchId = resolveBranchId(user, str(formData, "branchId") || null);

    const cart = rows(formData, "items")
      .map((row) => ({
        productId: row.productId,
        quantity: Math.trunc(Number(row.quantity || 0)),
        batchId: row.batchId || null,
        overrideReason: (row.overrideReason || null) as FefoOverrideReason | null,
      }))
      .filter((line) => line.productId && line.quantity > 0);

    if (cart.length === 0) throw new AppError("The cart is empty.");

    // Collapse duplicate scans of the same product into one line.
    const merged = new Map<string, (typeof cart)[number]>();
    for (const line of cart) {
      const key = `${line.productId}:${line.batchId ?? "fefo"}`;
      const existing = merged.get(key);
      if (existing) existing.quantity += line.quantity;
      else merged.set(key, { ...line });
    }
    const lines = [...merged.values()];

    for (const line of lines) {
      if (line.batchId && !line.overrideReason) {
        throw new AppError(
          "Overriding the FEFO batch requires a reason code (business rule, section 6).",
        );
      }
      if (line.overrideReason && !FEFO_OVERRIDE_REASONS.includes(line.overrideReason)) {
        throw new AppError("Unknown FEFO override reason.");
      }
    }

    const products = await db.product.findMany({
      where: { id: { in: lines.map((line) => line.productId) }, isActive: true },
    });
    if (products.length !== new Set(lines.map((l) => l.productId)).size) {
      throw new AppError("One or more products are no longer available for sale.");
    }
    const productById = new Map(products.map((product) => [product.id, product]));

    // Business rule: controlled substances need pharmacist sign-off.
    const controlled = products.filter((product) => product.isControlled);
    let approvedById: string | null = null;
    if (controlled.length > 0) {
      if (!can(user.role, "controlled.approve")) {
        throw new AppError(
          `This sale contains a controlled substance (${controlled
            .map((p) => p.genericName)
            .join(", ")}). A pharmacist must complete it.`,
        );
      }
      approvedById = user.id;
    }

    const discountRequested = round2(Number(formData.get("discountAmount") ?? 0));
    if (discountRequested > 0 && !can(user.role, "sale.discount")) {
      throw new AppError("You do not have permission to apply a discount.");
    }
    if (discountRequested < 0) throw new AppError("Discount cannot be negative.");

    const customerId = optionalStr(formData, "customerId");
    const prescriber = optionalStr(formData, "prescriber");
    const notes = optionalStr(formData, "notes");

    const payments = rows(formData, "payments")
      .map((row) => ({
        method: row.method as PaymentMethod,
        amount: round2(Number(row.amount || 0)),
        reference: row.reference?.trim() || null,
      }))
      .filter((payment) => payment.amount > 0);

    if (payments.length === 0) throw new AppError("Record at least one payment.");
    for (const payment of payments) {
      if (!Object.values(PaymentMethod).includes(payment.method)) {
        throw new AppError("Unknown payment method.");
      }
      if (payment.method !== PaymentMethod.CASH && !payment.reference) {
        throw new AppError("Card and mobile-money payments need a transaction reference.");
      }
    }

    const branch = await db.branch.findUniqueOrThrow({ where: { id: branchId } });

    const sale = await withNumberRetry(() =>
      db.$transaction(async (tx) => {
        const saleItems: Array<{
          productId: string;
          batchId: string;
          quantity: number;
          unitPrice: number;
          lineTotal: number;
        }> = [];

        for (const line of lines) {
          const product = productById.get(line.productId)!;
          const unitPrice = toNumber(product.retailPrice);

          // FEFO: one cart line can span several batches.
          const allocations = await allocateFefo(tx, {
            productId: line.productId,
            branchId,
            quantity: line.quantity,
            preferredBatchId: line.batchId,
          });

          for (const allocation of allocations) {
            saleItems.push({
              productId: line.productId,
              batchId: allocation.batchId,
              quantity: allocation.quantity,
              unitPrice,
              lineTotal: round2(allocation.quantity * unitPrice),
            });
          }
        }

        const subtotal = round2(saleItems.reduce((total, item) => total + item.lineTotal, 0));
        const discountAmount = Math.min(discountRequested, subtotal);
        const totalAmount = round2(subtotal - discountAmount);

        const paid = round2(payments.reduce((total, payment) => total + payment.amount, 0));
        if (paid + 0.001 < totalAmount) {
          throw new AppError(
            `Payments (${formatMoney(paid)}) do not cover the total (${formatMoney(totalAmount)}).`,
          );
        }
        const nonCash = payments.filter((p) => p.method !== PaymentMethod.CASH);
        const nonCashTotal = round2(nonCash.reduce((total, p) => total + p.amount, 0));
        if (nonCashTotal > totalAmount + 0.001) {
          throw new AppError("Card and mobile-money payments cannot exceed the amount due.");
        }

        const created = await tx.sale.create({
          data: {
            receiptNumber: await nextReceiptNumber(tx, branch.code),
            branchId,
            customerId,
            userId: user.id,
            approvedById,
            prescriber,
            notes,
            subtotal,
            discountAmount,
            totalAmount,
            items: { create: saleItems },
            payments: {
              create: payments.map((payment) => ({
                method: payment.method,
                amount: payment.amount,
                reference: payment.reference,
                userId: user.id,
              })),
            },
          },
        });

        // Ledger: one movement per batch drawn, referencing the sale.
        for (const item of saleItems) {
          await applyMovement(tx, {
            batchId: item.batchId,
            branchId,
            type: StockMovementType.SALE_OUT,
            quantity: -item.quantity,
            userId: user.id,
            referenceId: created.id,
            reason:
              lines.find((line) => line.productId === item.productId)?.overrideReason ?? null,
          });
        }

        await auditTx(tx, user, {
          category: AuditCategory.SALE,
          action: "SALE_COMPLETED",
          entityType: "Sale",
          entityId: created.id,
          branchId,
          detail: `${created.receiptNumber} — ${saleItems.length} batch line(s), total ${totalAmount}`,
          metadata: {
            receiptNumber: created.receiptNumber,
            subtotal,
            discountAmount,
            totalAmount,
            customerId,
            controlledApprovedBy: approvedById,
            payments: payments.map((payment) => ({
              method: payment.method,
              amount: payment.amount,
              reference: payment.reference,
            })),
            lines: saleItems.map((item) => ({
              productId: item.productId,
              batchId: item.batchId,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
            })),
            fefoOverrides: lines
              .filter((line) => line.batchId)
              .map((line) => ({
                productId: line.productId,
                batchId: line.batchId,
                reason: line.overrideReason,
              })),
          },
        });

        return created;
      }),
    );

    saleId = sale.id;
  });

  if (result.error) return result;

  revalidatePath("/pos");
  revalidatePath("/sales");
  revalidatePath("/inventory");
  redirect(`/sales/${saleId}?new=1`);
}

/** Quick customer capture from the POS (loyalty / refill tracking, section 3.5). */
export async function quickCreateCustomer(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runAction(async () => {
    const user = await authorize("customer.manage");
    const name = optionalStr(formData, "name");
    const phone = optionalStr(formData, "phone");
    if (!name && !phone) throw new AppError("Enter at least a name or a phone number.");

    const customer = await db.customer.create({
      data: { name, phone, email: optionalStr(formData, "email") },
    });
    await audit(user, {
      category: AuditCategory.SALE,
      action: "CUSTOMER_CREATED",
      entityType: "Customer",
      entityId: customer.id,
      detail: name ?? phone ?? customer.id,
    });
    revalidatePath("/pos");
    revalidatePath("/customers");
    return { success: `Customer saved (${customer.name ?? customer.phone}).` };
  });
}

/**
 * Void a completed sale: reverses every batch it drew, back through the ledger.
 * The original sale is kept and flagged, never deleted (audit trail, section 3.8).
 */
export async function voidSale(formData: FormData): Promise<void> {
  const user = await authorize("sale.void");
  const id = str(formData, "id");
  const reason = str(formData, "reason") || "Voided at the counter";

  await db.$transaction(async (tx) => {
    const sale = await tx.sale.findUnique({ where: { id }, include: { items: true } });
    if (!sale) throw new AppError("Sale not found.");
    if (sale.isVoided) throw new AppError("This sale is already voided.");

    for (const item of sale.items) {
      await applyMovement(tx, {
        batchId: item.batchId,
        branchId: sale.branchId,
        type: StockMovementType.RETURN_IN,
        quantity: item.quantity,
        userId: user.id,
        referenceId: sale.id,
        reason: `Void of ${sale.receiptNumber}: ${reason}`,
      });
    }

    await tx.sale.update({
      where: { id },
      data: { isVoided: true, notes: [sale.notes, `VOIDED: ${reason}`].filter(Boolean).join(" | ") },
    });

    await auditTx(tx, user, {
      category: AuditCategory.SALE,
      action: "SALE_VOIDED",
      entityType: "Sale",
      entityId: sale.id,
      branchId: sale.branchId,
      detail: `${sale.receiptNumber} — ${reason}`,
      metadata: {
        receiptNumber: sale.receiptNumber,
        reason,
        restoredLines: sale.items.map((item) => ({
          batchId: item.batchId,
          quantity: item.quantity,
        })),
      },
    });
  });

  revalidatePath("/sales");
  revalidatePath(`/sales/${id}`);
  revalidatePath("/inventory");
}
