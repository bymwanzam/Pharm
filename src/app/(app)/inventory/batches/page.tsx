import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import { Badge, Card, EmptyState, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { ExpiryBadge } from "@/components/status";
import { FilterBar, Pagination, SearchField, SelectField } from "@/components/filters";
import { formatDate, daysUntil } from "@/lib/format";
import { formatAmount, CURRENCY } from "@/lib/money";
import { EXPIRY_ALERT_DAYS } from "@/lib/constants";
import { expiryCutoff } from "@/server/inventory";
import { AdjustStockPanel } from "./adjust-panel";
import type { Prisma } from "@/generated/prisma/client";

export const metadata = { title: "Batches & Expiry" };

const PAGE_SIZE = 40;

export default async function BatchesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("inventory.view");
  const params = await searchParams;

  const q = params.q?.trim() ?? "";
  const view = params.view ?? "";
  const productId = params.product ?? "";
  const branchFilter = user.branchId ?? params.branch ?? "";
  const page = Math.max(1, Number(params.page ?? 1) || 1);

  const cutoff = expiryCutoff();
  const now = new Date();

  const where: Prisma.BatchWhereInput = {
    ...(productId ? { productId } : {}),
    ...(q
      ? {
          OR: [
            { batchNumber: { contains: q, mode: "insensitive" as const } },
            { product: { genericName: { contains: q, mode: "insensitive" as const } } },
            { product: { brandName: { contains: q, mode: "insensitive" as const } } },
            { product: { sku: { contains: q, mode: "insensitive" as const } } },
          ],
        }
      : {}),
    ...(view === "expiring" ? { expiryDate: { gt: now, lte: cutoff } } : {}),
    ...(view === "expired" ? { expiryDate: { lte: now } } : {}),
    ...(branchFilter ? { stock: { some: { branchId: branchFilter, quantity: { gt: 0 } } } } : {}),
    ...(view === "instock" ? { stock: { some: { quantity: { gt: 0 } } } } : {}),
  };

  const [batches, total, branches, expiringCount, expiredCount] = await Promise.all([
    db.batch.findMany({
      where,
      include: {
        product: { select: { id: true, genericName: true, brandName: true, strength: true, sku: true, unitOfMeasure: true } },
        supplier: { select: { name: true } },
        stock: { include: { branch: { select: { id: true, name: true } } } },
      },
      orderBy: [{ expiryDate: "asc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.batch.count({ where }),
    db.branch.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
    db.batch.count({
      where: { expiryDate: { gt: now, lte: cutoff }, stock: { some: { quantity: { gt: 0 } } } },
    }),
    db.batch.count({
      where: { expiryDate: { lte: now }, stock: { some: { quantity: { gt: 0 } } } },
    }),
  ]);

  const canAdjust = can(user.role, "inventory.adjust");

  return (
    <>
      <PageHeader
        title="Batches & Expiry"
        subtitle={`Every batch, ordered by expiry. Batches within ${EXPIRY_ALERT_DAYS} days are flagged for prioritised sale, discount or supplier return.`}
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <Stat
          label={`Expiring within ${EXPIRY_ALERT_DAYS}d`}
          value={expiringCount}
          tone={expiringCount > 0 ? "warn" : "neutral"}
          hint="Batches still holding stock"
          href="/inventory/batches?view=expiring"
        />
        <Stat
          label="Already expired"
          value={expiredCount}
          tone={expiredCount > 0 ? "danger" : "neutral"}
          hint="Excluded from FEFO; write these off"
          href="/inventory/batches?view=expired"
        />
        <Stat label="Batches in view" value={total} />
      </div>

      <FilterBar action="/inventory/batches" resetHref="/inventory/batches">
        <SearchField defaultValue={q} placeholder="Batch number, product or SKU" />
        {!user.branchId ? (
          <SelectField
            name="branch"
            label="Holding location"
            defaultValue={branchFilter}
            options={branches.map((branch) => ({ value: branch.id, label: branch.name }))}
          />
        ) : null}
        <SelectField
          name="view"
          label="View"
          defaultValue={view}
          allLabel="All batches"
          options={[
            { value: "instock", label: "With stock remaining" },
            { value: "expiring", label: `Expiring within ${EXPIRY_ALERT_DAYS}d` },
            { value: "expired", label: "Expired" },
          ]}
        />
      </FilterBar>

      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <Card bodyClassName="p-0">
          {batches.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title="No batches match these filters"
                description="Batches are created when goods are received against a purchase order."
              />
            </div>
          ) : (
            <>
              <Table>
                <thead>
                  <tr>
                    <Th>Product</Th>
                    <Th>Batch</Th>
                    <Th>Expiry</Th>
                    <Th>Held at</Th>
                    <Th className="text-right">On hand</Th>
                    <Th className="text-right">Cost ({CURRENCY})</Th>
                  </tr>
                </thead>
                <tbody>
                  {batches.map((batch) => {
                    const visible = batch.stock.filter(
                      (row) => row.quantity > 0 && (!branchFilter || row.branchId === branchFilter),
                    );
                    const onHand = visible.reduce((total, row) => total + row.quantity, 0);
                    return (
                      <tr key={batch.id} className={onHand === 0 ? "text-ink-faint" : "hover:bg-canvas"}>
                        <Td>
                          <Link
                            href={`/products/${batch.product.id}`}
                            className="font-medium text-ink hover:text-brand hover:underline"
                          >
                            {batch.product.genericName}
                          </Link>
                          <span className="block text-xs text-ink-soft">
                            {[batch.product.brandName, batch.product.strength]
                              .filter(Boolean)
                              .join(" · ") || batch.product.sku}
                          </span>
                        </Td>
                        <Td className="numeric text-xs">
                          {batch.batchNumber}
                          <span className="block text-ink-faint">
                            {batch.supplier?.name ?? "No supplier"}
                          </span>
                        </Td>
                        <Td>
                          <span className="block text-xs">{formatDate(batch.expiryDate)}</span>
                          <ExpiryBadge days={daysUntil(batch.expiryDate)} />
                        </Td>
                        <Td className="text-xs text-ink-soft">
                          {visible.map((row) => `${row.branch.name} (${row.quantity})`).join(", ") ||
                            "—"}
                        </Td>
                        <Td className="numeric text-right font-medium">{onHand}</Td>
                        <Td className="numeric text-right">{formatAmount(batch.unitCost)}</Td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
              <Pagination
                page={page}
                pageSize={PAGE_SIZE}
                total={total}
                basePath="/inventory/batches"
                params={params}
              />
            </>
          )}
        </Card>

        {canAdjust ? (
          <AdjustStockPanel
            branches={branches.map((branch) => ({ id: branch.id, name: branch.name }))}
            lockedBranchId={user.branchId}
            batches={batches
              .filter((batch) => batch.stock.some((row) => row.quantity > 0))
              .map((batch) => ({
                id: batch.id,
                label: `${batch.product.genericName} #${batch.batchNumber}`,
                expiry: formatDate(batch.expiryDate),
                locations: batch.stock
                  .filter((row) => row.quantity > 0)
                  .map((row) => ({ branchId: row.branchId, quantity: row.quantity })),
              }))}
          />
        ) : (
          <Card title="Adjustments">
            <p className="text-sm text-ink-soft">
              Your role can view batches but not adjust stock. Ask a branch manager or pharmacist to
              record damage, loss or an expiry write-off.
            </p>
          </Card>
        )}
      </div>

      <div className="mt-4">
        <Badge tone="info">
          FEFO note: expired batches are excluded from dispensing automatically — write them off to
          clear them from stock value.
        </Badge>
      </div>
    </>
  );
}
