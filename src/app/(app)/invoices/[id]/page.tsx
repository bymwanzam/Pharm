import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import { Alert, ButtonLink, Card, PageHeader, Table, Td, Th } from "@/components/ui";
import { InvoiceStatusBadge } from "@/components/status";
import { PrintButton } from "@/components/print-button";
import { InlineActionForm } from "@/components/form";
import { formatDate, formatDateTime, daysUntil } from "@/lib/format";
import { formatAmount, round2, toNumber, CURRENCY } from "@/lib/money";
import { BUSINESS_NAME } from "@/lib/constants";
import { InvoiceStatus } from "@/generated/prisma/enums";
import { PaymentForm } from "./payment-form";
import { cancelInvoice } from "../actions";

export default async function InvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requirePermission("invoice.view");
  const { id } = await params;

  const invoice = await db.invoice.findUnique({
    where: { id },
    include: {
      payments: {
        orderBy: { paidAt: "desc" },
        include: { receivedBy: { select: { name: true } } },
      },
      order: {
        include: {
          client: true,
          branch: true,
          salesRep: { select: { name: true } },
          items: {
            include: {
              product: true,
              batch: { select: { batchNumber: true, expiryDate: true } },
            },
          },
        },
      },
    },
  });

  if (!invoice) notFound();

  const balance = round2(toNumber(invoice.totalAmount) - toNumber(invoice.amountPaid));
  const overdueDays = -daysUntil(invoice.dueDate);
  const canRecord = can(user.role, "payment.record") && balance > 0 &&
    invoice.status !== InvoiceStatus.CANCELLED;

  return (
    <>
      <div className="no-print">
        <PageHeader
          title={invoice.invoiceNumber}
          subtitle={
            <span className="flex flex-wrap items-center gap-2">
              <InvoiceStatusBadge status={invoice.status} />
              <Link
                href={`/clients/${invoice.order.clientId}`}
                className="hover:text-brand hover:underline"
              >
                {invoice.order.client.businessName}
              </Link>
              <span className="text-ink-faint">·</span>
              <span>Due {formatDate(invoice.dueDate)}</span>
            </span>
          }
          actions={
            <>
              <ButtonLink href="/invoices">Back to invoices</ButtonLink>
              <ButtonLink href={`/wholesale/${invoice.orderId}`}>View order</ButtonLink>
              <PrintButton label="Print invoice" />
              {can(user.role, "invoice.manage") &&
              invoice.status !== InvoiceStatus.CANCELLED &&
              toNumber(invoice.amountPaid) === 0 ? (
                <InlineActionForm
                  action={cancelInvoice}
                  hidden={{ id: invoice.id, reason: "Cancelled by finance" }}
                  variant="danger"
                  size="md"
                  confirm="Cancel this invoice? It stays on record as cancelled."
                >
                  Cancel invoice
                </InlineActionForm>
              ) : null}
            </>
          }
        />

        {balance > 0 && overdueDays > 0 ? (
          <div className="mb-4">
            <Alert tone="danger" title={`${overdueDays} days overdue`}>
              {formatAmount(balance)} {CURRENCY} is outstanding on this invoice.
            </Alert>
          </div>
        ) : null}
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        {/* ---------------- Printable invoice ---------------- */}
        <div className="print-sheet rounded-xl border border-line bg-surface p-8 shadow-[0_1px_2px_rgba(16,21,28,0.04)]">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-5">
            <div>
              <p className="text-lg font-semibold text-ink">{BUSINESS_NAME}</p>
              <p className="text-sm text-ink-soft">{invoice.order.branch.name}</p>
              {invoice.order.branch.address ? (
                <p className="text-sm text-ink-soft">{invoice.order.branch.address}</p>
              ) : null}
              {invoice.order.branch.phone ? (
                <p className="text-sm text-ink-soft">{invoice.order.branch.phone}</p>
              ) : null}
            </div>
            <div className="text-right">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
                Tax Invoice
              </p>
              <p className="numeric text-lg font-semibold text-ink">{invoice.invoiceNumber}</p>
              <p className="numeric text-sm text-ink-soft">
                Issued {formatDate(invoice.issueDate)}
              </p>
              <p className="numeric text-sm text-ink-soft">Due {formatDate(invoice.dueDate)}</p>
            </div>
          </div>

          <div className="grid gap-6 py-5 sm:grid-cols-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">Bill to</p>
              <p className="mt-1 font-medium text-ink">{invoice.order.client.businessName}</p>
              {invoice.order.client.contactPerson ? (
                <p className="text-sm text-ink-soft">{invoice.order.client.contactPerson}</p>
              ) : null}
              {invoice.order.client.address ? (
                <p className="text-sm text-ink-soft">{invoice.order.client.address}</p>
              ) : null}
              <p className="text-sm text-ink-soft">{invoice.order.client.phone}</p>
            </div>
            <div className="sm:text-right">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
                Order reference
              </p>
              <p className="numeric mt-1 text-ink">{invoice.order.orderNumber}</p>
              <p className="text-sm text-ink-soft">
                Terms: {invoice.order.client.paymentTerms ?? "Due on receipt"}
              </p>
              <p className="text-sm text-ink-soft">Sales rep: {invoice.order.salesRep.name}</p>
            </div>
          </div>

          <Table>
            <thead>
              <tr>
                <Th>Description</Th>
                <Th>Batch</Th>
                <Th className="text-right">Qty</Th>
                <Th className="text-right">Unit ({CURRENCY})</Th>
                <Th className="text-right">Amount</Th>
              </tr>
            </thead>
            <tbody>
              {invoice.order.items.map((item) => (
                <tr key={item.id}>
                  <Td>
                    <span className="font-medium">{item.product.genericName}</span>
                    <span className="block text-xs text-ink-soft">
                      {[item.product.brandName, item.product.strength].filter(Boolean).join(" · ") ||
                        item.product.sku}
                    </span>
                  </Td>
                  <Td className="numeric text-xs text-ink-soft">
                    {item.batch ? `#${item.batch.batchNumber}` : "—"}
                    {item.batch ? (
                      <span className="block">exp {formatDate(item.batch.expiryDate)}</span>
                    ) : null}
                  </Td>
                  <Td className="numeric text-right">{item.quantity}</Td>
                  <Td className="numeric text-right">{formatAmount(item.unitPrice)}</Td>
                  <Td className="numeric text-right font-medium">{formatAmount(item.lineTotal)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>

          <dl className="mt-5 ml-auto max-w-xs space-y-1.5 text-sm">
            <div className="flex justify-between">
              <dt className="text-ink-soft">Subtotal</dt>
              <dd className="numeric">{formatAmount(invoice.order.subtotal)}</dd>
            </div>
            {toNumber(invoice.order.discountAmount) > 0 ? (
              <div className="flex justify-between">
                <dt className="text-ink-soft">Discount</dt>
                <dd className="numeric">−{formatAmount(invoice.order.discountAmount)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between border-t border-line pt-1.5 text-base font-semibold">
              <dt>Total due</dt>
              <dd className="numeric">
                {CURRENCY} {formatAmount(invoice.totalAmount)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-soft">Paid to date</dt>
              <dd className="numeric">{formatAmount(invoice.amountPaid)}</dd>
            </div>
            <div className="flex justify-between font-semibold">
              <dt>Balance</dt>
              <dd className="numeric">{formatAmount(balance)}</dd>
            </div>
          </dl>

          <p className="mt-6 border-t border-line pt-4 text-xs text-ink-faint">
            Payment is due by {formatDate(invoice.dueDate)}. Please quote{" "}
            {invoice.invoiceNumber} with your remittance.
          </p>
        </div>

        {/* ---------------- Side panel ---------------- */}
        <div className="no-print flex flex-col gap-5">
          {canRecord ? (
            <Card title="Record a payment" description="Partial payments are allowed.">
              <PaymentForm invoiceId={invoice.id} balance={balance} />
            </Card>
          ) : null}

          <Card title="Payment history" bodyClassName={invoice.payments.length ? "p-0" : undefined}>
            {invoice.payments.length === 0 ? (
              <p className="text-sm text-ink-soft">No payments recorded yet.</p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>When</Th>
                    <Th>Method</Th>
                    <Th className="text-right">Amount</Th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.payments.map((payment) => (
                    <tr key={payment.id}>
                      <Td className="text-xs text-ink-soft">
                        {formatDateTime(payment.paidAt)}
                        <span className="block text-ink-faint">
                          {payment.receivedBy?.name ?? "—"}
                        </span>
                      </Td>
                      <Td className="text-xs">
                        {payment.method.replace("_", " ").toLowerCase()}
                        {payment.reference ? (
                          <span className="numeric block text-ink-faint">{payment.reference}</span>
                        ) : null}
                      </Td>
                      <Td className="numeric text-right font-medium">
                        {formatAmount(payment.amount)}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
