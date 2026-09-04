import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import { ButtonLink, Card, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { InvoiceStatusBadge, WholesaleStatusBadge } from "@/components/status";
import { formatDate } from "@/lib/format";
import { formatAmount, toNumber, CURRENCY } from "@/lib/money";
import { creditPosition, bucketByAge } from "@/server/credit";
import { EditClientForm } from "../client-forms";

export default async function ClientDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requirePermission("client.view");
  const { id } = await params;

  const client = await db.businessClient.findUnique({
    where: { id },
    include: {
      wholesaleOrders: {
        orderBy: { orderDate: "desc" },
        take: 25,
        include: {
          invoice: true,
          salesRep: { select: { name: true } },
          _count: { select: { items: true } },
        },
      },
    },
  });

  if (!client) notFound();

  const position = await creditPosition(id);
  const openInvoices = client.wholesaleOrders
    .map((order) => order.invoice)
    .filter((invoice): invoice is NonNullable<typeof invoice> => Boolean(invoice));
  const aging = bucketByAge(openInvoices);

  const canManage = can(user.role, "client.manage");

  return (
    <>
      <PageHeader
        title={client.businessName}
        subtitle={`${client.contactPerson ?? "No named contact"} · ${client.phone} · ${
          client.paymentTerms ?? "No terms set"
        }`}
        actions={
          <>
            <ButtonLink href="/clients">Back to clients</ButtonLink>
            {can(user.role, "wholesale.create") ? (
              <ButtonLink href={`/wholesale/new?client=${client.id}`} variant="primary">
                New order
              </ButtonLink>
            ) : null}
          </>
        }
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label={`Credit limit (${CURRENCY})`} value={formatAmount(position.creditLimit)} />
        <Stat
          label="Outstanding invoices"
          value={formatAmount(position.outstandingInvoices)}
          hint="Issued and unpaid"
        />
        <Stat
          label="Orders in flight"
          value={formatAmount(position.uninvoicedOrders)}
          hint="Approved but not yet invoiced"
        />
        <Stat
          label="Available credit"
          value={formatAmount(position.available)}
          tone={position.available <= 0 ? "danger" : position.available < position.creditLimit * 0.2 ? "warn" : "ok"}
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="flex flex-col gap-5 lg:col-span-2">
          <Card title="Recent orders" bodyClassName="p-0">
            {client.wholesaleOrders.length === 0 ? (
              <p className="p-4 text-sm text-ink-soft">No orders yet.</p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Order</Th>
                    <Th>Status</Th>
                    <Th>Invoice</Th>
                    <Th className="text-right">Total ({CURRENCY})</Th>
                  </tr>
                </thead>
                <tbody>
                  {client.wholesaleOrders.map((order) => (
                    <tr key={order.id} className="hover:bg-canvas">
                      <Td>
                        <Link
                          href={`/wholesale/${order.id}`}
                          className="numeric font-medium text-ink hover:text-brand hover:underline"
                        >
                          {order.orderNumber}
                        </Link>
                        <span className="block text-xs text-ink-faint">
                          {formatDate(order.orderDate)} · {order._count.items} line(s) ·{" "}
                          {order.salesRep.name}
                        </span>
                      </Td>
                      <Td>
                        <WholesaleStatusBadge status={order.status} />
                      </Td>
                      <Td>
                        {order.invoice ? (
                          <Link
                            href={`/invoices/${order.invoice.id}`}
                            className="numeric text-xs text-brand hover:underline"
                          >
                            {order.invoice.invoiceNumber}
                          </Link>
                        ) : (
                          <span className="text-xs text-ink-faint">Not invoiced</span>
                        )}
                        {order.invoice ? (
                          <span className="mt-1 block">
                            <InvoiceStatusBadge status={order.invoice.status} />
                          </span>
                        ) : null}
                      </Td>
                      <Td className="numeric text-right font-medium">
                        {formatAmount(order.totalAmount)}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>

          {canManage ? (
            <Card title="Account details">
              <EditClientForm
                canSetCredit={can(user.role, "client.credit")}
                values={{
                  id: client.id,
                  businessName: client.businessName,
                  contactPerson: client.contactPerson ?? "",
                  phone: client.phone,
                  email: client.email ?? "",
                  address: client.address ?? "",
                  paymentTerms: client.paymentTerms ?? "Net 30",
                  creditLimit: toNumber(client.creditLimit),
                  isActive: client.isActive,
                }}
              />
            </Card>
          ) : null}
        </div>

        <Card title="Receivables aging" description="Balance on issued invoices, by days past due.">
          <dl className="space-y-2 text-sm">
            {(
              [
                ["Not yet due", aging.current],
                ["1–30 days", aging.days30],
                ["31–60 days", aging.days60],
                ["61–90 days", aging.days90],
                ["Over 90 days", aging.older],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="text-ink-soft">{label}</dt>
                <dd className="numeric font-medium">{formatAmount(value)}</dd>
              </div>
            ))}
            <div className="flex justify-between gap-3 border-t border-line pt-2 text-base font-semibold">
              <dt>Total owed</dt>
              <dd className="numeric">{formatAmount(aging.total)}</dd>
            </div>
          </dl>
          <p className="mt-3 border-t border-line pt-3 text-xs text-ink-faint">
            Based on the 25 most recent orders shown. The full ledger is on the invoices page.
          </p>
          <div className="mt-3">
            <ButtonLink href={`/invoices?client=${client.id}`} size="sm">
              All invoices
            </ButtonLink>
          </div>
        </Card>
      </div>
    </>
  );
}
