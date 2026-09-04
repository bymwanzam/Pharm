import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import { Card, EmptyState, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { formatAmount, toNumber, CURRENCY } from "@/lib/money";
import { EXPIRY_ALERT_DAYS } from "@/lib/constants";
import { expiryCutoff } from "@/server/inventory";
import {
  mergeProductLines,
  parseRange,
  reportBranchId,
  salesSummary,
  stockStatus,
  wholesaleSummary,
} from "@/server/reports";
import { InvoiceStatus } from "@/generated/prisma/enums";
import { RangeFilter } from "./range-filter";

export const metadata = { title: "Reports" };

export default async function ReportsOverviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("reports.view");
  const params = await searchParams;

  const range = parseRange(params);
  const branchId = reportBranchId(user, params);
  const showFinancial = can(user.role, "reports.financial");

  const [branches, retail, wholesale, stock, openInvoices] = await Promise.all([
    db.branch.findMany({ where: { isActive: true }, orderBy: [{ type: "asc" }, { name: "asc" }] }),
    salesSummary(range, branchId),
    wholesaleSummary(range, branchId),
    stockStatus(branchId, expiryCutoff()),
    showFinancial
      ? db.invoice.aggregate({
          where: {
            status: {
              in: [InvoiceStatus.UNPAID, InvoiceStatus.PARTIALLY_PAID, InvoiceStatus.OVERDUE],
            },
          },
          _sum: { totalAmount: true, amountPaid: true },
        })
      : null,
  ]);

  const combinedRevenue = retail.revenue + wholesale.revenue;
  const receivables =
    toNumber(openInvoices?._sum.totalAmount) - toNumber(openInvoices?._sum.amountPaid);

  const topMovers = mergeProductLines(retail.byProduct, wholesale.byProduct).slice(0, 8);
  const reorderCount = stock.rows.filter(
    (row) => row.reorderLevel > 0 && row.quantity <= row.reorderLevel,
  ).length;
  const expiringCount = stock.rows.filter((row) => row.expiringUnits > 0).length;

  return (
    <>
      <PageHeader
        title="Reports"
        subtitle={`${range.label} · ${user.branchName ?? "all locations"}`}
        actions={<PrintButton label="Print" />}
      />

      <RangeFilter
        action="/reports"
        range={range}
        branches={branches}
        branchId={branchId}
        pinned={Boolean(user.branchId)}
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label={`Total revenue (${CURRENCY})`}
          value={formatAmount(combinedRevenue)}
          hint={`Retail ${formatAmount(retail.revenue)} · Wholesale ${formatAmount(wholesale.revenue)}`}
        />
        <Stat
          label="Retail transactions"
          value={retail.transactions}
          hint={`${retail.unitsSold.toLocaleString()} units dispensed`}
          href="/reports/sales"
        />
        <Stat
          label="Wholesale orders"
          value={wholesale.orders}
          hint={`${wholesale.unitsSold.toLocaleString()} units shipped`}
          href="/reports/sales"
        />
        {showFinancial ? (
          <Stat
            label={`Receivables outstanding (${CURRENCY})`}
            value={formatAmount(receivables)}
            hint="Open wholesale invoices, all periods"
            href="/reports/financial"
          />
        ) : (
          <Stat
            label={`Stock value at cost (${CURRENCY})`}
            value={formatAmount(stock.totalCost)}
            href="/reports/inventory"
          />
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card
          title="Channel mix"
          description="Both channels draw on the same stock — this is how the period split between them."
        >
          <Table>
            <thead>
              <tr>
                <Th>Channel</Th>
                <Th className="text-right">Transactions</Th>
                <Th className="text-right">Units</Th>
                <Th className="text-right">Revenue ({CURRENCY})</Th>
                <Th className="text-right">Share</Th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <Td className="font-medium">Retail counter</Td>
                <Td className="numeric text-right text-ink-soft">{retail.transactions}</Td>
                <Td className="numeric text-right text-ink-soft">
                  {retail.unitsSold.toLocaleString()}
                </Td>
                <Td className="numeric text-right font-medium">{formatAmount(retail.revenue)}</Td>
                <Td className="numeric text-right text-ink-soft">
                  {combinedRevenue > 0
                    ? `${Math.round((retail.revenue / combinedRevenue) * 100)}%`
                    : "—"}
                </Td>
              </tr>
              <tr>
                <Td className="font-medium">Wholesale / distribution</Td>
                <Td className="numeric text-right text-ink-soft">{wholesale.orders}</Td>
                <Td className="numeric text-right text-ink-soft">
                  {wholesale.unitsSold.toLocaleString()}
                </Td>
                <Td className="numeric text-right font-medium">
                  {formatAmount(wholesale.revenue)}
                </Td>
                <Td className="numeric text-right text-ink-soft">
                  {combinedRevenue > 0
                    ? `${Math.round((wholesale.revenue / combinedRevenue) * 100)}%`
                    : "—"}
                </Td>
              </tr>
            </tbody>
          </Table>
        </Card>

        <Card
          title="Stock health"
          description="Position right now — not affected by the reporting period."
          actions={
            <Link href="/reports/inventory" className="text-xs font-medium text-brand hover:underline">
              Full report
            </Link>
          }
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Stat label={`Value at cost (${CURRENCY})`} value={formatAmount(stock.totalCost)} />
            <Stat
              label={`Retail value (${CURRENCY})`}
              value={formatAmount(stock.totalRetail)}
              hint={`Potential margin ${formatAmount(stock.totalRetail - stock.totalCost)}`}
            />
            <Stat
              label="At/below reorder level"
              value={reorderCount}
              tone={reorderCount > 0 ? "warn" : "neutral"}
            />
            <Stat
              label={`Expiring within ${EXPIRY_ALERT_DAYS}d`}
              value={expiringCount}
              tone={expiringCount > 0 ? "danger" : "neutral"}
            />
          </div>
        </Card>

        <Card
          title="Top movers"
          description="Highest revenue across both channels in the period."
          actions={
            <Link href="/reports/sales" className="text-xs font-medium text-brand hover:underline">
              Full report
            </Link>
          }
          className="lg:col-span-2"
          bodyClassName={topMovers.length === 0 ? "p-4" : "p-0"}
        >
          {topMovers.length === 0 ? (
            <EmptyState
              title="Nothing sold in this period"
              description="Widen the date range, or record a sale to see movement here."
            />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Product</Th>
                  <Th className="text-right">Units</Th>
                  <Th className="text-right">Revenue ({CURRENCY})</Th>
                  {showFinancial ? <Th className="text-right">Margin ({CURRENCY})</Th> : null}
                </tr>
              </thead>
              <tbody>
                {topMovers.map((line) => (
                  <tr key={line.productId} className="hover:bg-canvas">
                    <Td>
                      <Link
                        href={`/products/${line.productId}`}
                        className="font-medium text-ink hover:text-brand hover:underline"
                      >
                        {line.productName}
                      </Link>
                      <span className="block text-xs text-ink-soft">{line.meta}</span>
                    </Td>
                    <Td className="numeric text-right text-ink-soft">
                      {line.quantity.toLocaleString()}
                    </Td>
                    <Td className="numeric text-right font-medium">{formatAmount(line.revenue)}</Td>
                    {showFinancial ? (
                      <Td className="numeric text-right text-ink-soft">
                        {formatAmount(line.revenue - line.cost)}
                      </Td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
