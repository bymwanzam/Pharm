import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { MovementTypeBadge } from "@/components/status";
import { DateField, FilterBar, Pagination, SearchField, SelectField } from "@/components/filters";
import { formatDateTime, formatDate, titleCase } from "@/lib/format";
import { StockMovementType } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

export const metadata = { title: "Stock Ledger" };

const PAGE_SIZE = 50;

/** Movement types whose reference id points at a page we can link to. */
const REFERENCE_LINKS: Partial<Record<StockMovementType, (id: string) => string>> = {
  SALE_OUT: (id) => `/sales/${id}`,
  RETURN_IN: (id) => `/sales/${id}`,
  WHOLESALE_OUT: (id) => `/wholesale/${id}`,
};

export default async function MovementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("inventory.view");
  const params = await searchParams;

  const q = params.q?.trim() ?? "";
  const type = params.type ?? "";
  const branchFilter = user.branchId ?? params.branch ?? "";
  const from = params.from ? new Date(params.from) : null;
  const to = params.to ? new Date(`${params.to}T23:59:59`) : null;
  const page = Math.max(1, Number(params.page ?? 1) || 1);

  const where: Prisma.StockMovementWhereInput = {
    ...(branchFilter ? { branchId: branchFilter } : {}),
    ...(type ? { type: type as StockMovementType } : {}),
    ...(from || to
      ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
      : {}),
    ...(q
      ? {
          OR: [
            { batch: { batchNumber: { contains: q, mode: "insensitive" as const } } },
            {
              batch: {
                product: { genericName: { contains: q, mode: "insensitive" as const } },
              },
            },
            { reason: { contains: q, mode: "insensitive" as const } },
            { referenceId: { equals: q } },
          ],
        }
      : {}),
  };

  const [movements, total, branches] = await Promise.all([
    db.stockMovement.findMany({
      where,
      include: {
        performedBy: { select: { name: true } },
        batch: {
          include: { product: { select: { id: true, genericName: true, unitOfMeasure: true } } },
        },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.stockMovement.count({ where }),
    db.branch.findMany({ orderBy: { name: "asc" } }),
  ]);

  const branchNames = new Map(branches.map((branch) => [branch.id, branch.name]));

  return (
    <>
      <PageHeader
        title="Stock Ledger"
        subtitle="Every single stock change, in order. Nothing writes to stock without landing here."
      />

      <FilterBar action="/inventory/movements" resetHref="/inventory/movements">
        <SearchField defaultValue={q} placeholder="Product, batch number, reason or reference id" />
        <SelectField
          name="type"
          label="Movement type"
          defaultValue={type}
          options={Object.values(StockMovementType).map((value) => ({
            value,
            label: titleCase(value),
          }))}
        />
        {!user.branchId ? (
          <SelectField
            name="branch"
            label="Location"
            defaultValue={branchFilter}
            options={branches.map((branch) => ({ value: branch.id, label: branch.name }))}
          />
        ) : null}
        <DateField name="from" label="From" defaultValue={params.from} />
        <DateField name="to" label="To" defaultValue={params.to} />
      </FilterBar>

      <Card bodyClassName="p-0">
        {movements.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No movements match these filters"
              description="Sales, receipts, transfers and adjustments all appear in this ledger."
            />
          </div>
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Type</Th>
                  <Th>Product / batch</Th>
                  {!user.branchId ? <Th>Location</Th> : null}
                  <Th className="text-right">Change</Th>
                  <Th>By</Th>
                  <Th>Reason / reference</Th>
                </tr>
              </thead>
              <tbody>
                {movements.map((movement) => {
                  const link =
                    movement.referenceId && REFERENCE_LINKS[movement.type]
                      ? REFERENCE_LINKS[movement.type]!(movement.referenceId)
                      : null;
                  return (
                    <tr key={movement.id} className="hover:bg-canvas">
                      <Td className="whitespace-nowrap text-xs text-ink-soft">
                        {formatDateTime(movement.createdAt)}
                      </Td>
                      <Td>
                        <MovementTypeBadge type={movement.type} />
                      </Td>
                      <Td>
                        <Link
                          href={`/products/${movement.batch.product.id}`}
                          className="text-sm text-ink hover:text-brand hover:underline"
                        >
                          {movement.batch.product.genericName}
                        </Link>
                        <span className="numeric block text-xs text-ink-soft">
                          #{movement.batch.batchNumber} · exp{" "}
                          {formatDate(movement.batch.expiryDate)}
                        </span>
                      </Td>
                      {!user.branchId ? (
                        <Td className="text-xs text-ink-soft">
                          {branchNames.get(movement.branchId) ?? movement.branchId}
                        </Td>
                      ) : null}
                      <Td
                        className={`numeric text-right font-semibold ${
                          movement.quantity < 0 ? "text-danger" : "text-ok"
                        }`}
                      >
                        {movement.quantity > 0 ? `+${movement.quantity}` : movement.quantity}
                      </Td>
                      <Td className="text-xs text-ink-soft">{movement.performedBy.name}</Td>
                      <Td className="max-w-64 text-xs text-ink-soft">
                        <span className="block truncate">{movement.reason ?? "—"}</span>
                        {link ? (
                          <Link href={link} className="text-brand hover:underline">
                            View source document
                          </Link>
                        ) : null}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              basePath="/inventory/movements"
              params={params}
            />
          </>
        )}
      </Card>
    </>
  );
}
