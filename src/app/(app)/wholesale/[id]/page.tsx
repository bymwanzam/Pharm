import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import {
  Alert,
  Badge,
  ButtonLink,
  Card,
  DescriptionList,
  PageHeader,
  Table,
  Td,
  Th,
} from "@/components/ui";
import { InlineActionForm } from "@/components/form";
import { InvoiceStatusBadge, WholesaleStatusBadge } from "@/components/status";
import { formatDate } from "@/lib/format";
import { formatAmount, formatMoney, toNumber, CURRENCY } from "@/lib/money";
import { WholesaleOrderStatus } from "@/generated/prisma/enums";
import { creditPosition } from "@/server/credit";
import { dueDateFromTerms } from "@/lib/constants";
import {
  approveWholesaleOrder,
  cancelWholesaleOrder,
  invoiceWholesaleOrder,
  pickWholesaleOrder,
  setWholesaleFulfilment,
} from "../actions";

export default async function WholesaleOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("wholesale.view");
  const { id } = await params;
  const query = await searchParams;

  const order = await db.wholesaleOrder.findUnique({
    where: { id },
    include: {
      client: true,
      branch: true,
      salesRep: { select: { name: true } },
      approvedBy: { select: { name: true } },
      invoice: { include: { payments: true } },
      items: {
        include: {
          product: true,
          batch: { select: { batchNumber: true, expiryDate: true } },
        },
        orderBy: { id: "asc" },
      },
    },
  });

  if (!order) notFound();

  const position = await creditPosition(order.clientId);

  const canApprove = can(user.role, "wholesale.approve");
  const canFulfil = can(user.role, "wholesale.fulfil");
  const canInvoice = can(user.role, "invoice.manage");

  return (
    <>
      <PageHeader
        title={order.orderNumber}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <WholesaleStatusBadge status={order.status} />
            {order.creditOverride ? <Badge tone="danger">Credit override</Badge> : null}
            <Link href={`/clients/${order.clientId}`} className="hover:text-brand hover:underline">
              {order.client.businessName}
            </Link>
            <span className="text-ink-faint">·</span>
            <span>{formatDate(order.orderDate)}</span>
          </span>
        }
        actions={
          <>
            <ButtonLink href="/wholesale">Back to orders</ButtonLink>

            {canApprove && order.status === WholesaleOrderStatus.PENDING_APPROVAL ? (
              <InlineActionForm
                action={approveWholesaleOrder}
                hidden={{ id: order.id }}
                variant="primary"
                size="md"
                confirm={
                  order.creditOverride
                    ? "This order exceeds the client's credit limit. Approve anyway?"
                    : undefined
                }
              >
                Approve order
              </InlineActionForm>
            ) : null}

            {canFulfil && order.status === WholesaleOrderStatus.APPROVED ? (
              <InlineActionForm
                action={pickWholesaleOrder}
                hidden={{ id: order.id }}
                variant="primary"
                size="md"
                pendingLabel="Picking…"
              >
                Pick from stock (FEFO)
              </InlineActionForm>
            ) : null}

            {canInvoice && !order.invoice && order.status !== WholesaleOrderStatus.PENDING_APPROVAL &&
            order.status !== WholesaleOrderStatus.APPROVED &&
            order.status !== WholesaleOrderStatus.CANCELLED ? (
              <InlineActionForm
                action={invoiceWholesaleOrder}
                hidden={{ id: order.id }}
                variant="primary"
                size="md"
              >
                Issue invoice
              </InlineActionForm>
            ) : null}

            {canFulfil && order.status === WholesaleOrderStatus.PICKED ? (
              <InlineActionForm
                action={setWholesaleFulfilment}
                hidden={{ id: order.id, status: WholesaleOrderStatus.DISPATCHED }}
                variant="secondary"
                size="md"
              >
                Mark dispatched
              </InlineActionForm>
            ) : null}

            {canFulfil && order.status === WholesaleOrderStatus.DISPATCHED ? (
              <InlineActionForm
                action={setWholesaleFulfilment}
                hidden={{ id: order.id, status: WholesaleOrderStatus.DELIVERED }}
                variant="secondary"
                size="md"
              >
                Mark delivered
              </InlineActionForm>
            ) : null}

            {canApprove && order.status !== WholesaleOrderStatus.CANCELLED ? (
              <InlineActionForm
                action={cancelWholesaleOrder}
                hidden={{ id: order.id, reason: "Cancelled by back office" }}
                variant="danger"
                size="md"
                confirm="Cancel this order? Any picked stock is returned to the warehouse."
              >
                Cancel
              </InlineActionForm>
            ) : null}
          </>
        }
      />

      {query.error === "status" ? (
        <div className="mb-4">
          <Alert tone="warn">That step is not available from the order&apos;s current status.</Alert>
        </div>
      ) : null}

      {order.status === WholesaleOrderStatus.PENDING_APPROVAL && order.creditOverride ? (
        <div className="mb-4">
          <Alert tone="danger" title="Exceeds credit limit">
            {order.client.businessName} has {formatMoney(position.available)} of headroom against a{" "}
            {formatMoney(position.creditLimit)} limit. Approving this order is a manager override and
            is recorded in the audit trail.
          </Alert>
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="flex flex-col gap-5 lg:col-span-2">
          <Card
            title="Order lines"
            description={
              order.status === WholesaleOrderStatus.PENDING_APPROVAL ||
              order.status === WholesaleOrderStatus.APPROVED
                ? "Batches are assigned by FEFO when the order is picked."
                : "Batch assignment is final — this is the dispatch trail."
            }
            bodyClassName="p-0"
          >
            <Table>
              <thead>
                <tr>
                  <Th>Product</Th>
                  <Th>Batch</Th>
                  <Th className="text-right">Qty</Th>
                  <Th className="text-right">Unit price ({CURRENCY})</Th>
                  <Th className="text-right">Line total</Th>
                </tr>
              </thead>
              <tbody>
                {order.items.map((item) => (
                  <tr key={item.id}>
                    <Td>
                      <Link
                        href={`/products/${item.productId}`}
                        className="font-medium text-ink hover:text-brand hover:underline"
                      >
                        {item.product.genericName}
                      </Link>
                      <span className="block text-xs text-ink-soft">
                        {[item.product.brandName, item.product.strength]
                          .filter(Boolean)
                          .join(" · ") || item.product.sku}
                      </span>
                    </Td>
                    <Td className="numeric text-xs">
                      {item.batch ? (
                        <>
                          #{item.batch.batchNumber}
                          <span className="block text-ink-faint">
                            exp {formatDate(item.batch.expiryDate)}
                          </span>
                        </>
                      ) : (
                        <span className="text-ink-faint">Not yet picked</span>
                      )}
                    </Td>
                    <Td className="numeric text-right">{item.quantity}</Td>
                    <Td className="numeric text-right">{formatAmount(item.unitPrice)}</Td>
                    <Td className="numeric text-right font-medium">
                      {formatAmount(item.lineTotal)}
                    </Td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <Td colSpan={4} className="text-right text-sm text-ink-soft">
                    Subtotal
                  </Td>
                  <Td className="numeric text-right">{formatAmount(order.subtotal)}</Td>
                </tr>
                {toNumber(order.discountAmount) > 0 ? (
                  <tr>
                    <Td colSpan={4} className="text-right text-sm text-ink-soft">
                      Discount
                    </Td>
                    <Td className="numeric text-right">−{formatAmount(order.discountAmount)}</Td>
                  </tr>
                ) : null}
                <tr>
                  <Td colSpan={4} className="text-right text-sm font-semibold">
                    Order total
                  </Td>
                  <Td className="numeric text-right text-base font-semibold">
                    {formatAmount(order.totalAmount)}
                  </Td>
                </tr>
              </tfoot>
            </Table>
          </Card>

          {order.invoice ? (
            <Card
              title="Invoice"
              actions={
                <ButtonLink href={`/invoices/${order.invoice.id}`} size="sm">
                  Open invoice
                </ButtonLink>
              }
            >
              <DescriptionList
                items={[
                  ["Invoice number", order.invoice.invoiceNumber],
                  ["Status", <InvoiceStatusBadge key="s" status={order.invoice.status} />],
                  ["Issued", formatDate(order.invoice.issueDate)],
                  ["Due", formatDate(order.invoice.dueDate)],
                  ["Total", formatMoney(order.invoice.totalAmount)],
                  ["Paid", formatMoney(order.invoice.amountPaid)],
                  [
                    "Balance",
                    formatMoney(
                      toNumber(order.invoice.totalAmount) - toNumber(order.invoice.amountPaid),
                    ),
                  ],
                  ["Payments recorded", String(order.invoice.payments.length)],
                ]}
              />
            </Card>
          ) : null}
        </div>

        <div className="flex flex-col gap-5">
          <Card title="Order details">
            <DescriptionList
              items={[
                ["Client", order.client.businessName],
                ["Contact", order.client.contactPerson ?? "—"],
                ["Phone", order.client.phone],
                ["Payment terms", order.client.paymentTerms ?? "—"],
                ["Fulfil from", order.branch.name],
                ["Sales rep", order.salesRep.name],
                ["Approved by", order.approvedBy?.name ?? "Not yet approved"],
                ["Dispatched", formatDate(order.dispatchedDate)],
                ["Delivered", formatDate(order.deliveredDate)],
                [
                  "Invoice would be due",
                  order.invoice
                    ? formatDate(order.invoice.dueDate)
                    : formatDate(dueDateFromTerms(order.client.paymentTerms)),
                ],
              ]}
            />
            {order.notes ? (
              <p className="mt-4 border-t border-line pt-3 text-sm text-ink-soft">{order.notes}</p>
            ) : null}
          </Card>

          <Card title="Client credit position">
            <DescriptionList
              items={[
                ["Credit limit", formatMoney(position.creditLimit)],
                ["Open invoices", formatMoney(position.outstandingInvoices)],
                ["Orders in flight", formatMoney(position.uninvoicedOrders)],
                ["Available", formatMoney(position.available)],
              ]}
            />
          </Card>
        </div>
      </div>
    </>
  );
}
