import "server-only";
import { db } from "@/lib/db";
import { round2, toNumber } from "@/lib/money";
import { toDateInput } from "@/lib/format";
import type { SessionUser } from "@/lib/auth-helpers";
import { StockMovementType, WholesaleOrderStatus } from "@/generated/prisma/enums";

/**
 * Reporting queries (architecture section 3.7).
 *
 * Reports read the same tables the transactions write — there is no separate
 * warehouse — so every figure here is derived from `Sale`/`SaleItem`,
 * `WholesaleOrder`, `Invoice` and the `StockMovement` ledger. Margin is
 * computed from the batch `unitCost` captured at the time of the sale, not from
 * today's cost, so historical periods stay accurate after a price change.
 */

export type DateRange = {
  from: Date;
  to: Date;
  /** `<input type="date">`-ready values, for re-rendering the filter bar. */
  fromInput: string;
  toInput: string;
  label: string;
  days: number;
};

const DEFAULT_RANGE_DAYS = 30;

/** Parse `?from=&to=` into an inclusive range, defaulting to the last 30 days. */
export function parseRange(
  params: Record<string, string | undefined>,
  defaultDays = DEFAULT_RANGE_DAYS,
): DateRange {
  const now = new Date();
  const defaultTo = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const defaultFrom = new Date(defaultTo);
  defaultFrom.setDate(defaultFrom.getDate() - (defaultDays - 1));
  defaultFrom.setHours(0, 0, 0, 0);

  const parsedFrom = params.from ? new Date(`${params.from}T00:00:00`) : null;
  const parsedTo = params.to ? new Date(`${params.to}T23:59:59.999`) : null;

  let from = parsedFrom && !Number.isNaN(parsedFrom.getTime()) ? parsedFrom : defaultFrom;
  let to = parsedTo && !Number.isNaN(parsedTo.getTime()) ? parsedTo : defaultTo;
  if (from > to) [from, to] = [to, from];

  const days = Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000));

  return {
    from,
    to,
    fromInput: toDateInput(from),
    toInput: toDateInput(to),
    label: `${toDateInput(from)} → ${toDateInput(to)}`,
    days,
  };
}

/**
 * Which branch a report covers. Branch-pinned staff can only ever report on
 * their own location; users who span every branch may filter to one.
 */
export function reportBranchId(
  user: SessionUser,
  params: Record<string, string | undefined>,
): string | null {
  return user.branchId ?? (params.branch || null);
}

// ------------------------------------------------------------
// Retail sales
// ------------------------------------------------------------

export type SoldLine = {
  productId: string;
  productName: string;
  meta: string;
  sku: string;
  isControlled: boolean;
  quantity: number;
  revenue: number;
  cost: number;
};

export type SalesSummary = {
  revenue: number;
  cost: number;
  margin: number;
  discount: number;
  transactions: number;
  unitsSold: number;
  byDay: Array<{ date: string; revenue: number; transactions: number }>;
  byBranch: Array<{ branchId: string; branchName: string; revenue: number; transactions: number }>;
  byPaymentMethod: Array<{ method: string; amount: number; count: number }>;
  byProduct: SoldLine[];
};

/**
 * Retail sales for a period. Voided sales are excluded everywhere — they never
 * count as revenue, and their stock was already returned to the ledger.
 */
