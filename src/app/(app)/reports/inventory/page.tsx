import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { Badge, ButtonLink, Card, EmptyState, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { formatAmount, CURRENCY } from "@/lib/money";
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
import { RangeFilter } from "../range-filter";

export const metadata = { title: "Stock Status Report" };

export default async function InventoryReportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("reports.view");
  const params = await searchParams;

  const range = parseRange(params);
  const branchId = reportBranchId(user, params);

  const [branches, stock, retail, wholesale] = await Promise.all([
    db.branch.findMany({ where: { isActive: true }, orderBy: [{ type: "asc" }, { name: "asc" }] }),
    stockStatus(branchId, expiryCutoff()),
    salesSummary(range, branchId),
    wholesaleSummary(range, branchId),
  ]);

  const movement = new Map(
    mergeProductLines(retail.byProduct, wholesale.byProduct).map((line) => [
      line.productId,
      line.quantity,
    ]),
  );

  // A "days of cover" figure turns raw quantity into a restocking signal: at
  // the period's rate of sale, how long does what's on the shelf last?
  const withCover = stock.rows.map((row) => {
    const sold = movement.get(row.productId) ?? 0;
    const perDay = sold / range.days;
    return {
      ...row,
      sold,
      daysOfCover: perDay > 0 ? Math.round(row.quantity / perDay) : null,
    };
  });

  const reorderRows = withCover
    .filter((row) => row.reorderLevel > 0 && row.quantity <= row.reorderLevel)
    .sort((a, b) => a.quantity - b.quantity);
  const expiringRows = withCover
    .filter((row) => row.expiringUnits > 0 || row.expiredUnits > 0)
    .sort((a, b) => b.expiredUnits - a.expiredUnits || b.expiringUnits - a.expiringUnits);

  const fastMovers = [...withCover].filter((row) => row.sold > 0).sort((a, b) => b.sold - a.sold);
  const slowMovers = withCover
    .filter((row) => row.sold === 0 && row.quantity > 0)
    .sort((a, b) => b.costValue - a.costValue);
  const deadCapital = slowMovers.reduce((total, row) => total + row.costValue, 0);

  return (
    <>
      <PageHeader
        title="Stock Status Report"
        subtitle={`Position now · movement measured over ${range.label} · ${
          user.branchName ?? "all locations"
        }`}
        actions={
          <>
            <ButtonLink href="/inventory/batches">Batch detail</ButtonLink>
            <PrintButton label="Print" />
          </>
        }
      />

      <RangeFilter
        action="/reports/inventory"
        range={range}
        branches={branches}
        branchId={branchId}
        pinned={Boolean(user.branchId)}
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label={`Value at cost (${CURRENCY})`}
          value={formatAmount(stock.totalCost)}
          hint={`${stock.rows.length} product line${stock.rows.length === 1 ? "" : "s"} held`}
        />
        <Stat
          label={`Retail value (${CURRENCY})`}
          value={formatAmount(stock.totalRetail)}
          hint={`Potential margin ${formatAmount(stock.totalRetail - stock.totalCost)}`}
        />
        <Stat
          label="At/below reorder level"
          value={reorderRows.length}
          tone={reorderRows.length > 0 ? "warn" : "neutral"}
          href="/inventory?view=reorder"
        />
        <Stat
          label="Out of stock"
          value={stock.stockouts.length}
          tone={stock.stockouts.length > 0 ? "danger" : "neutral"}
          hint="Active products with nothing on hand"
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card
          title="Reorder list"
          description="At or below reorder level — raise a purchase order before these run out."
          actions={
            <Link href="/procurement/new" className="text-xs font-medium text-brand hover:underline">
              New purchase order
            </Link>
          }
          bodyClassName={reorderRows.length === 0 ? "p-4" : "p-0"}
        >
          {reorderRows.length === 0 ? (
            <EmptyState
              title="Nothing to reorder"
              description="Every product is above its reorder level."
            />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Product</Th>
                  <Th className="text-right">On hand</Th>
                  <Th className="text-right">Reorder at</Th>
                  <Th className="text-right">Days of cover</Th>
                </tr>
              </thead>
              <tbody>
                {reorderRows.map((row) => (
                  <tr key={row.productId} className="hover:bg-canvas">
                    <Td>
                      <Link
                        href={`/products/${row.productId}`}
                        className="font-medium text-ink hover:text-brand hover:underline"
                      >
                        {row.productName}
                      </Link>
                      <span className="block text-xs text-ink-soft">{row.meta}</span>
                    </Td>
                    <Td className="numeric text-right font-semibold text-danger">
                      {row.quantity}
                      <span className="block text-xs font-normal text-ink-faint">{row.unit}s</span>
                    </Td>
                    <Td className="numeric text-right text-ink-soft">{row.reorderLevel}</Td>
                    <Td className="numeric text-right text-ink-soft">
                      {row.daysOfCover === null ? "—" : `${row.daysOfCover}d`}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        <Card
          title="Expiry exposure"
          description={`Units already expired, or expiring within ${EXPIRY_ALERT_DAYS} days.`}
          actions={
            <Link
              href="/inventory/batches?view=expiring"
              className="text-xs font-medium text-brand hover:underline"
            >
              Batch detail
            </Link>
          }
          bodyClassName={expiringRows.length === 0 ? "p-4" : "p-0"}
        >
          {expiringRows.length === 0 ? (
            <EmptyState
              title="No expiry exposure"
              description={`Nothing on hand expires within ${EXPIRY_ALERT_DAYS} days.`}
            />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Product</Th>
                  <Th className="text-right">Expired</Th>
                  <Th className="text-right">Expiring</Th>
                  <Th className="text-right">On hand</Th>
                </tr>
              </thead>
              <tbody>
                {expiringRows.map((row) => (
                  <tr key={row.productId} className="hover:bg-canvas">
                    <Td>
                      <Link
                        href={`/products/${row.productId}`}
                        className="font-medium text-ink hover:text-brand hover:underline"
                      >
                        {row.productName}
                      </Link>
                      <span className="block text-xs text-ink-soft">{row.meta}</span>
                    </Td>
                    <Td className="numeric text-right">
                      {row.expiredUnits > 0 ? (
                        <Badge tone="danger">{row.expiredUnits}</Badge>
                      ) : (
                        <span className="text-ink-faint">—</span>
                      )}
                    </Td>
                    <Td className="numeric text-right">
                      {row.expiringUnits > 0 ? (
                        <Badge tone="warn">{row.expiringUnits}</Badge>
                      ) : (
                        <span className="text-ink-faint">—</span>
                      )}
                    </Td>
                    <Td className="numeric text-right text-ink-soft">{row.quantity}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        <Card
          title="Fast movers"
          description={`Highest unit volume over ${range.days} day${range.days === 1 ? "" : "s"}.`}
          bodyClassName={fastMovers.length === 0 ? "p-4" : "p-0"}
        >
          {fastMovers.length === 0 ? (
            <EmptyState title="No movement in this period" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Product</Th>
                  <Th className="text-right">Units sold</Th>
                  <Th className="text-right">On hand</Th>
                  <Th className="text-right">Days of cover</Th>
                </tr>
              </thead>
              <tbody>
                {fastMovers.slice(0, 15).map((row) => (
                  <tr key={row.productId} className="hover:bg-canvas">
                    <Td>
                      <Link
                        href={`/products/${row.productId}`}
                        className="font-medium text-ink hover:text-brand hover:underline"
                      >
                        {row.productName}
                      </Link>
                      <span className="block text-xs text-ink-soft">{row.meta}</span>
                    </Td>
                    <Td className="numeric text-right font-medium">
                      {row.sold.toLocaleString()}
                    </Td>
                    <Td className="numeric text-right text-ink-soft">{row.quantity}</Td>
                    <Td className="numeric text-right">
                      {row.daysOfCover === null ? (
                        "—"
                      ) : row.daysOfCover <= 14 ? (
                        <Badge tone="warn">{row.daysOfCover}d</Badge>
                      ) : (
                        <span className="text-ink-soft">{row.daysOfCover}d</span>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        <Card
          title="Slow movers"
          description={`Held in stock but not sold at all in the period — ${formatAmount(
            deadCapital,
          )} ${CURRENCY} of capital tied up.`}
          bodyClassName={slowMovers.length === 0 ? "p-4" : "p-0"}
        >
          {slowMovers.length === 0 ? (
            <EmptyState
              title="Everything is moving"
              description="Every product held has sold at least once in this period."
            />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Product</Th>
                  <Th className="text-right">On hand</Th>
                  <Th className="text-right">Tied-up cost ({CURRENCY})</Th>
                </tr>
              </thead>
              <tbody>
                {slowMovers.slice(0, 15).map((row) => (
                  <tr key={row.productId} className="hover:bg-canvas">
                    <Td>
                      <Link
                        href={`/products/${row.productId}`}
                        className="font-medium text-ink hover:text-brand hover:underline"
                      >
                        {row.productName}
                      </Link>
                      <span className="block text-xs text-ink-soft">{row.meta}</span>
                    </Td>
                    <Td className="numeric text-right text-ink-soft">
                      {row.quantity}
                      <span className="block text-xs text-ink-faint">{row.unit}s</span>
                    </Td>
                    <Td className="numeric text-right font-medium">{formatAmount(row.costValue)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        {stock.stockouts.length > 0 ? (
          <Card
            title="Stockouts"
            description="Active catalog products with no sellable stock at this location."
            className="lg:col-span-2"
            bodyClassName="p-0"
          >
            <Table>
              <thead>
                <tr>
                  <Th>Product</Th>
                  <Th className="text-right">Reorder level</Th>
                </tr>
              </thead>
              <tbody>
                {stock.stockouts.slice(0, 30).map((row) => (
                  <tr key={row.productId} className="hover:bg-canvas">
                    <Td>
                      <Link
                        href={`/products/${row.productId}`}
                        className="font-medium text-ink hover:text-brand hover:underline"
                      >
                        {row.productName}
                      </Link>
                      <span className="block text-xs text-ink-soft">{row.meta}</span>
                    </Td>
                    <Td className="numeric text-right text-ink-soft">{row.reorderLevel}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        ) : null}
      </div>
    </>
  );
}
