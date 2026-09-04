"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { authorize, AppError, resolveBranchId } from "@/lib/auth-helpers";
import { runAction, str, optionalStr, rows, type ActionState } from "@/lib/action-utils";
import { allocateFefo, applyMovement } from "@/server/inventory";
import { creditPosition } from "@/server/credit";
import { audit, auditTx } from "@/server/audit";
import {
  nextInvoiceNumber,
  nextWholesaleOrderNumber,
  withNumberRetry,
} from "@/lib/numbering";
import {
  AuditCategory,
  InvoiceStatus,
  StockMovementType,
  WholesaleOrderStatus,
} from "@/generated/prisma/enums";
import { can } from "@/lib/permissions";
import { round2, toNumber, formatMoney } from "@/lib/money";
import { dueDateFromTerms } from "@/lib/constants";

/**
 * Wholesale workflow (architecture section 5.2):
 *   order placed -> credit checked -> approved -> picked (FEFO, stock out)
 *   -> invoiced with terms -> dispatched -> delivered -> payments over time.
 */

export async function createWholesaleOrder(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  let created: string | null = null;

  const result = await runAction(async () => {
    const user = await authorize("wholesale.create");

    const clientId = str(formData, "clientId");
    if (!clientId) throw new AppError("Choose a business client.");

    const branchId = resolveBranchId(user, str(formData, "branchId") || null);
    const notes = optionalStr(formData, "notes");
    const discountAmount = round2(Number(formData.get("discountAmount") ?? 0));
    if (discountAmount < 0) throw new AppError("Discount cannot be negative.");

    const requested = rows(formData, "items")
      .map((row) => ({
        productId: row.productId,
        quantity: Math.trunc(Number(row.quantity || 0)),
        unitPrice: round2(Number(row.unitPrice || 0)),
      }))
      .filter((line) => line.productId && line.quantity > 0);

    if (requested.length === 0) throw new AppError("Add at least one line item.");

    const client = await db.businessClient.findUnique({ where: { id: clientId } });
    if (!client) throw new AppError("Business client not found.");
    if (!client.isActive) throw new AppError("This client account is inactive.");

    const products = await db.product.findMany({
      where: { id: { in: requested.map((line) => line.productId) }, isActive: true },
    });
    const productById = new Map(products.map((product) => [product.id, product]));
    if (products.length !== new Set(requested.map((line) => line.productId)).size) {
      throw new AppError("One or more products are no longer available.");
    }

    // Sales reps may quote below list, but never below zero, and the wholesale
    // list price is the default when nothing sensible was sent.
    const items = requested.map((line) => {
      const product = productById.get(line.productId)!;
      const unitPrice = line.unitPrice > 0 ? line.unitPrice : toNumber(product.wholesalePrice);
      return {
        productId: line.productId,
        quantity: line.quantity,
        unitPrice,
        lineTotal: round2(line.quantity * unitPrice),
      };
    });

    const subtotal = round2(items.reduce((total, item) => total + item.lineTotal, 0));
    const discount = Math.min(discountAmount, subtotal);
    const totalAmount = round2(subtotal - discount);

    // Business rule: block orders that would exceed the client's credit limit.
    const position = await creditPosition(clientId);
    const wouldExceed = round2(position.exposure + totalAmount) > position.creditLimit;
    const overrideRequested = formData.get("creditOverride") === "on";

    if (wouldExceed && !overrideRequested) {
      throw new AppError(
        `This order (${formatMoney(totalAmount)}) would take ${client.businessName} to ` +
          `${formatMoney(position.exposure + totalAmount)} against a credit limit of ` +
          `${formatMoney(position.creditLimit)}. A manager must approve the override.`,
      );
    }
    if (wouldExceed && overrideRequested && !can(user.role, "wholesale.approve")) {
      throw new AppError(
        "Only a manager can override the credit limit. Save the order and ask for approval.",
      );
    }

    const branch = await db.branch.findUniqueOrThrow({ where: { id: branchId } });

    const order = await withNumberRetry(() =>
      db.$transaction(async (tx) => {
        const orderNumber = await nextWholesaleOrderNumber(tx, branch.code);
        const record = await tx.wholesaleOrder.create({
          data: {
            orderNumber,
            clientId,
            branchId,
            userId: user.id,
            status: WholesaleOrderStatus.PENDING_APPROVAL,
            subtotal,
            discountAmount: discount,
            totalAmount,
            creditOverride: wouldExceed,
            notes,
            items: { create: items },
          },
        });

        await auditTx(tx, user, {
          category: AuditCategory.WHOLESALE,
          action: wouldExceed ? "WHOLESALE_ORDER_CREATED_OVER_LIMIT" : "WHOLESALE_ORDER_CREATED",
          entityType: "WholesaleOrder",
          entityId: record.id,
          branchId,
          detail: `${orderNumber} for ${client.businessName} — ${formatMoney(totalAmount)}`,
          metadata: {
            orderNumber,
            clientId,
            subtotal,
            discount,
            totalAmount,
            creditLimit: position.creditLimit,
            exposureBefore: position.exposure,
            creditOverride: wouldExceed,
            items,
          },
        });

        return record;
      }),
    );

    created = order.id;
  });

  if (result.error) return result;
  revalidatePath("/wholesale");
  redirect(`/wholesale/${created}`);
}

