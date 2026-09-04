import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { Badge, ButtonLink, Card, EmptyState, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { FilterBar, SearchField, SelectField } from "@/components/filters";
import { formatAmount, formatMoney, toNumber, CURRENCY } from "@/lib/money";
import { expiryCutoff } from "@/server/inventory";
import { EXPIRY_ALERT_DAYS } from "@/lib/constants";

export const metadata = { title: "Stock on Hand" };

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("inventory.view");
  const params = await searchParams;

  const q = params.q?.trim() ?? "";
  const branchFilter = user.branchId ?? params.branch ?? "";
  const view = params.view ?? "";

  const branches = await db.branch.findMany({
    where: { isActive: true },
    orderBy: [{ type: "asc" }, { name: "asc" }],
  });

  // One row per (product, branch): sum the batch quantities held there.
  const stockRows = await db.stock.findMany({
    where: {
      quantity: { gt: 0 },
      ...(branchFilter ? { branchId: branchFilter } : {}),
      ...(q
        ? {
            batch: {
              product: {
                OR: [
                  { genericName: { contains: q, mode: "insensitive" as const } },
                  { brandName: { contains: q, mode: "insensitive" as const } },
                  { sku: { contains: q, mode: "insensitive" as const } },
                ],
              },
            },
          }
        : {}),
    },
    include: {
      branch: { select: { id: true, name: true } },
      batch: {
        include: {
          product: {
            select: {
              id: true,
              genericName: true,
              brandName: true,
              strength: true,
              sku: true,
              unitOfMeasure: true,
              reorderLevel: true,
              retailPrice: true,
              isControlled: true,
            },
          },
        },
      },
    },
  });

  type Row = {
    key: string;
    productId: string;
    productName: string;
    productMeta: string;
    sku: string;
    unit: string;
    isControlled: boolean;
    reorderLevel: number;
    branchName: string;
    quantity: number;
    costValue: number;
    retailValue: number;
    expiringSoon: number;
  };

  const cutoff = expiryCutoff();
  const grouped = new Map<string, Row>();

  for (const row of stockRows) {
    const product = row.batch.product;
    const key = `${product.id}:${row.branchId}`;
    const entry =
      grouped.get(key) ??
      ({
        key,
        productId: product.id,
        productName: product.genericName,
        productMeta:
          [product.brandName, product.strength].filter(Boolean).join(" · ") || product.sku,
        sku: product.sku,
        unit: product.unitOfMeasure,
        isControlled: product.isControlled,
        reorderLevel: product.reorderLevel,
        branchName: row.branch.name,
        quantity: 0,
        costValue: 0,
        retailValue: 0,
        expiringSoon: 0,
      } satisfies Row);

    entry.quantity += row.quantity;
    entry.costValue += row.quantity * toNumber(row.batch.unitCost);
    entry.retailValue += row.quantity * toNumber(product.retailPrice);
    if (row.batch.expiryDate <= cutoff) entry.expiringSoon += row.quantity;

    grouped.set(key, entry);
  }

  let rows = [...grouped.values()];
  if (view === "reorder") rows = rows.filter((row) => row.quantity <= row.reorderLevel);
  if (view === "expiring") rows = rows.filter((row) => row.expiringSoon > 0);
  if (view === "controlled") rows = rows.filter((row) => row.isControlled);
  rows.sort((a, b) => a.productName.localeCompare(b.productName) || a.branchName.localeCompare(b.branchName));

  const totalCost = rows.reduce((total, row) => total + row.costValue, 0);
  const totalRetail = rows.reduce((total, row) => total + row.retailValue, 0);
  const reorderCount = [...grouped.values()].filter((row) => row.quantity <= row.reorderLevel).length;
  const expiringCount = [...grouped.values()].filter((row) => row.expiringSoon > 0).length;

  return (
    <>
      <PageHeader
        title="Stock on Hand"
        subtitle="Live batch-level stock, aggregated per product and location."
        actions={
          <>
            <ButtonLink href="/inventory/batches">Batches & expiry</ButtonLink>
          </>
        }
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label={`Stock value at cost (${CURRENCY})`} value={formatAmount(totalCost)} />
        <Stat
          label={`Retail value (${CURRENCY})`}
          value={formatAmount(totalRetail)}
          hint={`Potential margin ${formatMoney(totalRetail - totalCost)}`}
        />
        <Stat
          label="At/below reorder level"
          value={reorderCount}
          tone={reorderCount > 0 ? "warn" : "neutral"}
          href="/inventory?view=reorder"
        />
        <Stat
          label={`Expiring within ${EXPIRY_ALERT_DAYS}d`}
          value={expiringCount}
          tone={expiringCount > 0 ? "danger" : "neutral"}
          href="/inventory/batches?view=expiring"
        />
      </div>

      <FilterBar action="/inventory" resetHref="/inventory">
        <SearchField defaultValue={q} placeholder="Product name or SKU" />
        {!user.branchId ? (
          <SelectField
            name="branch"
            label="Location"
            defaultValue={branchFilter}
            options={branches.map((branch) => ({ value: branch.id, label: branch.name }))}
          />
        ) : null}
        <SelectField
          name="view"
          label="View"
          defaultValue={view}
          allLabel="All stock"
          options={[
            { value: "reorder", label: "At/below reorder level" },
            { value: "expiring", label: "Holding expiring stock" },
            { value: "controlled", label: "Controlled substances" },
          ]}
        />
      </FilterBar>

      <Card bodyClassName="p-0">
        {rows.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No stock matches these filters"
              description="Stock arrives through a Goods Received Note against a purchase order."
              action={
                <ButtonLink href="/procurement" size="sm">
                  Go to purchase orders
                </ButtonLink>
              }
            />
          </div>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Product</Th>
                {!user.branchId ? <Th>Location</Th> : null}
                <Th className="text-right">On hand</Th>
                <Th className="text-right">Reorder at</Th>
                <Th className="text-right">Expiring soon</Th>
                <Th className="text-right">Cost value ({CURRENCY})</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="hover:bg-canvas">
                  <Td>
                    <Link
                      href={`/products/${row.productId}`}
                      className="font-medium text-ink hover:text-brand hover:underline"
                    >
                      {row.productName}
                    </Link>
                    <span className="block text-xs text-ink-soft">{row.productMeta}</span>
                    {row.isControlled ? (
                      <Badge tone="danger" className="mt-1">
                        Controlled
                      </Badge>
                    ) : null}
                  </Td>
                  {!user.branchId ? <Td className="text-ink-soft">{row.branchName}</Td> : null}
                  <Td className="numeric text-right">
                    <span
                      className={
                        row.quantity <= row.reorderLevel ? "font-semibold text-danger" : "font-medium"
                      }
                    >
                      {row.quantity}
                    </span>
                    <span className="block text-xs text-ink-faint">{row.unit}s</span>
                  </Td>
                  <Td className="numeric text-right text-ink-soft">{row.reorderLevel}</Td>
                  <Td className="numeric text-right">
                    {row.expiringSoon > 0 ? (
                      <Badge tone="warn">{row.expiringSoon}</Badge>
                    ) : (
                      <span className="text-ink-faint">—</span>
                    )}
                  </Td>
                  <Td className="numeric text-right">{formatAmount(row.costValue)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
