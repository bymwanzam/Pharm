"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { authorize, AppError, resolveBranchId } from "@/lib/auth-helpers";
import {
  runAction,
  str,
  optionalStr,
  date,
  rows,
  type ActionState,
} from "@/lib/action-utils";
import { applyMovement } from "@/server/inventory";
import {
  nextGrnNumber,
  nextPurchaseOrderNumber,
  withNumberRetry,
} from "@/lib/numbering";
import { PurchaseOrderStatus, StockMovementType } from "@/generated/prisma/enums";
import { round2 } from "@/lib/money";
import { audit, auditTx } from "@/server/audit";
import { AuditCategory } from "@/generated/prisma/enums";

/**
 * Procurement workflow (architecture section 5.3):
 *   PO created -> ORDERED -> goods arrive -> GRN -> new Batches -> stock in.
 */

export async function createPurchaseOrder(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  let created: string | null = null;

  const result = await runAction(async () => {
    const user = await authorize("procurement.manage");

    const supplierId = str(formData, "supplierId");
    if (!supplierId) throw new AppError("Choose a supplier.");

    const branchId = resolveBranchId(user, str(formData, "branchId") || null);
    const expectedDate = date(formData, "expectedDate");
    const notes = optionalStr(formData, "notes");

    const items = rows(formData, "items")
      .filter((row) => row.productId && int2(row.quantityOrdered) > 0)
      .map((row) => ({
        productId: row.productId,
        quantityOrdered: int2(row.quantityOrdered),
        unitCost: round2(Number(row.unitCost || 0)),
      }));

    if (items.length === 0) throw new AppError("Add at least one line item with a quantity.");
    if (items.some((item) => item.unitCost < 0)) throw new AppError("Unit cost cannot be negative.");

    const branch = await db.branch.findUniqueOrThrow({ where: { id: branchId } });

    const order = await withNumberRetry(() =>
      db.$transaction(async (tx) => {
        const orderNumber = await nextPurchaseOrderNumber(tx, branch.code);
        const po = await tx.purchaseOrder.create({
          data: {
            orderNumber,
            supplierId,
            branchId,
            userId: user.id,
            status: PurchaseOrderStatus.DRAFT,
            expectedDate,
            notes,
            items: { create: items },
          },
        });
        await auditTx(tx, user, {
          category: AuditCategory.PROCUREMENT,
          action: "PURCHASE_ORDER_CREATED",
          entityType: "PurchaseOrder",
          entityId: po.id,
          branchId,
          detail: `${orderNumber} — ${items.length} line(s)`,
          metadata: {
            orderNumber,
            supplierId,
            value: round2(items.reduce((t, i) => t + i.quantityOrdered * i.unitCost, 0)),
            items,
          },
        });
        return po;
      }),
    );

    created = order.id;
  });

  if (result.error) return result;
  revalidatePath("/procurement");
  redirect(`/procurement/${created}`);
}

export async function setPurchaseOrderStatus(formData: FormData): Promise<void> {
  const user = await authorize("procurement.manage");
  const id = str(formData, "id");
  const status = str(formData, "status") as PurchaseOrderStatus;

  const order = await db.purchaseOrder.findUniqueOrThrow({ where: { id } });

  const allowed: Record<string, PurchaseOrderStatus[]> = {
    DRAFT: [PurchaseOrderStatus.ORDERED, PurchaseOrderStatus.CANCELLED],
    ORDERED: [PurchaseOrderStatus.CANCELLED],
    PARTIALLY_RECEIVED: [PurchaseOrderStatus.CANCELLED],
  };

  if (!allowed[order.status]?.includes(status)) {
    redirect(`/procurement/${id}?error=transition`);
  }

  await db.purchaseOrder.update({ where: { id }, data: { status } });
  await audit(user, {
    category: AuditCategory.PROCUREMENT,
    action: status === PurchaseOrderStatus.CANCELLED ? "PURCHASE_ORDER_CANCELLED" : "PURCHASE_ORDER_SENT",
    entityType: "PurchaseOrder",
    entityId: id,
    branchId: order.branchId,
    detail: `${order.orderNumber}: ${order.status} -> ${status}`,
    metadata: { status: { from: order.status, to: status } },
  });
  revalidatePath("/procurement");
  revalidatePath(`/procurement/${id}`);
}

/**
 * Goods Received Note. Each received line creates (or reuses) a Batch with its
 * own expiry, then brings stock in through the ledger — never by touching
 * `Stock.quantity` directly.
 */
