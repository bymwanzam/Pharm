import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import { formatAmount, formatMoney, toNumber, CURRENCY } from "@/lib/money";
import { formatDate, daysUntil, titleCase } from "@/lib/format";
import {
  Badge,
  ButtonLink,
  Card,
  DescriptionList,
  EmptyState,
  PageHeader,
  Table,
  Td,
  Th,
} from "@/components/ui";
import { ExpiryBadge } from "@/components/status";
import { ProductForm } from "../product-form";
import { updateProduct } from "../actions";

export default async function ProductDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requirePermission("product.view");
  const { id } = await params;

  const product = await db.product.findUnique({
    where: { id },
    include: {
      category: true,
      batches: {
        include: {
          supplier: { select: { name: true } },
          stock: { include: { branch: { select: { id: true, name: true } } } },
        },
        orderBy: { expiryDate: "asc" },
      },
      priceHistory: { orderBy: { effectiveFrom: "desc" }, take: 10 },
    },
  });

  if (!product) notFound();

  const categories = await db.productCategory.findMany({ orderBy: { name: "asc" } });

  // On-hand per branch, aggregated from the batch/stock rows we already loaded.
  const byBranch = new Map<string, { name: string; quantity: number }>();
  let totalOnHand = 0;
  let totalStockValue = 0;

  for (const batch of product.batches) {
    for (const row of batch.stock) {
      if (row.quantity === 0) continue;
      const entry = byBranch.get(row.branchId) ?? { name: row.branch.name, quantity: 0 };
      entry.quantity += row.quantity;
      byBranch.set(row.branchId, entry);
      totalOnHand += row.quantity;
      totalStockValue += row.quantity * toNumber(batch.unitCost);
    }
  }

  const canManage = can(user.role, "product.manage");
  const margin =
    toNumber(product.retailPrice) > 0
      ? ((toNumber(product.retailPrice) - averageCost(product.batches)) /
          toNumber(product.retailPrice)) *
        100
      : 0;

  return (
    <>
      <PageHeader
        title={product.genericName}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <span>{product.brandName ?? "No brand name"}</span>
            <span className="text-ink-faint">·</span>
            <span className="numeric">{product.sku}</span>
            {product.isControlled ? <Badge tone="danger">Controlled</Badge> : null}
            {!product.isActive ? <Badge tone="neutral">Inactive</Badge> : null}
          </span>
        }
        actions={<ButtonLink href="/products">Back to catalog</ButtonLink>}
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2">
          {canManage ? (
            <ProductForm
              action={updateProduct}
              categories={categories}
              canEditPrice={can(user.role, "product.price")}
              submitLabel="Save changes"
              values={{
                id: product.id,
                sku: product.sku,
                barcode: product.barcode ?? "",
                genericName: product.genericName,
                brandName: product.brandName ?? "",
                categoryId: product.categoryId,
                dosageForm: product.dosageForm,
                strength: product.strength ?? "",
                unitOfMeasure: product.unitOfMeasure,
                isControlled: product.isControlled,
                reorderLevel: product.reorderLevel,
                retailPrice: toNumber(product.retailPrice),
                wholesalePrice: toNumber(product.wholesalePrice),
                isActive: product.isActive,
              }}
            />
          ) : (
            <Card title="Details">
              <DescriptionList
                items={[
                  ["Category", product.category.name],
                  ["Dosage form", titleCase(product.dosageForm)],
                  ["Strength", product.strength ?? "—"],
                  ["Unit of measure", product.unitOfMeasure],
                  ["Retail price", formatMoney(product.retailPrice)],
                  ["Wholesale price", formatMoney(product.wholesalePrice)],
                  ["Reorder level", String(product.reorderLevel)],
                  ["Controlled", product.isControlled ? "Yes" : "No"],
                ]}
              />
            </Card>
          )}
        </div>

        <div className="flex flex-col gap-5">
          <Card title="Stock on hand">
            <p className="numeric text-3xl font-semibold tracking-tight text-ink">
              {totalOnHand}
              <span className="ml-1 text-sm font-normal text-ink-soft">{product.unitOfMeasure}s</span>
            </p>
            {totalOnHand <= product.reorderLevel ? (
              <div className="mt-2">
                <Badge tone="danger">At or below reorder level ({product.reorderLevel})</Badge>
              </div>
            ) : null}

            <dl className="mt-4 space-y-1.5 border-t border-line pt-3 text-sm">
              {byBranch.size === 0 ? (
                <p className="text-sm text-ink-soft">No stock at any location.</p>
              ) : (
                [...byBranch.values()].map((branch) => (
                  <div key={branch.name} className="flex justify-between gap-3">
                    <dt className="text-ink-soft">{branch.name}</dt>
                    <dd className="numeric font-medium">{branch.quantity}</dd>
                  </div>
                ))
              )}
            </dl>

            <div className="mt-3 flex justify-between border-t border-line pt-3 text-sm">
              <span className="text-ink-soft">Stock value at cost</span>
              <span className="numeric font-medium">{formatMoney(totalStockValue)}</span>
            </div>
            <div className="mt-1 flex justify-between text-sm">
              <span className="text-ink-soft">Retail margin</span>
              <span className="numeric font-medium">{margin.toFixed(1)}%</span>
            </div>
          </Card>

          <Card title="Price history" description="Section 6: historical prices are preserved.">
            {product.priceHistory.length === 0 ? (
              <p className="text-sm text-ink-soft">No recorded changes.</p>
            ) : (
              <ul className="space-y-2.5 text-sm">
                {product.priceHistory.map((entry) => (
                  <li key={entry.id} className="border-b border-line pb-2.5 last:border-0 last:pb-0">
                    <div className="flex justify-between gap-3">
                      <span className="text-ink-soft">{formatDate(entry.effectiveFrom)}</span>
                      <span className="numeric">
                        R {formatAmount(entry.retailPrice)} / W {formatAmount(entry.wholesalePrice)}
                      </span>
                    </div>
                    {entry.note ? (
                      <p className="mt-0.5 text-xs text-ink-faint">{entry.note}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <div className="mt-5">
        <Card
          title="Batches"
          description="FEFO dispensing draws from the earliest expiry with stock."
          bodyClassName="p-0"
          actions={
            <ButtonLink href={`/inventory/batches?product=${product.id}`} size="sm">
              Open in inventory
            </ButtonLink>
          }
        >
          {product.batches.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title="No batches yet"
                description="Batches are created when goods are received against a purchase order."
              />
            </div>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Batch</Th>
                  <Th>Expiry</Th>
                  <Th>Supplier</Th>
                  <Th className="text-right">Unit cost ({CURRENCY})</Th>
                  <Th>Locations</Th>
                  <Th className="text-right">On hand</Th>
                </tr>
              </thead>
              <tbody>
                {product.batches.map((batch) => {
                  const onHand = batch.stock.reduce((total, row) => total + row.quantity, 0);
                  return (
                    <tr key={batch.id} className={onHand === 0 ? "text-ink-faint" : undefined}>
                      <Td className="numeric font-medium">{batch.batchNumber}</Td>
                      <Td>
                        <span className="flex items-center gap-2">
                          {formatDate(batch.expiryDate)}
                          <ExpiryBadge days={daysUntil(batch.expiryDate)} />
                        </span>
                      </Td>
                      <Td className="text-ink-soft">{batch.supplier?.name ?? "—"}</Td>
                      <Td className="numeric text-right">{formatAmount(batch.unitCost)}</Td>
                      <Td className="text-xs text-ink-soft">
                        {batch.stock
                          .filter((row) => row.quantity > 0)
                          .map((row) => `${row.branch.name} (${row.quantity})`)
                          .join(", ") || "—"}
                      </Td>
                      <Td className="numeric text-right font-medium">{onHand}</Td>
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

function averageCost(batches: Array<{ unitCost: unknown; stock: Array<{ quantity: number }> }>): number {
  let value = 0;
  let units = 0;
  for (const batch of batches) {
    const onHand = batch.stock.reduce((total, row) => total + row.quantity, 0);
    if (onHand <= 0) continue;
    value += onHand * toNumber(batch.unitCost as never);
    units += onHand;
  }
  return units > 0 ? value / units : 0;
}
