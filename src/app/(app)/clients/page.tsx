import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { FilterBar, SearchField } from "@/components/filters";
import { formatAmount, round2, toNumber, CURRENCY } from "@/lib/money";
import { InvoiceStatus, WholesaleOrderStatus } from "@/generated/prisma/enums";
import { NewClientPanel } from "./client-forms";
import type { Prisma } from "@/generated/prisma/client";

export const metadata = { title: "Business Clients" };

export default async function ClientsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("client.view");
  const params = await searchParams;
  const q = params.q?.trim() ?? "";

  const where: Prisma.BusinessClientWhereInput = q
    ? {
        OR: [
          { businessName: { contains: q, mode: "insensitive" } },
          { contactPerson: { contains: q, mode: "insensitive" } },
          { phone: { contains: q, mode: "insensitive" } },
        ],
      }
    : {};

  // One pass over open invoices and in-flight orders, so the list can show live
  // credit exposure without an N+1 query per client.
  const [clients, openInvoices, inFlightOrders] = await Promise.all([
    db.businessClient.findMany({
      where,
      orderBy: [{ isActive: "desc" }, { businessName: "asc" }],
      include: { _count: { select: { wholesaleOrders: true } } },
    }),
    db.invoice.findMany({
      where: {
        status: {
          in: [InvoiceStatus.UNPAID, InvoiceStatus.PARTIALLY_PAID, InvoiceStatus.OVERDUE],
        },
      },
      select: { totalAmount: true, amountPaid: true, order: { select: { clientId: true } } },
    }),
    db.wholesaleOrder.findMany({
      where: {
        invoice: { is: null },
        status: {
          in: [
            WholesaleOrderStatus.PENDING_APPROVAL,
            WholesaleOrderStatus.APPROVED,
            WholesaleOrderStatus.PICKED,
            WholesaleOrderStatus.DISPATCHED,
          ],
        },
      },
      select: { clientId: true, totalAmount: true },
    }),
  ]);

  const exposure = new Map<string, number>();
  for (const invoice of openInvoices) {
    const balance = toNumber(invoice.totalAmount) - toNumber(invoice.amountPaid);
    exposure.set(invoice.order.clientId, (exposure.get(invoice.order.clientId) ?? 0) + balance);
  }
  for (const order of inFlightOrders) {
    exposure.set(order.clientId, (exposure.get(order.clientId) ?? 0) + toNumber(order.totalAmount));
  }

  const canManage = can(user.role, "client.manage");

  return (
    <>
      <PageHeader
        title="Business Clients"
        subtitle="Wholesale accounts: other pharmacies, clinics and institutions buying on terms."
      />

      {canManage ? <NewClientPanel canSetCredit={can(user.role, "client.credit")} /> : null}

      <FilterBar action="/clients" resetHref="/clients">
        <SearchField defaultValue={q} placeholder="Business name, contact or phone" />
      </FilterBar>

      <Card bodyClassName="p-0">
        {clients.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No business clients yet"
              description="Add the pharmacies and clinics you supply to start taking wholesale orders."
            />
          </div>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Client</Th>
                <Th>Contact</Th>
                <Th>Terms</Th>
                <Th className="text-right">Orders</Th>
                <Th className="text-right">Exposure ({CURRENCY})</Th>
                <Th className="text-right">Credit limit</Th>
                <Th className="text-right">Available</Th>
              </tr>
            </thead>
            <tbody>
              {clients.map((client) => {
                const used = round2(exposure.get(client.id) ?? 0);
                const limit = toNumber(client.creditLimit);
                const available = round2(limit - used);
                return (
                  <tr key={client.id} className="hover:bg-canvas">
                    <Td>
                      <Link
                        href={`/clients/${client.id}`}
                        className="font-medium text-ink hover:text-brand hover:underline"
                      >
                        {client.businessName}
                      </Link>
                      {!client.isActive ? (
                        <Badge tone="neutral" className="ml-2">
                          Inactive
                        </Badge>
                      ) : null}
                    </Td>
                    <Td className="text-ink-soft">
                      {client.contactPerson ?? "—"}
                      <span className="block text-xs text-ink-faint">{client.phone}</span>
                    </Td>
                    <Td className="text-ink-soft">{client.paymentTerms ?? "—"}</Td>
                    <Td className="numeric text-right text-ink-soft">
                      {client._count.wholesaleOrders}
                    </Td>
                    <Td className="numeric text-right">{formatAmount(used)}</Td>
                    <Td className="numeric text-right text-ink-soft">{formatAmount(limit)}</Td>
                    <Td className="numeric text-right">
                      {limit === 0 ? (
                        <span className="text-ink-faint">Prepaid only</span>
                      ) : (
                        <span
                          className={
                            available <= 0
                              ? "font-semibold text-danger"
                              : available < limit * 0.2
                                ? "font-semibold text-warn"
                                : "font-medium"
                          }
                        >
                          {formatAmount(available)}
                        </span>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