export async function approveWholesaleOrder(formData: FormData): Promise<void> {
  const user = await authorize("wholesale.approve");
  const id = str(formData, "id");

  const order = await db.wholesaleOrder.findUniqueOrThrow({
    where: { id },
    include: { client: { select: { businessName: true } } },
  });
  if (order.status !== WholesaleOrderStatus.PENDING_APPROVAL) {
    redirect(`/wholesale/${id}?error=status`);
  }

  await db.wholesaleOrder.update({
    where: { id },
    data: { status: WholesaleOrderStatus.APPROVED, approvedById: user.id },
  });

  await audit(user, {
    category: AuditCategory.WHOLESALE,
    action: order.creditOverride ? "WHOLESALE_ORDER_APPROVED_CREDIT_OVERRIDE" : "WHOLESALE_ORDER_APPROVED",
    entityType: "WholesaleOrder",
    entityId: id,
    branchId: order.branchId,
    detail: `${order.orderNumber} for ${order.client.businessName}`,
    metadata: { creditOverride: order.creditOverride, totalAmount: toNumber(order.totalAmount) },
  });

  revalidatePath("/wholesale");
  revalidatePath(`/wholesale/${id}`);
}

/**
 * Pick the order from warehouse stock. FEFO assigns the batch for every line
 * and the stock leaves through the ledger. A line that needs more than one
 * batch is split into separate order items so the batch trail stays exact.
 */
export async function pickWholesaleOrder(formData: FormData): Promise<void> {
  const user = await authorize("wholesale.fulfil");
  const id = str(formData, "id");

  await db.$transaction(async (tx) => {
    const order = await tx.wholesaleOrder.findUnique({
      where: { id },
      include: { items: true, client: { select: { businessName: true } } },
    });
    if (!order) throw new AppError("Order not found.");
    if (order.status !== WholesaleOrderStatus.APPROVED) {
      throw new AppError("Only approved orders can be picked.");
    }

    for (const item of order.items) {
      const allocations = await allocateFefo(tx, {
        productId: item.productId,
        branchId: order.branchId,
        quantity: item.quantity,
      });

      // First allocation updates the existing line; the rest become new lines.
      const [first, ...rest] = allocations;
      await tx.wholesaleOrderItem.update({
        where: { id: item.id },
        data: {
          batchId: first.batchId,
          quantity: first.quantity,
          lineTotal: round2(first.quantity * toNumber(item.unitPrice)),
        },
      });

      for (const allocation of rest) {
        await tx.wholesaleOrderItem.create({
          data: {
            orderId: order.id,
            productId: item.productId,
            batchId: allocation.batchId,
            quantity: allocation.quantity,
            unitPrice: item.unitPrice,
            lineTotal: round2(allocation.quantity * toNumber(item.unitPrice)),
          },
        });
      }

      for (const allocation of allocations) {
        await applyMovement(tx, {
          batchId: allocation.batchId,
          branchId: order.branchId,
          type: StockMovementType.WHOLESALE_OUT,
          quantity: -allocation.quantity,
          userId: user.id,
          referenceId: order.id,
          reason: `Picked for ${order.orderNumber}`,
        });
      }
    }

    await tx.wholesaleOrder.update({
      where: { id },
      data: { status: WholesaleOrderStatus.PICKED },
    });

    await auditTx(tx, user, {
      category: AuditCategory.WHOLESALE,
      action: "WHOLESALE_ORDER_PICKED",
      entityType: "WholesaleOrder",
      entityId: id,
      branchId: order.branchId,
      detail: `${order.orderNumber} picked from ${order.client.businessName}'s order`,
    });
  });

  revalidatePath("/wholesale");
  revalidatePath(`/wholesale/${id}`);
  revalidatePath("/inventory");
}

