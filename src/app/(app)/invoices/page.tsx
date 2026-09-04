import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { Card, EmptyState, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { InvoiceStatusBadge } from "@/components/status";
import { FilterBar, Pagination, SearchField, SelectField } from "@/components/filters";
import { formatDate, daysUntil, titleCase } from "@/lib/format";
import { formatAmount, round2, toNumber, CURRENCY } from "@/lib/money";
import { InvoiceStatus } from "@/generated/prisma/enums";
import { bucketByAge } from "@/server/credit";
import { refreshOverdueInvoices } from "./actions";
import type { Prisma } from "@/generated/prisma/client";

export const metadata = { title: "Invoices & Receivables" };

const PAGE_SIZE = 25;

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requirePermission("invoice.view");
  const params = await searchParams;

  // Keep the aging report honest without needing a scheduled job.
  await refreshOverdueInvoices();

  const q = params.q?.trim() ?? "";
  const status = params.status ?? "";
  const clientId = params.client ?? "";
  const page = Math.max(1, Number(params.page ?? 1) || 1);

  const where: Prisma.InvoiceWhereInput = {
    ...(status ? { status: status as InvoiceStatus } : {}),
    ...(clientId ? { order: { clientId } } : {}),
    ...(q
      ? {
          OR: [
            { invoiceNumber: { contains: q, mode: "insensitive" as const } },
            { order: { orderNumber: { contains: q, mode: "insensitive" as const } } },
            {
              order: {
                client: { businessName: { contains: q, mode: "insensitive" as const } },
              },
            },
          ],
        }
      : {}),
  };

  const [invoices, total, clients, openInvoices] = await Promise.all([
    db.invoice.findMany({
      where,
      include: {
        order: {
          select: {
            id: true,
            orderNumber: true,
            client: { select: { id: true, businessName: true } },
          },
        },
      },
      orderBy: [{ issueDate: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.invoice.count({ where }),
    db.businessClient.findMany({ orderBy: { businessName: "asc" } }),
    db.invoice.findMany({
      where: {
        status: {
          in: [InvoiceStatus.UNPAID, InvoiceStatus.PARTIALLY_PAID, InvoiceStatus.OVERDUE],
        },
      },
      select: { dueDate: true, totalAmount: true, amountPaid: true },
    }),
  ]);

  const aging = bucketByAge(openInvoices);

  return (
    <>
      <PageHeader
        title="Invoices & Receivables"
        subtitle="Wholesale invoices issued on payment terms, with accounts-receivable aging."
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label={`Total owed (${CURRENCY})`} value={formatAmount(aging.total)} />
        <Stat label="Not yet due" value={formatAmount(aging.current)} tone="neutral" />
        <Stat label="1–30 days" value={formatAmount(aging.days30)} tone="info" />
        <Stat label="31–60 days" value={formatAmount(aging.days60)} tone="warn" />
        <Stat label="61–90 days" value={formatAmount(aging.days90)} tone="warn" />
        <Stat label="Over 90 days" value={formatAmount(aging.older)} tone="danger" />
      </div>

      <FilterBar action="/invoices" resetHref="/invoices">
        <SearchField defaultValue={q} placeholder="Invoice number, order number or client" />
        <SelectField
          name="status"
          label="Status"
          defaultValue={status}
          options={Object.values(InvoiceStatus).map((value) => ({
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
        {invoices.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No invoices match these filters"
              description="Invoices are issued from a picked wholesale order."
            />
          </div>
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Invoice</Th>
                  <Th>Client</Th>
                  <Th>Status</Th>
                  <Th>Due</Th>
                  <Th className="text-right">Total ({CURRENCY})</Th>
                  <Th className="text-right">Paid</Th>
                  <Th className="text-right">Balance</Th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((invoice) => {
                  const balance = round2(
                    toNumber(invoice.totalAmount) - toNumber(invoice.amountPaid),
                  );
                  const overdueDays = -daysUntil(invoice.dueDate);
                  return (
                    <tr key={invoice.id} className="hover:bg-canvas">
                      <Td>
                        <Link
                          href={`/invoices/${invoice.id}`}
                          className="numeric font-medium text-ink hover:text-brand hover:underline"
                        >
                          {invoice.invoiceNumber}
                        </Link>
                        <Link
                          href={`/wholesale/${invoice.order.id}`}
                          className="numeric block text-xs text-ink-faint hover:text-brand hover:underline"
                        >
                          {invoice.order.orderNumber}
                        </Link>
                      </Td>
                      <Td>
                        <Link
                          href={`/clients/${invoice.order.client.id}`}
                          className="text-ink-soft hover:text-brand hover:underline"
                        >
                          {invoice.order.client.businessName}
                        </Link>
                      </Td>
                      <Td>
                        <InvoiceStatusBadge status={invoice.status} />
                      </Td>
                      <Td className="text-xs">
                        {formatDate(invoice.dueDate)}
                        {balance > 0 && overdueDays > 0 ? (
                          <span className="numeric block text-danger">{overdueDays}d overdue</span>
                        ) : null}
                      </Td>
                      <Td className="numeric text-right">{formatAmount(invoice.totalAmount)}</Td>
                      <Td className="numeric text-right text-ink-soft">
                        {formatAmount(invoice.amountPaid)}
                      </Td>
                      <Td
                        className={`numeric text-right font-medium ${
                          balance > 0 ? "text-ink" : "text-ok"
                        }`}
                      >
                        {formatAmount(balance)}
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
              basePath="/invoices"
              params={params}
            />
          </>
        )}
      </Card>
    </>
  );
}
