import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import { Badge, Card, EmptyState, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { formatAmount, CURRENCY } from "@/lib/money";
import { formatDate, titleCase } from "@/lib/format";
import {
  mergeProductLines,
  parseRange,
  reportBranchId,
  salesSummary,
  wholesaleSummary,
} from "@/server/reports";
import { RangeFilter } from "../range-filter";

export const metadata = { title: "Sales Report" };

/** Simple in-table bar, so the daily trend reads without a chart library. */
function Bar({ value, max }: { value: number; max: number }) {
  const width = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-1.5 w-full rounded-full bg-canvas">
      <div className="h-1.5 rounded-full bg-brand" style={{ width: `${width}%` }} />
    </div>
  );
}

export default async function SalesReportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("reports.view");
  const params = await searchParams;

  const range = parseRange(params);
  const branchId = reportBranchId(user, params);
  const showFinancial = can(user.role, "reports.financial");

  const [branches, retail, wholesale] = await Promise.all([
    db.branch.findMany({ where: { isActive: true }, orderBy: [{ type: "asc" }, { name: "asc" }] }),
    salesSummary(range, branchId),
    wholesaleSummary(range, branchId),
  ]);

  const combined = mergeProductLines(retail.byProduct, wholesale.byProduct);
  const totalRevenue = retail.revenue + wholesale.revenue;
  const peakDay = Math.max(0, ...retail.byDay.map((day) => day.revenue));
  const averageBasket = retail.transactions > 0 ? retail.revenue / retail.transactions : 0;

  return (
    <>
      <PageHeader
        title="Sales Report"
        subtitle={`${range.label} · ${user.branchName ?? "all locations"} · retail and wholesale`}
        actions={<PrintButton label="Print" />}
      />

      <RangeFilter
        action="/reports/sales"
        range={range}
        branches={branches}
        branchId={branchId}
        pinned={Boolean(user.branchId)}
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label={`Revenue, both channels (${CURRENCY})`}
          value={formatAmount(totalRevenue)}
          hint={`over ${range.days} day${range.days === 1 ? "" : "s"}`}
        />
        <Stat
          label={`Average basket (${CURRENCY})`}
          value={formatAmount(averageBasket)}
          hint={`${retail.transactions} retail transaction${retail.transactions === 1 ? "" : "s"}`}
        />
        <Stat
          label={`Discounts given (${CURRENCY})`}
          value={formatAmount(retail.discount)}
          tone={retail.discount > 0 ? "warn" : "neutral"}
        />
        <Stat
          label="Units moved"
          value={(retail.unitsSold + wholesale.unitsSold).toLocaleString()}
          hint={`Retail ${retail.unitsSold.toLocaleString()} · Wholesale ${wholesale.unitsSold.toLocaleString()}`}
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card
          title="Retail sales by day"
          description="Counter takings per trading day in the period."
          bodyClassName={retail.byDay.length === 0 ? "p-4" : "p-0"}
        >
          {retail.byDay.length === 0 ? (
            <EmptyState title="No retail sales in this period" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Day</Th>
                  <Th className="w-1/3">Trend</Th>
                  <Th className="text-right">Sales</Th>
                  <Th className="text-right">Revenue ({CURRENCY})</Th>
                </tr>
              </thead>
              <tbody>
                {retail.byDay.map((day) => (
                  <tr key={day.date} className="hover:bg-canvas">
                    <Td className="whitespace-nowrap text-ink-soft">{formatDate(day.date)}</Td>
                    <Td>
                      <Bar value={day.revenue} max={peakDay} />
                    </Td>
                    <Td className="numeric text-right text-ink-soft">{day.transactions}</Td>
                    <Td className="numeric text-right font-medium">{formatAmount(day.revenue)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        <div className="flex flex-col gap-5">
          <Card
            title="By location"
            description="Retail takings per branch."
            bodyClassName={retail.byBranch.length === 0 ? "p-4" : "p-0"}
          >
            {retail.byBranch.length === 0 ? (
              <EmptyState title="No retail sales in this period" />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Location</Th>
                    <Th className="text-right">Sales</Th>
                    <Th className="text-right">Revenue ({CURRENCY})</Th>
                  </tr>
                </thead>
                <tbody>
                  {retail.byBranch.map((branch) => (
                    <tr key={branch.branchId} className="hover:bg-canvas">
                      <Td className="font-medium">{branch.branchName}</Td>
                      <Td className="numeric text-right text-ink-soft">{branch.transactions}</Td>
                      <Td className="numeric text-right font-medium">
                        {formatAmount(branch.revenue)}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>

          <Card
            title="How customers paid"
            description="Retail payments recorded against sales in the period."
            bodyClassName={retail.byPaymentMethod.length === 0 ? "p-4" : "p-0"}
          >
            {retail.byPaymentMethod.length === 0 ? (
              <EmptyState title="No payments in this period" />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Method</Th>
                    <Th className="text-right">Payments</Th>
                    <Th className="text-right">Amount ({CURRENCY})</Th>
                  </tr>
                </thead>
                <tbody>
                  {retail.byPaymentMethod.map((row) => (
                    <tr key={row.method} className="hover:bg-canvas">
                      <Td className="font-medium">{titleCase(row.method)}</Td>
                      <Td className="numeric text-right text-ink-soft">{row.count}</Td>
                      <Td className="numeric text-right font-medium">{formatAmount(row.amount)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>

        <Card
          title="Wholesale by client"
          description="Orders raised in the period, cancelled orders excluded."
          bodyClassName={wholesale.byClient.length === 0 ? "p-4" : "p-0"}
        >
          {wholesale.byClient.length === 0 ? (
            <EmptyState title="No wholesale orders in this period" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Client</Th>
                  <Th className="text-right">Orders</Th>
                  <Th className="text-right">Value ({CURRENCY})</Th>
                </tr>
              </thead>
              <tbody>
                {wholesale.byClient.map((client) => (
                  <tr key={client.clientId} className="hover:bg-canvas">
                    <Td>
                      <Link
                        href={`/clients/${client.clientId}`}
                        className="font-medium text-ink hover:text-brand hover:underline"
                      >
                        {client.clientName}
                      </Link>
                    </Td>
                    <Td className="numeric text-right text-ink-soft">{client.orders}</Td>
                    <Td className="numeric text-right font-medium">
                      {formatAmount(client.revenue)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        <Card
          title="By product"
          description="Both channels combined, ranked by revenue."
          bodyClassName={combined.length === 0 ? "p-4" : "p-0"}
        >
          {combined.length === 0 ? (
            <EmptyState title="Nothing sold in this period" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Product</Th>
                  <Th className="text-right">Units</Th>
                  <Th className="text-right">Revenue ({CURRENCY})</Th>
                  {showFinancial ? <Th className="text-right">Margin</Th> : null}
                </tr>
              </thead>
              <tbody>
                {combined.slice(0, 25).map((line) => {
                  const margin = line.revenue - line.cost;
                  const marginPct = line.revenue > 0 ? (margin / line.revenue) * 100 : 0;
                  return (
                    <tr key={line.productId} className="hover:bg-canvas">
                      <Td>
                        <Link
                          href={`/products/${line.productId}`}
                          className="font-medium text-ink hover:text-brand hover:underline"
                        >
                          {line.productName}
                        </Link>
                        <span className="block text-xs text-ink-soft">{line.meta}</span>
                        {line.isControlled ? (
                          <Badge tone="danger" className="mt-1">
                            Controlled
                          </Badge>
                        ) : null}
                      </Td>
                      <Td className="numeric text-right text-ink-soft">
                        {line.quantity.toLocaleString()}
                      </Td>
                      <Td className="numeric text-right font-medium">
                        {formatAmount(line.revenue)}
                      </Td>
                      {showFinancial ? (
                        <Td className="numeric text-right">
                          {formatAmount(margin)}
                          <span className="block text-xs text-ink-faint">
                            {marginPct.toFixed(1)}%
                          </span>
                        </Td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
