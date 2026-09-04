import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { toNumber } from "@/lib/money";
import { BranchType } from "@/generated/prisma/enums";
import { PosTerminal, type PosProduct } from "./pos-terminal";

export const metadata = { title: "Point of Sale" };

export default async function PosPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("pos.operate");
  const params = await searchParams;

  // Branch-pinned staff always sell at their own counter. Users who span every
  // branch (Super Admin) have no branch of their own, so they pick the counter
  // they are standing at — `resolveBranchId` in the checkout action accepts
  // exactly that, provided the choice reaches it.
  const selectable = user.branchId
    ? []
    : await db.branch.findMany({
        where: { isActive: true },
        orderBy: [{ type: "desc" }, { name: "asc" }],
        select: { id: true, name: true, code: true, type: true },
      });

  const requested = params.branch || null;
  const chosen = requested ? selectable.find((branch) => branch.id === requested) : undefined;
  // Single-site pharmacy: there is nothing to choose between, so open the till
  // directly. The picker below only appears once a second location exists.
  const only = selectable.length === 1 ? selectable[0] : undefined;
  const counter = chosen ?? only;
  const branchId = user.branchId ?? counter?.id ?? null;

  if (!branchId) {
    return (
      <>
        <PageHeader
          title="Point of Sale"
          subtitle="Your account works across every branch, so choose the counter you are selling from."
        />

        {requested && !chosen ? (
          <div className="mb-5">
            <Alert tone="danger" title="Unknown branch">
              That branch does not exist or is no longer active. Pick one below.
            </Alert>
          </div>
        ) : null}

        {selectable.length === 0 ? (
          <Card>
            <EmptyState
              title="No active locations"
              description="Counter sales are recorded against a branch. Add one before using the POS."
              action={
                can(user.role, "admin.branches") ? (
                  <Link
                    href="/admin/branches"
                    className="text-sm font-medium text-brand hover:underline"
                  >
                    Manage branches
                  </Link>
                ) : null
              }
            />
          </Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {selectable.map((branch) => (
              <Link
                key={branch.id}
                href={`/pos?branch=${branch.id}`}
                className="rounded-xl border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,21,28,0.04)] transition-colors hover:border-brand/40"
              >
                <span className="block text-sm font-semibold text-ink">{branch.name}</span>
                <span className="numeric mt-0.5 block text-xs text-ink-soft">{branch.code}</span>
                <Badge
                  tone={branch.type === BranchType.WAREHOUSE ? "info" : "brand"}
                  className="mt-2"
                >
                  {branch.type === BranchType.WAREHOUSE ? "Warehouse" : "Retail branch"}
                </Badge>
              </Link>
            ))}
          </div>
        )}
      </>
    );
  }

  // Everything sellable at this counter: products that have unexpired stock here.
  const stockRows = await db.stock.findMany({
    where: { branchId, quantity: { gt: 0 }, batch: { expiryDate: { gt: new Date() } } },
    include: {
      batch: {
        include: {
          product: { include: { category: { select: { name: true } } } },
        },
      },
    },
    orderBy: [{ batch: { expiryDate: "asc" } }],
  });

  const products = new Map<string, PosProduct>();
  for (const row of stockRows) {
    const product = row.batch.product;
    if (!product.isActive) continue;

    const entry = products.get(product.id) ?? {
      id: product.id,
      genericName: product.genericName,
      brandName: product.brandName,
      strength: product.strength,
      sku: product.sku,
      barcode: product.barcode,
      category: product.category.name,
      unitOfMeasure: product.unitOfMeasure,
      price: toNumber(product.retailPrice),
      isControlled: product.isControlled,
      available: 0,
      batches: [],
    };

    entry.available += row.quantity;
    entry.batches.push({
      id: row.batchId,
      batchNumber: row.batch.batchNumber,
      expiryDate: row.batch.expiryDate.toISOString(),
      available: row.quantity,
    });
    products.set(product.id, entry);
  }

  const customers = await db.customer.findMany({
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { id: true, name: true, phone: true },
  });

  return (
    <>
      {/* Someone who spans every branch needs to see which till they are on. */}
      {!user.branchId && counter && selectable.length > 1 ? (
        <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-4 py-2.5">
          <span className="text-sm text-ink-soft">
            Selling at <span className="font-semibold text-ink">{counter.name}</span>
          </span>
          <Link href="/pos" className="text-xs font-medium text-brand hover:underline">
            Change counter
          </Link>
        </div>
      ) : null}

      <PosTerminal
        branchId={branchId}
        branchName={user.branchName ?? counter?.name ?? "Counter"}
        cashierName={user.name}
        products={[...products.values()].sort((a, b) =>
          a.genericName.localeCompare(b.genericName),
        )}
        customers={customers.map((customer) => ({
          id: customer.id,
          label: customer.name ?? customer.phone ?? "Unnamed",
          phone: customer.phone,
        }))}
        canDiscount={can(user.role, "sale.discount")}
        canApproveControlled={can(user.role, "controlled.approve")}
      />
    </>
  );
}