export async function receiveGoods(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(async () => {
    const user = await authorize("procurement.receive");

    const purchaseOrderId = str(formData, "purchaseOrderId");
    const notes = optionalStr(formData, "notes");
    const receivedDate = date(formData, "receivedDate") ?? new Date();

    const order = await db.purchaseOrder.findUnique({
      where: { id: purchaseOrderId },
      include: { items: true, branch: true },
    });
    if (!order) throw new AppError("Purchase order not found.");
    if (order.status === PurchaseOrderStatus.CANCELLED) {
      throw new AppError("This purchase order has been cancelled.");
    }
    if (order.status === PurchaseOrderStatus.DRAFT) {
      throw new AppError("Send the order to the supplier before receiving against it.");
    }
    if (order.status === PurchaseOrderStatus.RECEIVED) {
      throw new AppError("This purchase order is already fully received.");
    }

    const lines = rows(formData, "lines")
      .filter((row) => int2(row.quantity) > 0)
      .map((row) => ({
        itemId: row.itemId,
        quantity: int2(row.quantity),
        batchNumber: (row.batchNumber || "").trim(),
        expiryDate: row.expiryDate ? new Date(row.expiryDate) : null,
        unitCost: round2(Number(row.unitCost || 0)),
      }));

    if (lines.length === 0) throw new AppError("Enter a received quantity on at least one line.");

    for (const line of lines) {
      const item = order.items.find((candidate) => candidate.id === line.itemId);
      if (!item) throw new AppError("Unknown line item on this purchase order.");
      if (!line.batchNumber) throw new AppError("Every received line needs a batch number.");
      if (!line.expiryDate || Number.isNaN(line.expiryDate.getTime())) {
        throw new AppError("Every received line needs a valid expiry date.");
      }
      const outstanding = item.quantityOrdered - item.quantityReceived;
      if (line.quantity > outstanding) {
        throw new AppError(
          `Cannot receive ${line.quantity} — only ${outstanding} outstanding on that line.`,
        );
      }
    }

    await withNumberRetry(() =>
      db.$transaction(async (tx) => {
        const grn = await tx.goodsReceivedNote.create({
          data: {
            grnNumber: await nextGrnNumber(tx, order.branch.code),
            purchaseOrderId: order.id,
            branchId: order.branchId,
            userId: user.id,
            receivedDate,
            notes,
          },
        });

        for (const line of lines) {
          const item = order.items.find((candidate) => candidate.id === line.itemId)!;

          // Same product + batch number + supplier is the same physical batch;
          // top it up rather than creating a duplicate (schema unique key).
          const batch = await tx.batch.upsert({
            where: {
              productId_batchNumber_supplierId: {
                productId: item.productId,
                batchNumber: line.batchNumber,
                supplierId: order.supplierId,
              },
            },
            create: {
              productId: item.productId,
              batchNumber: line.batchNumber,
              expiryDate: line.expiryDate!,
              unitCost: line.unitCost || item.unitCost,
              supplierId: order.supplierId,
              receivedDate,
              goodsReceivedNoteId: grn.id,
            },
            update: {
              // A re-delivery of the same batch may correct the recorded cost.
              unitCost: line.unitCost || item.unitCost,
            },
          });

          await applyMovement(tx, {
            batchId: batch.id,
            branchId: order.branchId,
            type: StockMovementType.PURCHASE_IN,
            quantity: line.quantity,
            userId: user.id,
            referenceId: grn.id,
            reason: `GRN ${grn.grnNumber} against ${order.orderNumber}`,
          });

          await tx.purchaseOrderItem.update({
            where: { id: item.id },
            data: { quantityReceived: { increment: line.quantity } },
          });
        }

        await auditTx(tx, user, {
          category: AuditCategory.PROCUREMENT,
          action: "GOODS_RECEIVED",
          entityType: "GoodsReceivedNote",
          entityId: grn.id,
          branchId: order.branchId,
          detail: `${grn.grnNumber} against ${order.orderNumber} — ${lines.reduce(
            (total, line) => total + line.quantity,
            0,
          )} unit(s)`,
          metadata: {
            grnNumber: grn.grnNumber,
            purchaseOrder: order.orderNumber,
            supplierId: order.supplierId,
            lines: lines.map((line) => ({
              itemId: line.itemId,
              quantity: line.quantity,
              batchNumber: line.batchNumber,
              expiryDate: line.expiryDate?.toISOString() ?? null,
              unitCost: line.unitCost,
            })),
          },
        });

        // Recompute the header status from the line totals.
        const refreshed = await tx.purchaseOrderItem.findMany({
          where: { purchaseOrderId: order.id },
          select: { quantityOrdered: true, quantityReceived: true },
        });
        const fullyReceived = refreshed.every(
          (item) => item.quantityReceived >= item.quantityOrdered,
        );
        const anythingReceived = refreshed.some((item) => item.quantityReceived > 0);

        await tx.purchaseOrder.update({
          where: { id: order.id },
          data: {
            status: fullyReceived
              ? PurchaseOrderStatus.RECEIVED
              : anythingReceived
                ? PurchaseOrderStatus.PARTIALLY_RECEIVED
                : order.status,
          },
        });
      }),
    );

    revalidatePath("/procurement");
    revalidatePath(`/procurement/${order.id}`);
    revalidatePath("/inventory");
    return { success: "Goods received and stock updated." };
  });
}

function int2(value: string | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
}
