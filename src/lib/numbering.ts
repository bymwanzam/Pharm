import type { Prisma } from "@/generated/prisma/client";

export type Tx = Prisma.TransactionClient;

/**
 * Human-readable document numbers: `RCP-ACC-20260903-0007`.
 *
 * The sequence is derived from the count of documents already issued today, so
 * it stays readable without a separate counter table. Two cashiers finalising
 * a sale in the same millisecond can collide on the unique index; callers wrap
 * the write in `withNumberRetry`, which re-derives the number and tries again.
 */
function stamp(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function format(prefix: string, branchCode: string | null, seq: number): string {
  const parts = [prefix, branchCode, stamp(), String(seq).padStart(4, "0")].filter(Boolean);
  return parts.join("-");
}

export async function nextReceiptNumber(tx: Tx, branchCode: string): Promise<string> {
  const count = await tx.sale.count({ where: { createdAt: { gte: startOfToday() } } });
  return format("RCP", branchCode, count + 1);
}

export async function nextPurchaseOrderNumber(tx: Tx, branchCode: string): Promise<string> {
  const count = await tx.purchaseOrder.count({ where: { orderDate: { gte: startOfToday() } } });
  return format("PO", branchCode, count + 1);
}

export async function nextGrnNumber(tx: Tx, branchCode: string): Promise<string> {
  const count = await tx.goodsReceivedNote.count({
    where: { receivedDate: { gte: startOfToday() } },
  });
  return format("GRN", branchCode, count + 1);
}

export async function nextWholesaleOrderNumber(tx: Tx, branchCode: string): Promise<string> {
  const count = await tx.wholesaleOrder.count({ where: { orderDate: { gte: startOfToday() } } });
  return format("WO", branchCode, count + 1);
}

export async function nextInvoiceNumber(tx: Tx): Promise<string> {
  const count = await tx.invoice.count({ where: { issueDate: { gte: startOfToday() } } });
  return format("INV", null, count + 1);
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}

/** Retry a write that can lose a race on a generated document number. */
export async function withNumberRetry<T>(fn: () => Promise<T>, attempts = 5): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 25 * (i + 1)));
    }
  }
  throw lastError;
}
