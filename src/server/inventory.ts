import "server-only";
import { db } from "@/lib/db";
import { AppError } from "@/lib/auth-helpers";
import type { Tx } from "@/lib/numbering";
import { StockMovementType } from "@/generated/prisma/enums";
import { toNumber } from "@/lib/money";
import { EXPIRY_ALERT_DAYS } from "@/lib/constants";

/**
 * The stock ledger.
 *
 * Business rule (architecture section 6): "Every stock change is logged in
 * StockMovement — no direct edits to Stock.quantity are allowed outside of this
 * ledger." `applyMovement` is the only function in the codebase that writes to
 * `Stock`, and it always writes a `StockMovement` in the same transaction.
 */

export type MovementInput = {
  batchId: string;
  branchId: string;
  type: StockMovementType;
  /** Signed: negative takes stock out, positive brings it in. */
  quantity: number;
  userId: string;
  reason?: string | null;
  referenceId?: string | null;
};

/** Movement types that must reduce stock, used to sanity-check the sign. */
const OUTBOUND: StockMovementType[] = [
  StockMovementType.SALE_OUT,
  StockMovementType.WHOLESALE_OUT,
  StockMovementType.TRANSFER_OUT,
  StockMovementType.ADJUSTMENT_LOSS,
  StockMovementType.EXPIRY_WRITE_OFF,
];

export async function applyMovement(tx: Tx, input: MovementInput) {
  const { batchId, branchId, type, quantity, userId } = input;

  if (!Number.isInteger(quantity) || quantity === 0) {
    throw new AppError("Stock movement quantity must be a non-zero whole number.");
  }
  const expectNegative = OUTBOUND.includes(type);
  if (expectNegative && quantity > 0) {
    throw new AppError(`${type} must be recorded as a negative quantity.`);
  }
  if (!expectNegative && quantity < 0) {
    throw new AppError(`${type} must be recorded as a positive quantity.`);
  }

  if (quantity < 0) {
    // Atomic guard: the row only updates if it still holds enough stock, so two
    // concurrent sales cannot both pass an availability check and oversell.
    const updated = await tx.stock.updateMany({
      where: { batchId, branchId, quantity: { gte: -quantity } },
      data: { quantity: { increment: quantity } },
    });
    if (updated.count !== 1) {
      throw new AppError(
        "Insufficient stock for this batch at this location. Refresh and try again.",
      );
    }
  } else {
    const updated = await tx.stock.updateMany({
      where: { batchId, branchId },
      data: { quantity: { increment: quantity } },
    });
    if (updated.count === 0) {
      await tx.stock.create({ data: { batchId, branchId, quantity } });
    }
  }

  return tx.stockMovement.create({
    data: {
      batchId,
      branchId,
      type,
      quantity,
      reason: input.reason ?? null,
      userId,
      referenceId: input.referenceId ?? null,
    },
  });
}

// ------------------------------------------------------------
// FEFO allocation
// ------------------------------------------------------------

export type Allocation = {
  batchId: string;
  batchNumber: string;
  expiryDate: Date;
  quantity: number;
  unitCost: number;
};

type AllocateOptions = {
  productId: string;
  branchId: string;
  quantity: number;
  /** Manual batch override — requires a reason code (business rule, section 6). */
  preferredBatchId?: string | null;
  /** Allow allocating batches that have already expired (write-offs only). */
  includeExpired?: boolean;
};

/**
 * First-Expired-First-Out allocation. Returns the batches to draw from, in
 * order, or throws when the location cannot cover the quantity.
 */
export async function allocateFefo(tx: Tx, opts: AllocateOptions): Promise<Allocation[]> {
  const { productId, branchId, quantity, preferredBatchId, includeExpired = false } = opts;

  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new AppError("Quantity must be a whole number greater than zero.");
  }

  const rows = await tx.stock.findMany({
    where: {
      branchId,
      quantity: { gt: 0 },
      batch: {
        productId,
        ...(includeExpired ? {} : { expiryDate: { gt: new Date() } }),
      },
    },
    include: {
      batch: {
        select: { id: true, batchNumber: true, expiryDate: true, unitCost: true },
      },
    },
    orderBy: [{ batch: { expiryDate: "asc" } }, { batch: { receivedDate: "asc" } }],
  });

  if (preferredBatchId) {
    const index = rows.findIndex((row) => row.batchId === preferredBatchId);
    if (index === -1) {
      throw new AppError("The selected batch has no available stock at this location.");
    }
    const [preferred] = rows.splice(index, 1);
    rows.unshift(preferred);
  }

  const allocations: Allocation[] = [];
  let outstanding = quantity;

  for (const row of rows) {
    if (outstanding <= 0) break;
    const take = Math.min(outstanding, row.quantity);
    allocations.push({
      batchId: row.batchId,
      batchNumber: row.batch.batchNumber,
      expiryDate: row.batch.expiryDate,
      quantity: take,
      unitCost: toNumber(row.batch.unitCost),
    });
    outstanding -= take;
  }

  if (outstanding > 0) {
    const available = quantity - outstanding;
    throw new AppError(
      `Insufficient stock: ${available} available, ${quantity} requested${
        includeExpired ? "" : " (expired batches are excluded)"
      }.`,
    );
  }

  return allocations;
}

/** Non-transactional availability lookup for the POS/order screens. */
export async function availableQuantity(productId: string, branchId: string): Promise<number> {
  const result = await db.stock.aggregate({
    _sum: { quantity: true },
    where: {
      branchId,
      quantity: { gt: 0 },
      batch: { productId, expiryDate: { gt: new Date() } },
    },
  });
  return result._sum.quantity ?? 0;
}

export function expiryCutoff(days = EXPIRY_ALERT_DAYS): Date {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() + days);
  return cutoff;
}

/**
 * Availability for a set of products at one branch, keyed by product id.
 * Used by the POS and wholesale order builders to show live stock.
 */
export async function availabilityMap(
  productIds: string[],
  branchId: string,
): Promise<Record<string, number>> {
  if (productIds.length === 0) return {};
  const rows = await db.stock.findMany({
    where: {
      branchId,
      quantity: { gt: 0 },
      batch: { productId: { in: productIds }, expiryDate: { gt: new Date() } },
    },
    select: { quantity: true, batch: { select: { productId: true } } },
  });
  const map: Record<string, number> = {};
  for (const row of rows) {
    map[row.batch.productId] = (map[row.batch.productId] ?? 0) + row.quantity;
  }
  return map;
}
