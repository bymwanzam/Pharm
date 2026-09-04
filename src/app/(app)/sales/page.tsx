import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { Badge, Card, EmptyState, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { DateField, FilterBar, Pagination, SearchField, SelectField } from "@/components/filters";
import { formatDateTime } from "@/lib/format";
import { formatAmount, formatMoney, toNumber, CURRENCY } from "@/lib/money";
import type { Prisma } from "@/generated/prisma/client";

export const metadata = { title: "Sales & Receipts" };

const PAGE_SIZE = 25;

export default async function SalesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("sale.view");
  const params = await searchParams;

  const q = params.q?.trim() ?? "";
  const from = params.from ? new Date(params.from) : null;
  const to = params.to ? new Date(`${params.to}T23:59:59`) : null;
  const branchFilter = params.branch ?? "";
  const page = Math.max(1, Number(params.page ?? 1) || 1);

  const where: Prisma.SaleWhereInput = {
    ...(user.branchId ? { branchId: user.branchId } : branchFilter ? { branchId: branchFilter } : {}),
    ...(from || to
      ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
      : {}),
    ...(q
      ? {
          OR: [
            { receiptNumber: { contains: q, mode: "insensitive" as const } },
            { customer: { name: { contains: q, mode: "insensitive" as const } } },
            { customer: { phone: { contains: q, mode: "insensitive" as const } } },
          ],
        }
      : {}),
  };

  const [sales, total, aggregate, branches] = await Promise.all([
    db.sale.findMany({
      where,
      include: {
        branch: { select: { name: true } },
        cashier: { select: { name: true } },
        customer: { select: { name: true, phone: true } },
        payments: { select: { method: true } },
        _count: { select: { items: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.sale.count({ where }),
    db.sale.aggregate({
      where: { ...where, isVoided: false },
      _sum: { totalAmount: true, discountAmount: true },
      _count: true,
    }),
    db.branch.findMany({ orderBy: { name: "asc" } }),
  ]);

  const revenue = toNumber(aggregate._sum.totalAmount);
  const salesCount = aggregate._count;

  return (
    <>
      <PageHeader
        title="Sales & Receipts"
        subtitle="Every completed counter transaction, with its FEFO batch trail."
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <Stat label="Sales in view" value={salesCount} hint="Excludes voided sales" />
        <Stat label={`Revenue (${CURRENCY})`} value={formatAmount(revenue)} />
        <Stat
          label="Average basket"
          value={formatAmount(salesCount > 0 ? revenue / salesCount : 0)}
          hint={`Discounts given: ${formatMoney(aggregate._sum.discountAmount)}`}
        />
      </div>

      <FilterBar action="/sales" resetHref="/sales">
        <SearchField defaultValue={q} placeholder="Receipt number, customer name or phone" />
        <DateField name="from" label="From" defaultValue={params.from} />
        <DateField name="to" label="To" defaultValue={params.to} />
        {!user.branchId ? (
          <SelectField
            name="branch"
            label="Branch"
            defaultValue={branchFilter}
            options={branches.map((branch) => ({ value: branch.id, label: branch.name }))}
          />
        ) : null}
      </FilterBar>

      <Card bodyClassName="p-0">
        {sales.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No sales in this range"
              description="Completed POS transactions appear here with a printable receipt."
            />
          </div>
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Receipt</Th>
                  {!user.branchId ? <Th>Branch</Th> : null}
                  <Th>Cashier</Th>
                  <Th>Customer</Th>
                  <Th className="text-right">Items</Th>
                  <Th>Payment</Th>
                  <Th className="text-right">Total ({CURRENCY})</Th>
                </tr>
              </thead>
              <tbody>
                {sales.map((sale) => (
                  <tr key={sale.id} className="hover:bg-canvas">
                    <Td>
                      <Link
                        href={`/sales/${sale.id}`}
                        className="numeric font-medium text-ink hover:text-brand hover:underline"
                      >
                        {sale.receiptNumber}
                      </Link>
                      <span className="block text-xs text-ink-faint">
                        {formatDateTime(sale.createdAt)}
                      </span>
                      {sale.isVoided ? (
                        <Badge tone="danger" className="mt-1">
                          Voided
                        </Badge>
                      ) : null}
                    </Td>
                    {!user.branchId ? <Td className="text-ink-soft">{sale.branch.name}</Td> : null}
                    <Td className="text-ink-soft">{sale.cashier.name}</Td>
                    <Td className="text-ink-soft">
                      {sale.customer?.name ?? sale.customer?.phone ?? "Walk-in"}
                    </Td>
                    <Td className="numeric text-right text-ink-soft">{sale._count.items}</Td>
                    <Td className="text-xs text-ink-soft">
                      {[...new Set(sale.payments.map((payment) => payment.method))]
                        .map((method) => method.replace("_", " ").toLowerCase())
                        .join(", ")}
                    </Td>
                    <Td
                      className={`numeric text-right font-medium ${
                        sale.isVoided ? "text-ink-faint line-through" : ""
                      }`}
                    >
                      {formatAmount(sale.totalAmount)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              basePath="/sales"
              params={params}
            />
          </>
        )}
      </Card>
    </>
  );
}