export async function salesSummary(range: DateRange, branchId: string | null): Promise<SalesSummary> {
  const where = {
    isVoided: false,
    createdAt: { gte: range.from, lte: range.to },
    ...(branchId ? { branchId } : {}),
  };

  const sales = await db.sale.findMany({
    where,
    select: {
      id: true,
      createdAt: true,
      branchId: true,
      totalAmount: true,
      discountAmount: true,
      branch: { select: { name: true } },
      payments: { select: { method: true, amount: true } },
      items: {
        select: {
          quantity: true,
          lineTotal: true,
          productId: true,
          batch: { select: { unitCost: true } },
          product: {
            select: {
              genericName: true,
              brandName: true,
              strength: true,
              sku: true,
              isControlled: true,
            },
          },
        },
      },
    },
  });

  const byDay = new Map<string, { revenue: number; transactions: number }>();
  const byBranch = new Map<string, { branchName: string; revenue: number; transactions: number }>();
  const byMethod = new Map<string, { amount: number; count: number }>();
  const byProduct = new Map<string, SoldLine>();

  let revenue = 0;
  let cost = 0;
  let discount = 0;
  let unitsSold = 0;

  for (const sale of sales) {
    const total = toNumber(sale.totalAmount);
    revenue += total;
    discount += toNumber(sale.discountAmount);

    const day = toDateInput(sale.createdAt);
    const dayEntry = byDay.get(day) ?? { revenue: 0, transactions: 0 };
    dayEntry.revenue += total;
    dayEntry.transactions += 1;
    byDay.set(day, dayEntry);

    const branchEntry = byBranch.get(sale.branchId) ?? {
      branchName: sale.branch.name,
      revenue: 0,
      transactions: 0,
    };
    branchEntry.revenue += total;
    branchEntry.transactions += 1;
    byBranch.set(sale.branchId, branchEntry);

    for (const payment of sale.payments) {
      const entry = byMethod.get(payment.method) ?? { amount: 0, count: 0 };
      entry.amount += toNumber(payment.amount);
      entry.count += 1;
      byMethod.set(payment.method, entry);
    }

    for (const item of sale.items) {
      const lineCost = item.quantity * toNumber(item.batch.unitCost);
      cost += lineCost;
      unitsSold += item.quantity;

      const product = item.product;
      const entry = byProduct.get(item.productId) ?? {
        productId: item.productId,
        productName: product.genericName,
        meta: [product.brandName, product.strength].filter(Boolean).join(" · ") || product.sku,
        sku: product.sku,
        isControlled: product.isControlled,
        quantity: 0,
        revenue: 0,
        cost: 0,
      };
      entry.quantity += item.quantity;
      entry.revenue += toNumber(item.lineTotal);
      entry.cost += lineCost;
      byProduct.set(item.productId, entry);
    }
  }

  return {
    revenue: round2(revenue),
    cost: round2(cost),
    margin: round2(revenue - cost),
    discount: round2(discount),
    transactions: sales.length,
    unitsSold,
    byDay: [...byDay.entries()]
      .map(([date, entry]) => ({ date, ...entry, revenue: round2(entry.revenue) }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    byBranch: [...byBranch.entries()]
      .map(([branchId, entry]) => ({ branchId, ...entry, revenue: round2(entry.revenue) }))
      .sort((a, b) => b.revenue - a.revenue),
    byPaymentMethod: [...byMethod.entries()]
      .map(([method, entry]) => ({ method, ...entry, amount: round2(entry.amount) }))
      .sort((a, b) => b.amount - a.amount),
    byProduct: [...byProduct.values()]
      .map((line) => ({
        ...line,
        revenue: round2(line.revenue),
        cost: round2(line.cost),
      }))
      .sort((a, b) => b.revenue - a.revenue),
  };
}

// ------------------------------------------------------------
// Wholesale channel
// ------------------------------------------------------------

export type WholesaleSummary = {
  revenue: number;
  cost: number;
  margin: number;
  orders: number;
  unitsSold: number;
  byClient: Array<{ clientId: string; clientName: string; revenue: number; orders: number }>;
  byProduct: SoldLine[];
};

/** Cancelled orders are excluded; everything else counts once it is raised. */
export async function wholesaleSummary(
  range: DateRange,
  branchId: string | null,
): Promise<WholesaleSummary> {
  const orders = await db.wholesaleOrder.findMany({
    where: {
      status: { not: WholesaleOrderStatus.CANCELLED },
      orderDate: { gte: range.from, lte: range.to },
      ...(branchId ? { branchId } : {}),
    },
    select: {
      id: true,
      clientId: true,
      totalAmount: true,
      client: { select: { businessName: true } },
      items: {
        select: {
          quantity: true,
          lineTotal: true,
          productId: true,
          batch: { select: { unitCost: true } },
          product: {
            select: {
              genericName: true,
              brandName: true,
              strength: true,
              sku: true,
              isControlled: true,
            },
          },
        },
      },
    },
  });

  const byClient = new Map<string, { clientName: string; revenue: number; orders: number }>();
  const byProduct = new Map<string, SoldLine>();

  let revenue = 0;
  let cost = 0;
  let unitsSold = 0;

  for (const order of orders) {
    const total = toNumber(order.totalAmount);
    revenue += total;

    const clientEntry = byClient.get(order.clientId) ?? {
      clientName: order.client.businessName,
      revenue: 0,
      orders: 0,
    };
    clientEntry.revenue += total;
    clientEntry.orders += 1;
    byClient.set(order.clientId, clientEntry);

    for (const item of order.items) {
      // A batch is only assigned at picking, so unpicked lines have no cost yet.
      const lineCost = item.batch ? item.quantity * toNumber(item.batch.unitCost) : 0;
      cost += lineCost;
      unitsSold += item.quantity;

      const product = item.product;
      const entry = byProduct.get(item.productId) ?? {
        productId: item.productId,
        productName: product.genericName,
        meta: [product.brandName, product.strength].filter(Boolean).join(" · ") || product.sku,
        sku: product.sku,
        isControlled: product.isControlled,
        quantity: 0,
        revenue: 0,
        cost: 0,
      };
      entry.quantity += item.quantity;
      entry.revenue += toNumber(item.lineTotal);
      entry.cost += lineCost;
      byProduct.set(item.productId, entry);
    }
  }

  return {
    revenue: round2(revenue),
    cost: round2(cost),
    margin: round2(revenue - cost),
    orders: orders.length,
    unitsSold,
    byClient: [...byClient.entries()]
      .map(([clientId, entry]) => ({ clientId, ...entry, revenue: round2(entry.revenue) }))
      .sort((a, b) => b.revenue - a.revenue),
    byProduct: [...byProduct.values()]
      .map((line) => ({ ...line, revenue: round2(line.revenue), cost: round2(line.cost) }))
      .sort((a, b) => b.revenue - a.revenue),
  };
}

/** Merge the retail and wholesale product lines into one movement ranking. */
export function mergeProductLines(...groups: SoldLine[][]): SoldLine[] {
  const merged = new Map<string, SoldLine>();
  for (const group of groups) {
    for (const line of group) {
      const entry = merged.get(line.productId) ?? { ...line, quantity: 0, revenue: 0, cost: 0 };
      entry.quantity += line.quantity;
      entry.revenue = round2(entry.revenue + line.revenue);
      entry.cost = round2(entry.cost + line.cost);
      merged.set(line.productId, entry);
    }
  }
  return [...merged.values()].sort((a, b) => b.revenue - a.revenue);
}

// ------------------------------------------------------------
// Stock status
// ------------------------------------------------------------

export type StockStatusRow = {
  productId: string;
  productName: string;
  meta: string;
  sku: string;
  unit: string;
  isControlled: boolean;
  reorderLevel: number;
  quantity: number;
  costValue: number;
  retailValue: number;
  expiringUnits: number;
  expiredUnits: number;
};

export type StockStatus = {
  rows: StockStatusRow[];
  totalCost: number;
  totalRetail: number;
  /** Active products with no sellable stock at the reporting scope. */
  stockouts: Array<{ productId: string; productName: string; meta: string; reorderLevel: number }>;
};

export async function stockStatus(
  branchId: string | null,
  expiryCutoffDate: Date,
): Promise<StockStatus> {
  const [rows, activeProducts] = await Promise.all([
    db.stock.findMany({
      where: { quantity: { gt: 0 }, ...(branchId ? { branchId } : {}) },
      select: {
        quantity: true,
        batch: {
          select: {
            unitCost: true,
            expiryDate: true,
            product: {
              select: {
                id: true,
                genericName: true,
                brandName: true,
                strength: true,
                sku: true,
                unitOfMeasure: true,
                isControlled: true,
                reorderLevel: true,
                retailPrice: true,
              },
            },
          },
        },
      },
    }),
    db.product.findMany({
      where: { isActive: true },
      select: { id: true, genericName: true, brandName: true, strength: true, sku: true, reorderLevel: true },
    }),
  ]);

  const now = new Date();
  const grouped = new Map<string, StockStatusRow>();
  let totalCost = 0;
  let totalRetail = 0;

  for (const row of rows) {
    const product = row.batch.product;
    const entry =
      grouped.get(product.id) ??
      ({
        productId: product.id,
        productName: product.genericName,
        meta: [product.brandName, product.strength].filter(Boolean).join(" · ") || product.sku,
        sku: product.sku,
        unit: product.unitOfMeasure,
        isControlled: product.isControlled,
        reorderLevel: product.reorderLevel,
        quantity: 0,
        costValue: 0,
        retailValue: 0,
        expiringUnits: 0,
        expiredUnits: 0,
      } satisfies StockStatusRow);

    const cost = row.quantity * toNumber(row.batch.unitCost);
    const retail = row.quantity * toNumber(product.retailPrice);

    entry.quantity += row.quantity;
    entry.costValue += cost;
    entry.retailValue += retail;
    if (row.batch.expiryDate <= now) entry.expiredUnits += row.quantity;
    else if (row.batch.expiryDate <= expiryCutoffDate) entry.expiringUnits += row.quantity;

    totalCost += cost;
    totalRetail += retail;
    grouped.set(product.id, entry);
  }

  const held = grouped;
  const stockouts = activeProducts
    .filter((product) => (held.get(product.id)?.quantity ?? 0) === 0)
    .map((product) => ({
      productId: product.id,
      productName: product.genericName,
      meta: [product.brandName, product.strength].filter(Boolean).join(" · ") || product.sku,
      reorderLevel: product.reorderLevel,
    }))
    .sort((a, b) => a.productName.localeCompare(b.productName));

  return {
    rows: [...grouped.values()]
      .map((row) => ({
        ...row,
        costValue: round2(row.costValue),
        retailValue: round2(row.retailValue),
      }))
      .sort((a, b) => b.costValue - a.costValue),
    totalCost: round2(totalCost),
    totalRetail: round2(totalRetail),
    stockouts,
  };
}

// ------------------------------------------------------------
// Controlled substances register
// ------------------------------------------------------------

export type ControlledEntry = {
  id: string;
  createdAt: Date;
  type: StockMovementType;
  quantity: number;
  batchNumber: string;
  expiryDate: Date;
  productName: string;
  meta: string;
  branchName: string;
  performedBy: string;
  reason: string | null;
  referenceId: string | null;
  /** Receipt/order number resolved from `referenceId`, when it maps to a sale. */
  reference: string | null;
  approvedBy: string | null;
};

/**
 * Every movement of a controlled product in the period, in ledger order —
 * the register a pharmacy board inspection asks for (architecture 3.7).
 */
export async function controlledRegister(
  range: DateRange,
  branchId: string | null,
): Promise<ControlledEntry[]> {
  const movements = await db.stockMovement.findMany({
    where: {
      createdAt: { gte: range.from, lte: range.to },
      ...(branchId ? { branchId } : {}),
      batch: { product: { isControlled: true } },
    },
    select: {
      id: true,
      createdAt: true,
      type: true,
      quantity: true,
      reason: true,
      referenceId: true,
      branchId: true,
      performedBy: { select: { name: true } },
      batch: {
        select: {
          batchNumber: true,
          expiryDate: true,
          product: { select: { genericName: true, brandName: true, strength: true, sku: true } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
    take: 500,
  });

  const branches = await db.branch.findMany({ select: { id: true, name: true } });
  const branchNames = new Map(branches.map((branch) => [branch.id, branch.name]));

  // Resolve the sale behind a SALE_OUT so the register shows the receipt number
  // and the pharmacist who signed the dispensing off (business rule, section 6).
  const saleIds = movements
    .filter((movement) => movement.type === StockMovementType.SALE_OUT && movement.referenceId)
    .map((movement) => movement.referenceId!);

  const sales = saleIds.length
    ? await db.sale.findMany({
        where: { id: { in: saleIds } },
        select: {
          id: true,
          receiptNumber: true,
          prescriber: true,
          approvedBy: { select: { name: true } },
        },
      })
    : [];
  const saleById = new Map(sales.map((sale) => [sale.id, sale]));

  return movements.map((movement) => {
    const product = movement.batch.product;
    const sale = movement.referenceId ? saleById.get(movement.referenceId) : undefined;
    return {
      id: movement.id,
      createdAt: movement.createdAt,
      type: movement.type,
      quantity: movement.quantity,
      batchNumber: movement.batch.batchNumber,
      expiryDate: movement.batch.expiryDate,
      productName: product.genericName,
      meta: [product.brandName, product.strength].filter(Boolean).join(" · ") || product.sku,
      branchName: branchNames.get(movement.branchId) ?? "—",
      performedBy: movement.performedBy.name,
      reason: movement.reason ?? sale?.prescriber ?? null,
      referenceId: movement.referenceId,
      reference: sale?.receiptNumber ?? null,
      approvedBy: sale?.approvedBy?.name ?? null,
    };
  });
}
