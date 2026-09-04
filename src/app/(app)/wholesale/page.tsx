import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import { Badge, ButtonLink, Card, EmptyState, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { InvoiceStatusBadge, WholesaleStatusBadge } from "@/components/status";
import { FilterBar, Pagination, SearchField, SelectField } from "@/components/filters";
import { formatDate, titleCase } from "@/lib/format";
import { formatAmount, toNumber, CURRENCY } from "@/lib/money";
import { WholesaleOrderStatus } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

export const metadata = { title: "Wholesale Orders" };

const PAGE_SIZE = 25;

export default async function WholesalePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("wholesale.view");
  const params = await searchParams;

  const q = params.q?.trim() ?? "";
  const status = params.status ?? "";
  const clientId = params.client ?? "";
  const page = Math.max(1, Number(params.page ?? 1) || 1);

  const where: Prisma.WholesaleOrderWhereInput = {
    ...(status ? { status: status as WholesaleOrderStatus } : {}),
    ...(clientId ? { clientId } : {}),
    ...(q
      ? {
          OR: [
            { orderNumber: { contains: q, mode: "insensitive" as const } },
            { client: { businessName: { contains: q, mode: "insensitive" as const } } },
          ],
        }
      : {}),
  };

  const [orders, total, clients, pendingCount, overLimitCount] = await Promise.all([
    db.wholesaleOrder.findMany({
      where,
      include: {
        client: { select: { id: true, businessName: true } },
        salesRep: { select: { name: true } },
        branch: { select: { name: true } },
        invoice: { select: { id: true, invoiceNumber: true, status: true } },
        _count: { select: { items: true } },
      },
      orderBy: { orderDate: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.wholesaleOrder.count({ where }),
    db.businessClient.findMany({ where: { isActive: true }, orderBy: { businessName: "asc" } }),
    db.wholesaleOrder.count({ where: { status: WholesaleOrderStatus.PENDING_APPROVAL } }),
    db.wholesaleOrder.count({
      where: { status: WholesaleOrderStatus.PENDING_APPROVAL, creditOverride: true },
    }),
  ]);

  return (
    <>
      <PageHeader
        title="Wholesale Orders"
        subtitle="Bulk orders for business clients, picked from warehouse stock and invoiced on terms."
        actions={
          can(user.role, "wholesale.create") ? (
            <ButtonLink href="/wholesale/new" variant="primary">
              New order
            </ButtonLink>
          ) : null
        }
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <Stat
          label="Awaiting approval"
          value={pendingCount}
          tone={pendingCount > 0 ? "warn" : "neutral"}
          href="/wholesale?status=PENDING_APPROVAL"
        />
        <Stat
          label="Blocked on credit limit"
          value={overLimitCount}
          tone={overLimitCount > 0 ? "danger" : "neutral"}
          hint="Need a manager override"
        />
        <Stat label="Orders in view" value={total} />
      </div>

      <FilterBar action="/wholesale" resetHref="/wholesale">
        <SearchField defaultValue={q} placeholder="Order number or client" />
        <SelectField
          name="status"
          label="Status"
          defaultValue={status}
          options={Object.values(WholesaleOrderStatus).map((value) => ({
            value,
            label: titleCase(value),
          }))}
        />
        <SelectField
          name="client"
          label="Client"
          defaultValue={clientId}
          options={clients.map((client) => ({ value: client.id, label: client.businessName }))}
        />
      </FilterBar>

      <Card bodyClassName="p-0">
        {orders.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No wholesale orders"
              description="Take an order for a business client to start the distribution workflow."
              action={
                can(user.role, "wholesale.create") ? (
                  <ButtonLink href="/wholesale/new" variant="primary" size="sm">
                    New order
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
                  <Th>Client</Th>
                  <Th>Status</Th>
                  <Th>Invoice</Th>
                  <Th className="text-right">Lines</Th>
                  <Th className="text-right">Total ({CURRENCY})</Th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => (
                  <tr key={order.id} className="hover:bg-canvas">
                    <Td>
                      <Link
                        href={`/wholesale/${order.id}`}
                        className="numeric font-medium text-ink hover:text-brand hover:underline"
                      >
                        {order.orderNumber}
                      </Link>
                      <span className="block text-xs text-ink-faint">
                        {formatDate(order.orderDate)} · {order.salesRep.name} · {order.branch.name}
                      </span>
                    </Td>
                    <Td>
                      <Link
                        href={`/clients/${order.client.id}`}
                        className="text-ink-soft hover:text-brand hover:underline"
                      >
                        {order.client.businessName}
                      </Link>
                    </Td>
                    <Td>
                      <WholesaleStatusBadge status={order.status} />
                      {order.creditOverride ? (
                        <Badge tone="danger" className="ml-1">
                          Over limit
                        </Badge>
                      ) : null}
                    </Td>
                    <Td>
                      {order.invoice ? (
                        <>
                          <Link
                            href={`/invoices/${order.invoice.id}`}
                            className="numeric text-xs text-brand hover:underline"
                          >
                            {order.invoice.invoiceNumber}
                          </Link>
                          <span className="mt-1 block">
                            <InvoiceStatusBadge status={order.invoice.status} />
                          </span>
                        </>
                      ) : (
                        <span className="text-xs text-ink-faint">—</span>
                      )}
                    </Td>
                    <Td className="numeric text-right text-ink-soft">{order._count.items}</Td>
                    <Td className="numeric text-right font-medium">
                      {formatAmount(toNumber(order.totalAmount))}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              basePath="/wholesale"
              params={params}
            />
          </>
        )}
      </Card>
    </>
  );
}
