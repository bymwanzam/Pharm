import "server-only";
import { db } from "@/lib/db";
import { InvoiceStatus, WholesaleOrderStatus } from "@/generated/prisma/enums";
import { round2, toNumber } from "@/lib/money";
import type { Tx } from "@/lib/numbering";

/**
 * Wholesale credit exposure (architecture sections 3.4 and 6).
 *
 * A client's exposure is what they already owe on issued invoices, plus the
 * value of orders that are approved/in flight but not yet invoiced. An order
 * that would push exposure past the credit limit is blocked pending a manager
 * override.
 */
export type CreditPosition = {
  creditLimit: number;
  outstandingInvoices: number;
  uninvoicedOrders: number;
  exposure: number;
  available: number;
};

const OPEN_INVOICE_STATUSES = [
  InvoiceStatus.UNPAID,
  InvoiceStatus.PARTIALLY_PAID,
  InvoiceStatus.OVERDUE,
];

const IN_FLIGHT_ORDER_STATUSES = [
  WholesaleOrderStatus.PENDING_APPROVAL,
  WholesaleOrderStatus.APPROVED,
  WholesaleOrderStatus.PICKED,
  WholesaleOrderStatus.DISPATCHED,
];

export async function creditPosition(
  clientId: string,
  client?: Tx,
): Promise<CreditPosition> {
  const prisma = client ?? db;

  const [record, invoices, orders] = await Promise.all([
    prisma.businessClient.findUniqueOrThrow({
      where: { id: clientId },
      select: { creditLimit: true },
    }),
    prisma.invoice.findMany({
      where: { status: { in: OPEN_INVOICE_STATUSES }, order: { clientId } },
      select: { totalAmount: true, amountPaid: true },
    }),
    prisma.wholesaleOrder.findMany({
      where: { clientId, status: { in: IN_FLIGHT_ORDER_STATUSES }, invoice: { is: null } },
      select: { totalAmount: true },
    }),
  ]);

  const outstandingInvoices = round2(
    invoices.reduce(
      (total, invoice) => total + toNumber(invoice.totalAmount) - toNumber(invoice.amountPaid),
      0,
    ),
  );
  const uninvoicedOrders = round2(
    orders.reduce((total, order) => total + toNumber(order.totalAmount), 0),
  );

  const creditLimit = toNumber(record.creditLimit);
  const exposure = round2(outstandingInvoices + uninvoicedOrders);

  return {
    creditLimit,
    outstandingInvoices,
    uninvoicedOrders,
    exposure,
    available: round2(creditLimit - exposure),
  };
}

/** Aging buckets for the receivables report (architecture section 3.4). */
export type AgingBuckets = {
  current: number;
  days30: number;
  days60: number;
  days90: number;
  older: number;
  total: number;
};

export function bucketByAge(
  invoices: Array<{ dueDate: Date; totalAmount: unknown; amountPaid: unknown }>,
  asOf = new Date(),
): AgingBuckets {
  const buckets: AgingBuckets = {
    current: 0,
    days30: 0,
    days60: 0,
    days90: 0,
    older: 0,
    total: 0,
  };

  for (const invoice of invoices) {
    const balance = toNumber(invoice.totalAmount as never) - toNumber(invoice.amountPaid as never);
    if (balance <= 0) continue;

    const overdueDays = Math.floor(
      (asOf.getTime() - new Date(invoice.dueDate).getTime()) / 86_400_000,
    );

    if (overdueDays <= 0) buckets.current += balance;
    else if (overdueDays <= 30) buckets.days30 += balance;
    else if (overdueDays <= 60) buckets.days60 += balance;
    else if (overdueDays <= 90) buckets.days90 += balance;
    else buckets.older += balance;

    buckets.total += balance;
  }

  return {
    current: round2(buckets.current),
    days30: round2(buckets.days30),
    days60: round2(buckets.days60),
    days90: round2(buckets.days90),
    older: round2(buckets.older),
    total: round2(buckets.total),
  };
}
