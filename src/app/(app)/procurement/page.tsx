import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import { ButtonLink, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { PurchaseOrderStatusBadge } from "@/components/status";
import { FilterBar, Pagination, SearchField, SelectField } from "@/components/filters";
import { formatDate, titleCase } from "@/lib/format";
import { formatAmount, toNumber, CURRENCY } from "@/lib/money";
import { PurchaseOrderStatus } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

export const metadata = { title: "Purchase Orders" };

const PAGE_SIZE = 25;

export default async function ProcurementPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("procurement.view");
  const params = await searchParams;

  const q = params.q?.trim() ?? "";
  const status = params.status ?? "";
  const supplierId = params.supplier ?? "";
  const page = Math.max(1, Number(params.page ?? 1) || 1);

  const where: Prisma.PurchaseOrderWhereInput = {
    ...(user.branchId ? { branchId: user.branchId } : {}),
    ...(status ? { status: status as PurchaseOrderStatus } : {}),
    ...(supplierId ? { supplierId } : {}),
    ...(q
      ? {
          OR: [
            { orderNumber: { contains: q, mode: "insensitive" as const } },
            { supplier: { name: { contains: q, mode: "insensitive" as const } } },
          ],
        }
      : {}),
  };

  const [orders, total, suppliers] = await Promise.all([
    db.purchaseOrder.findMany({
      where,
      include: {
        supplier: { select: { name: true } },
        branch: { select: { name: true } },
        items: { select: { quantityOrdered: true, quantityReceived: true, unitCost: true } },
      },
      orderBy: { orderDate: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.purchaseOrder.count({ where }),
    db.supplier.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
  ]);

  return (
    <>
      <PageHeader
        title="Purchase Orders"
        subtitle="Order stock from suppliers, then receive it against a Goods Received Note."
        actions={
          can(user.role, "procurement.manage") ? (
            <ButtonLink href="/procurement/new" variant="primary">
              New purchase order
            </ButtonLink>
          ) : null
        }
      />

      <FilterBar action="/procurement" resetHref="/procurement">
        <SearchField defaultValue={q} placeholder="Order number or supplier" />
        <SelectField
          name="status"
          label="Status"
          defaultValue={status}
          options={Object.values(PurchaseOrderStatus).map((value) => ({
            value,
            label: titleCase(value),
          }))}
        />
        <SelectField
          name="supplier"
          label="Supplier"
          defaultValue={supplierId}
          options={suppliers.map((s) => ({ value: s.id, label: s.name }))}
        />
      </FilterBar>

      <Card bodyClassName="p-0">
        {orders.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No purchase orders"
              description="Raise an order to bring stock in from a supplier."
              action={
                can(user.role, "procurement.manage") ? (
                  <ButtonLink href="/procurement/new" variant="primary" size="sm">
                    New purchase order
                  </ButtonLink>
                ) : null
              }
            />
          </div>
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Order</Th>
                  <Th>Supplier</Th>
                  <Th>Destination</Th>
                  <Th>Status</Th>
                  <Th className="text-right">Lines</Th>
                  <Th className="text-right">Received</Th>
                  <Th className="text-right">Value ({CURRENCY})</Th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => {
                  const ordered = order.items.reduce((n, i) => n + i.quantityOrdered, 0);
                  const received = order.items.reduce((n, i) => n + i.quantityReceived, 0);
                  const value = order.items.reduce(
                    (n, i) => n + i.quantityOrdered * toNumber(i.unitCost),
                    0,
                  );
                  return (
                    <tr key={order.id} className="hover:bg-canvas">
                      <Td>
                        <Link
                          href={`/procurement/${order.id}`}
                          className="numeric font-medium text-ink hover:text-brand hover:underline"
                        >
                          {order.orderNumber}
                        </Link>
                        <span className="block text-xs text-ink-faint">
                          {formatDate(order.orderDate)}
                        </span>
                      </Td>
                      <Td className="text-ink-soft">{order.supplier.name}</Td>
                      <Td className="text-ink-soft">{order.branch.name}</Td>
                      <Td>
                        <PurchaseOrderStatusBadge status={order.status} />
                      </Td>
                      <Td className="numeric text-right text-ink-soft">{order.items.length}</Td>
                      <Td className="numeric text-right text-ink-soft">
                        {received} / {ordered}
                      </Td>
                      <Td className="numeric text-right">{formatAmount(value)}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              basePath="/procurement"
              params={params}
            />
          </>
        )}
      </Card>
    </>
  );
}
