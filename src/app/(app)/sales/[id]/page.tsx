import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import { Alert, Badge, ButtonLink, Card, PageHeader } from "@/components/ui";
import { formatDateTime, formatDate } from "@/lib/format";
import { formatAmount, toNumber, CURRENCY } from "@/lib/money";
import { BUSINESS_NAME } from "@/lib/constants";
import { PrintButton } from "@/components/print-button";
import { VoidSaleForm } from "./void-form";

export default async function SaleReceiptPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("sale.view");
  const { id } = await params;
  const query = await searchParams;

  const sale = await db.sale.findUnique({
    where: { id },
    include: {
      branch: true,
      cashier: { select: { name: true } },
      approvedBy: { select: { name: true } },
      customer: true,
      payments: true,
      items: {
        include: {
          product: true,
          batch: { select: { batchNumber: true, expiryDate: true } },
        },
      },
    },
  });

  if (!sale) notFound();

  const tendered = sale.payments.reduce((total, payment) => total + toNumber(payment.amount), 0);
  const change = Math.max(0, tendered - toNumber(sale.totalAmount));

  return (
    <>
      <div className="no-print">
        <PageHeader
          title={`Receipt ${sale.receiptNumber}`}
          subtitle={
            <span className="flex flex-wrap items-center gap-2">
              <span>{formatDateTime(sale.createdAt)}</span>
              <span className="text-ink-faint">·</span>
              <span>{sale.branch.name}</span>
              {sale.isVoided ? <Badge tone="danger">Voided</Badge> : null}
              {sale.approvedBy ? (
                <Badge tone="brand">Pharmacist: {sale.approvedBy.name}</Badge>
              ) : null}
            </span>
          }
          actions={
            <>
              <ButtonLink href="/sales">Back to sales</ButtonLink>
              <ButtonLink href="/pos" variant="secondary">
                New sale
              </ButtonLink>
              <PrintButton />
            </>
          }
        />

        {query.new === "1" ? (
          <div className="mb-4">
            <Alert tone="ok" title="Sale completed">
              Stock has been deducted from the batches shown below and the movement is in the
              ledger.
            </Alert>
          </div>
        ) : null}

        {sale.isVoided ? (
          <div className="mb-4">
            <Alert tone="danger" title="This sale was voided">
              The items were returned to stock. The record is kept for the audit trail.
            </Alert>
          </div>
        ) : null}
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        {/* ---------------- Printable receipt ---------------- */}
        <div className="print-sheet mx-auto w-full max-w-md rounded-xl border border-line bg-surface p-6 shadow-[0_1px_2px_rgba(16,21,28,0.04)]">
          <div className="text-center">
            <p className="text-base font-semibold text-ink">{BUSINESS_NAME}</p>
            <p className="text-xs text-ink-soft">{sale.branch.name}</p>
            {sale.branch.address ? (
              <p className="text-xs text-ink-soft">{sale.branch.address}</p>
            ) : null}
            {sale.branch.phone ? <p className="text-xs text-ink-soft">{sale.branch.phone}</p> : null}
          </div>

          <div className="mt-4 border-y border-dashed border-line-strong py-2 text-xs text-ink-soft">
            <div className="flex justify-between">
              <span>Receipt</span>
              <span className="numeric font-medium text-ink">{sale.receiptNumber}</span>
            </div>
            <div className="flex justify-between">
              <span>Date</span>
              <span className="numeric">{formatDateTime(sale.createdAt)}</span>
            </div>
            <div className="flex justify-between">
              <span>Served by</span>
              <span>{sale.cashier.name}</span>
            </div>
            {sale.customer ? (
              <div className="flex justify-between">
                <span>Customer</span>
                <span>{sale.customer.name ?? sale.customer.phone}</span>
              </div>
            ) : null}
            {sale.prescriber ? (
              <div className="flex justify-between">
                <span>Prescriber</span>
                <span>{sale.prescriber}</span>
              </div>
            ) : null}
          </div>

          <ul className="mt-3 space-y-2.5 text-sm">
            {sale.items.map((item) => (
              <li key={item.id}>
                <div className="flex justify-between gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-ink">
                      {item.product.genericName}
                    </span>
                    <span className="block truncate text-xs text-ink-soft">
                      {[item.product.brandName, item.product.strength].filter(Boolean).join(" · ")}
                    </span>
                    <span className="numeric block text-xs text-ink-faint">
                      {item.quantity} × {formatAmount(item.unitPrice)} · batch{" "}
                      {item.batch.batchNumber} · exp {formatDate(item.batch.expiryDate)}
                    </span>
                  </span>
                  <span className="numeric font-medium">{formatAmount(item.lineTotal)}</span>
                </div>
              </li>
            ))}
          </ul>

          <dl className="mt-4 space-y-1.5 border-t border-dashed border-line-strong pt-3 text-sm">
            <div className="flex justify-between">
              <dt className="text-ink-soft">Subtotal</dt>
              <dd className="numeric">{formatAmount(sale.subtotal)}</dd>
            </div>
            {toNumber(sale.discountAmount) > 0 ? (
              <div className="flex justify-between">
                <dt className="text-ink-soft">Discount</dt>
                <dd className="numeric">−{formatAmount(sale.discountAmount)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between border-t border-line pt-1.5 text-base font-semibold">
              <dt>Total</dt>
              <dd className="numeric">
                {CURRENCY} {formatAmount(sale.totalAmount)}
              </dd>
            </div>
            {sale.payments.map((payment) => (
              <div key={payment.id} className="flex justify-between text-xs text-ink-soft">
                <dt>
                  {payment.method.replace("_", " ").toLowerCase()}
                  {payment.reference ? ` · ${payment.reference}` : ""}
                </dt>
                <dd className="numeric">{formatAmount(payment.amount)}</dd>
              </div>
            ))}
            {change > 0 ? (
              <div className="flex justify-between text-xs text-ink-soft">
                <dt>Change</dt>
                <dd className="numeric">{formatAmount(change)}</dd>
              </div>
            ) : null}
          </dl>

          {sale.approvedBy ? (
            <p className="mt-4 border-t border-dashed border-line-strong pt-2 text-center text-xs text-ink-soft">
              Controlled items dispensed under pharmacist {sale.approvedBy.name}
            </p>
          ) : null}

          <p className="mt-4 text-center text-xs text-ink-faint">
            Goods dispensed are not returnable unless faulty. Keep this receipt.
          </p>
        </div>

        {/* ---------------- Side panel ---------------- */}
        <div className="no-print flex flex-col gap-5">
          <Card title="Batch traceability" description="Every line links to the batch it drew from.">
            <ul className="space-y-2 text-sm">
              {sale.items.map((item) => (
                <li key={item.id} className="flex justify-between gap-3">
                  <span className="min-w-0 truncate text-ink-soft">
                    {item.product.genericName}
                  </span>
                  <span className="numeric shrink-0 text-xs">
                    #{item.batch.batchNumber} · {item.quantity}
                  </span>
                </li>
              ))}
            </ul>
          </Card>

          {can(user.role, "sale.void") && !sale.isVoided ? (
            <Card
              title="Void sale"
              description="Returns every item to its original batch through the stock ledger."
            >
              <VoidSaleForm saleId={sale.id} receiptNumber={sale.receiptNumber} />
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