/** Issue the invoice with the client's payment terms (architecture section 5.2). */
export async function invoiceWholesaleOrder(formData: FormData): Promise<void> {
  const user = await authorize("invoice.manage");
  const id = str(formData, "id");

  await withNumberRetry(() =>
    db.$transaction(async (tx) => {
      const order = await tx.wholesaleOrder.findUnique({
        where: { id },
        include: { client: true, invoice: true },
      });
      if (!order) throw new AppError("Order not found.");
      if (order.invoice) throw new AppError("This order is already invoiced.");
      if (
        order.status !== WholesaleOrderStatus.PICKED &&
        order.status !== WholesaleOrderStatus.DISPATCHED &&
        order.status !== WholesaleOrderStatus.DELIVERED
      ) {
        throw new AppError("Pick the order before invoicing it.");
      }

      const invoice = await tx.invoice.create({
        data: {
          orderId: order.id,
          invoiceNumber: await nextInvoiceNumber(tx),
          totalAmount: order.totalAmount,
          dueDate: dueDateFromTerms(order.client.paymentTerms),
        },
      });

      await auditTx(tx, user, {
        category: AuditCategory.FINANCE,
        action: "INVOICE_ISSUED",
        entityType: "Invoice",
        entityId: invoice.id,
        branchId: order.branchId,
        detail: `${invoice.invoiceNumber} for ${order.orderNumber} — ${formatMoney(
          toNumber(order.totalAmount),
        )}, due ${invoice.dueDate.toDateString()}`,
        metadata: {
          invoiceNumber: invoice.invoiceNumber,
          orderNumber: order.orderNumber,
          clientId: order.clientId,
          totalAmount: toNumber(order.totalAmount),
          terms: order.client.paymentTerms,
          dueDate: invoice.dueDate.toISOString(),
        },
      });
    }),
  );

  revalidatePath(`/wholesale/${id}`);
  revalidatePath("/invoices");
}

export async function setWholesaleFulfilment(formData: FormData): Promise<void> {
  const user = await authorize("wholesale.fulfil");
  const id = str(formData, "id");
  const status = str(formData, "status") as WholesaleOrderStatus;

  const order = await db.wholesaleOrder.findUniqueOrThrow({ where: { id } });

  const allowed: Partial<Record<WholesaleOrderStatus, WholesaleOrderStatus[]>> = {
    PICKED: [WholesaleOrderStatus.DISPATCHED],
    DISPATCHED: [WholesaleOrderStatus.DELIVERED],
  };
  if (!allowed[order.status]?.includes(status)) {
    redirect(`/wholesale/${id}?error=status`);
  }

  await db.wholesaleOrder.update({
    where: { id },
    data: {
      status,
      ...(status === WholesaleOrderStatus.DISPATCHED ? { dispatchedDate: new Date() } : {}),
      ...(status === WholesaleOrderStatus.DELIVERED ? { deliveredDate: new Date() } : {}),
    },
  });

  await audit(user, {
    category: AuditCategory.WHOLESALE,
    action: `WHOLESALE_ORDER_${status}`,
    entityType: "WholesaleOrder",
    entityId: id,
    branchId: order.branchId,
    detail: `${order.orderNumber}: ${order.status} -> ${status}`,
  });

  revalidatePath("/wholesale");
  revalidatePath(`/wholesale/${id}`);
}

/** Cancel an order. Anything already picked is returned to stock. */
export async function cancelWholesaleOrder(formData: FormData): Promise<void> {
  const user = await authorize("wholesale.approve");
  const id = str(formData, "id");
  const reason = str(formData, "reason") || "Cancelled by back office";

  await db.$transaction(async (tx) => {
    const order = await tx.wholesaleOrder.findUnique({
      where: { id },
      include: { items: true, invoice: true },
    });
    if (!order) throw new AppError("Order not found.");
    if (order.status === WholesaleOrderStatus.CANCELLED) {
      throw new AppError("This order is already cancelled.");
    }
    if (order.invoice && order.invoice.status !== InvoiceStatus.CANCELLED) {
      throw new AppError("Cancel the invoice first — an issued invoice is a financial record.");
    }

    const stockWasTaken =
      order.status === WholesaleOrderStatus.PICKED ||
      order.status === WholesaleOrderStatus.DISPATCHED ||
      order.status === WholesaleOrderStatus.DELIVERED;

    if (stockWasTaken) {
      for (const item of order.items) {
        if (!item.batchId) continue;
        await applyMovement(tx, {
          batchId: item.batchId,
          branchId: order.branchId,
          type: StockMovementType.RETURN_IN,
          quantity: item.quantity,
          userId: user.id,
          referenceId: order.id,
          reason: `Cancelled ${order.orderNumber}: ${reason}`,
        });
      }
    }

    await tx.wholesaleOrder.update({
      where: { id },
      data: { status: WholesaleOrderStatus.CANCELLED },
    });

    await auditTx(tx, user, {
      category: AuditCategory.WHOLESALE,
      action: "WHOLESALE_ORDER_CANCELLED",
      entityType: "WholesaleOrder",
      entityId: id,
      branchId: order.branchId,
      detail: `${order.orderNumber} — ${reason}`,
      metadata: { reason, stockReturned: stockWasTaken },
    });
  });

  revalidatePath("/wholesale");
  revalidatePath(`/wholesale/${id}`);
  revalidatePath("/inventory");
}
