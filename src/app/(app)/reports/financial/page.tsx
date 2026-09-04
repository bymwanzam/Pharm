import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { Badge, Card, EmptyState, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { formatAmount, round2, toNumber, CURRENCY } from "@/lib/money";
import { daysUntil, formatDate } from "@/lib/format";
import { bucketByAge } from "@/server/credit";
import {
  mergeProductLines,
  parseRange,
  reportBranchId,
  salesSummary,
  wholesaleSummary,
} from "@/server/reports";
import { InvoiceStatus } from "@/generated/prisma/enums";
import { RangeFilter } from "../range-filter";

export const metadata = { title: "Financial Report" };

const OPEN_STATUSES = [InvoiceStatus.UNPAID, InvoiceStatus.PARTIALLY_PAID, InvoiceStatus.OVERDUE];

export default async function FinancialReportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("reports.financial");
  const params = await searchParams;

  const range = parseRange(params);
  const branchId = reportBranchId(user, params);

  const [branches, retail, wholesale, openInvoices, collected, topDebtors] = await Promise.all([
    db.branch.findMany({ where: { isActive: true }, orderBy: [{ type: "asc" }, { name: "asc" }] }),
    salesSummary(range, branchId),
    wholesaleSummary(range, branchId),
    db.invoice.findMany({
      where: { status: { in: OPEN_STATUSES } },
      select: { dueDate: true, totalAmount: true, amountPaid: true },
    }),
    db.invoicePayment.aggregate({
      where: { paidAt: { gte: range.from, lte: range.to } },
      _sum: { amount: true },
      _count: true,
    }),
    db.invoice.findMany({
      where: { status: { in: OPEN_STATUSES } },
      include: {
        order: { select: { client: { select: { id: true, businessName: true } } } },
      },
      orderBy: { dueDate: "asc" },
      take: 200,
    }),
  ]);

  const aging = bucketByAge(openInvoices);

  // Roll open invoices up per client so the receivables list reads as "who owes
  // us", not "which documents are open".
  const debtors = new Map<
    string,
    { clientId: string; clientName: string; balance: number; invoices: number; oldestDue: Date }
  >();
  for (const invoice of topDebtors) {
    const balance = toNumber(invoice.totalAmount) - toNumber(invoice.amountPaid);
    if (balance <= 0) continue;
    const client = invoice.order.client;
    const entry = debtors.get(client.id) ?? {
      clientId: client.id,
      clientName: client.businessName,
      balance: 0,
      invoices: 0,
      oldestDue: invoice.dueDate,
    };
    entry.balance = round2(entry.balance + balance);
    entry.invoices += 1;
    if (invoice.dueDate < entry.oldestDue) entry.oldestDue = invoice.dueDate;
    debtors.set(client.id, entry);
  }
  const debtorRows = [...debtors.values()].sort((a, b) => b.balance - a.balance);

  const revenue = round2(retail.revenue + wholesale.revenue);
  const cost = round2(retail.cost + wholesale.cost);
  const grossMargin = round2(revenue - cost);
  const marginPct = revenue > 0 ? (grossMargin / revenue) * 100 : 0;

  const byProduct = mergeProductLines(retail.byProduct, wholesale.byProduct)
    .map((line) => ({
      ...line,
      margin: round2(line.revenue - line.cost),
      marginPct: line.revenue > 0 ? ((line.revenue - line.cost) / line.revenue) * 100 : 0,
    }))
    .sort((a, b) => b.margin - a.margin);

  const thinMargins = [...byProduct]
    .filter((line) => line.revenue > 0)
    .sort((a, b) => a.marginPct - b.marginPct)
    .slice(0, 8);

  return (
    <>
      <PageHeader
        title="Financial Report"
        subtitle={`${range.label} · ${user.branchName ?? "all locations"}`}
        actions={<PrintButton label="Print" />}
      />

      <RangeFilter
        action="/reports/financial"
        range={range}
        branches={branches}
        branchId={branchId}
        pinned={Boolean(user.branchId)}
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label={`Revenue (${CURRENCY})`}
          value={formatAmount(revenue)}
          hint={`Retail ${formatAmount(retail.revenue)} · Wholesale ${formatAmount(wholesale.revenue)}`}
        />
        <Stat
          label={`Cost of goods sold (${CURRENCY})`}
          value={formatAmount(cost)}
          hint="Batch cost captured at the time of sale"
        />
        <Stat
          label={`Gross margin (${CURRENCY})`}
          value={formatAmount(grossMargin)}
          hint={`${marginPct.toFixed(1)}% of revenue`}
          tone={grossMargin > 0 ? "ok" : "danger"}
        />
        <Stat
          label={`Receivables outstanding (${CURRENCY})`}
          value={formatAmount(aging.total)}
          hint={`${formatAmount(toNumber(collected._sum.amount))} collected in period`}
          tone={aging.days60 + aging.days90 + aging.older > 0 ? "danger" : "neutral"}
          href="/invoices"
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card
          title="Receivables aging"
          description="Open wholesale invoices bucketed by how long they are past due. All periods, not just the range above."
        >
          <Table>
            <thead>
              <tr>
                <Th>Bucket</Th>
                <Th className="text-right">Balance ({CURRENCY})</Th>
                <Th className="text-right">Share</Th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ["Not yet due", aging.current, "neutral"],
                  ["1–30 days overdue", aging.days30, "warn"],
                  ["31–60 days overdue", aging.days60, "warn"],
                  ["61–90 days overdue", aging.days90, "danger"],
                  ["Over 90 days overdue", aging.older, "danger"],
                ] as const
              ).map(([label, amount, tone]) => (
                <tr key={label} className="hover:bg-canvas">
                  <Td>
                    {amount > 0 && tone !== "neutral" ? (
                      <Badge tone={tone}>{label}</Badge>
                    ) : (
                      <span className="text-ink-soft">{label}</span>
                    )}
                  </Td>
                  <Td className="numeric text-right font-medium">{formatAmount(amount)}</Td>
                  <Td className="numeric text-right text-ink-soft">
                    {aging.total > 0 ? `${Math.round((amount / aging.total) * 100)}%` : "—"}
                  </Td>
                </tr>
              ))}
              <tr>
                <Td className="font-semibold">Total outstanding</Td>
                <Td className="numeric text-right font-semibold">{formatAmount(aging.total)}</Td>
                <Td />
              </tr>
            </tbody>
          </Table>
        </Card>

        <Card
          title="Who owes us"
          description="Open balances per business client, oldest due date first."
          bodyClassName={debtorRows.length === 0 ? "p-4" : "p-0"}
        >
          {debtorRows.length === 0 ? (
            <EmptyState
              title="Nothing outstanding"
              description="Every wholesale invoice has been settled."
            />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Client</Th>
                  <Th className="text-right">Invoices</Th>
                  <Th>Oldest due</Th>
                  <Th className="text-right">Balance ({CURRENCY})</Th>
                </tr>
              </thead>
              <tbody>
                {debtorRows.slice(0, 15).map((row) => {
                  const overdueDays = -daysUntil(row.oldestDue);
                  return (
                    <tr key={row.clientId} className="hover:bg-canvas">
                      <Td>
                        <Link
                          href={`/clients/${row.clientId}`}
                          className="font-medium text-ink hover:text-brand hover:underline"
                        >
                          {row.clientName}
                        </Link>
                      </Td>
                      <Td className="numeric text-right text-ink-soft">{row.invoices}</Td>
                      <Td className="text-xs">
                        <span className="block text-ink-soft">{formatDate(row.oldestDue)}</span>
                        {overdueDays > 0 ? (
                          <Badge tone="danger">{overdueDays}d late</Badge>
                        ) : null}
                      </Td>
                      <Td className="numeric text-right font-medium">
                        {formatAmount(row.balance)}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
        </Card>

        <Card
          title="Margin by product"
          description="Revenue less the batch cost that actually left the shelf."
          bodyClassName={byProduct.length === 0 ? "p-4" : "p-0"}
        >
          {byProduct.length === 0 ? (
            <EmptyState title="Nothing sold in this period" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Product</Th>
                  <Th className="text-right">Units</Th>
                  <Th className="text-right">Revenue ({CURRENCY})</Th>
                  <Th className="text-right">Margin ({CURRENCY})</Th>
                </tr>
              </thead>
              <tbody>
                {byProduct.slice(0, 20).map((line) => (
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
                    <Td className="numeric text-right">{formatAmount(line.revenue)}</Td>
                    <Td className="numeric text-right font-medium">
                      {formatAmount(line.margin)}
                      <span className="block text-xs font-normal text-ink-faint">
                        {line.marginPct.toFixed(1)}%
                      </span>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        <Card
          title="Thinnest margins"
          description="Lowest margin percentage — candidates for a price review or a better supplier cost."
          bodyClassName={thinMargins.length === 0 ? "p-4" : "p-0"}
        >
          {thinMargins.length === 0 ? (
            <EmptyState title="Nothing sold in this period" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Product</Th>
                  <Th className="text-right">Revenue ({CURRENCY})</Th>
                  <Th className="text-right">Cost ({CURRENCY})</Th>
                  <Th className="text-right">Margin</Th>
                </tr>
              </thead>
              <tbody>
                {thinMargins.map((line) => (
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
                      {formatAmount(line.revenue)}
                    </Td>
                    <Td className="numeric text-right text-ink-soft">{formatAmount(line.cost)}</Td>
                    <Td className="numeric text-right">
                      <Badge tone={line.marginPct < 10 ? "danger" : "warn"}>
                        {line.marginPct.toFixed(1)}%
                      </Badge>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>

      <p className="mt-5 text-xs text-ink-soft">
        Cost of goods sold uses the unit cost of the batch each line was drawn from, so figures for
        past periods stay correct after a supplier price change. Wholesale lines that have not been
        picked yet carry no batch, and therefore no cost, until they are.
      </p>
    </>
  );
}
