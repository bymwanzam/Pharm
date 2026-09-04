import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import {
  Alert,
  ButtonLink,
  Card,
  DescriptionList,
  PageHeader,
  Table,
  Td,
  Th,
} from "@/components/ui";
import { InlineActionForm } from "@/components/form";
import { PurchaseOrderStatusBadge } from "@/components/status";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatAmount, formatMoney, toNumber, CURRENCY } from "@/lib/money";
import { PurchaseOrderStatus } from "@/generated/prisma/enums";
import { setPurchaseOrderStatus } from "../actions";
import { ReceiveGoodsForm } from "./receive-form";

export default async function PurchaseOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("procurement.view");
  const { id } = await params;
  const query = await searchParams;

  const order = await db.purchaseOrder.findUnique({
    where: { id },
    include: {
      supplier: true,
      branch: true,
      createdBy: { select: { name: true } },
      items: { include: { product: true }, orderBy: { id: "asc" } },
      goodsReceivedNotes: {
        orderBy: { receivedDate: "desc" },
        include: {
          receivedBy: { select: { name: true } },
          batches: { include: { product: { select: { genericName: true } } } },
        },
      },
    },
  });

  if (!order) notFound();

  const orderValue = order.items.reduce(
    (total, item) => total + item.quantityOrdered * toNumber(item.unitCost),
    0,
  );
  const outstanding = order.items.reduce(
    (total, item) => total + Math.max(0, item.quantityOrdered - item.quantityReceived),
    0,
  );

  const canManage = can(user.role, "procurement.manage");
  const canReceive =
    can(user.role, "procurement.receive") &&
    outstanding > 0 &&
    (order.status === PurchaseOrderStatus.ORDERED ||
      order.status === PurchaseOrderStatus.PARTIALLY_RECEIVED);

  return (
    <>
      <PageHeader
        title={order.orderNumber}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <PurchaseOrderStatusBadge status={order.status} />
            <span>{order.supplier.name}</span>
            <span className="text-ink-faint">·</span>
            <span>{formatDate(order.orderDate)}</span>
          </span>
        }
        actions={
          <>
            <ButtonLink href="/procurement">Back to orders</ButtonLink>
            {canManage && order.status === PurchaseOrderStatus.DRAFT ? (
              <InlineActionForm
                action={setPurchaseOrderStatus}
                hidden={{ id: order.id, status: PurchaseOrderStatus.ORDERED }}
                variant="primary"
                size="md"
              >
                Send to supplier
              </InlineActionForm>
            ) : null}
            {canManage &&
            order.status !== PurchaseOrderStatus.RECEIVED &&
            order.status !== PurchaseOrderStatus.CANCELLED ? (
              <InlineActionForm
                action={setPurchaseOrderStatus}
                hidden={{ id: order.id, status: PurchaseOrderStatus.CANCELLED }}
                variant="danger"
                size="md"
                confirm="Cancel this purchase order? Stock already received stays in inventory."
              >
                Cancel order
              </InlineActionForm>
            ) : null}
          </>
        }
      />

      {query.error === "transition" ? (
        <div className="mb-4">
          <Alert tone="warn">That status change is not allowed from the current status.</Alert>
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="flex flex-col gap-5 lg:col-span-2">
          <Card title="Order lines" bodyClassName="p-0">
            <Table>
              <thead>
                <tr>
                  <Th>Product</Th>
                  <Th className="text-right">Ordered</Th>
                  <Th className="text-right">Received</Th>
                  <Th className="text-right">Unit cost ({CURRENCY})</Th>
                  <Th className="text-right">Line total</Th>
                </tr>
              </thead>
              <tbody>
                {order.items.map((item) => (
                  <tr key={item.id}>
                    <Td>
                      <span className="font-medium">{item.product.genericName}</span>
                      <span className="block text-xs text-ink-soft">
                        {[item.product.brandName, item.product.strength]
                          .filter(Boolean)
                          .join(" · ") || item.product.sku}
                      </span>
                    </Td>
                    <Td className="numeric text-right">{item.quantityOrdered}</Td>
                    <Td className="numeric text-right">
                      <span
                        className={
                          item.quantityReceived >= item.quantityOrdered
                            ? "text-ok"
                            : item.quantityReceived > 0
                              ? "text-warn"
                              : "text-ink-soft"
                        }
                      >
                        {item.quantityReceived}
                      </span>
                    </Td>
                    <Td className="numeric text-right">{formatAmount(item.unitCost)}</Td>
                    <Td className="numeric text-right font-medium">
                      {formatAmount(item.quantityOrdered * toNumber(item.unitCost))}
                    </Td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <Td colSpan={4} className="text-right text-sm font-medium text-ink-soft">
                    Order value
                  </Td>
                  <Td className="numeric text-right text-base font-semibold">
                    {formatAmount(orderValue)}
                  </Td>
                </tr>
              </tfoot>
            </Table>
          </Card>

          {canReceive ? (
            <Card
              title="Receive goods"
              description="Creates a Goods Received Note, records the batches with their expiry dates, and brings the stock in through the ledger."
            >
              <ReceiveGoodsForm
                purchaseOrderId={order.id}
                branchName={order.branch.name}
                lines={order.items
                  .filter((item) => item.quantityReceived < item.quantityOrdered)
                  .map((item) => ({
                    itemId: item.id,
                    productName: item.product.genericName,
                    productMeta:
                      [item.product.brandName, item.product.strength]
                        .filter(Boolean)
                        .join(" · ") || item.product.sku,
                    outstanding: item.quantityOrdered - item.quantityReceived,
                    unitCost: toNumber(item.unitCost),
                  }))}
              />
            </Card>
          ) : null}

          {order.goodsReceivedNotes.length > 0 ? (
            <Card title="Goods received notes" bodyClassName="p-0">
              <Table>
                <thead>
                  <tr>
                    <Th>GRN</Th>
                    <Th>Received</Th>
                    <Th>By</Th>
                    <Th>Batches created</Th>
                  </tr>
                </thead>
                <tbody>
                  {order.goodsReceivedNotes.map((grn) => (
                    <tr key={grn.id}>
                      <Td className="numeric font-medium">{grn.grnNumber}</Td>
                      <Td className="text-ink-soft">{formatDateTime(grn.receivedDate)}</Td>
                      <Td className="text-ink-soft">{grn.receivedBy.name}</Td>
                      <Td className="text-xs text-ink-soft">
                        {grn.batches.length === 0
                          ? "Existing batches topped up"
                          : grn.batches
                              .map(
                                (batch) =>
                                  `${batch.product.genericName} #${batch.batchNumber} (exp ${formatDate(
                                    batch.expiryDate,
                                  )})`,
                              )
                              .join("; ")}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          ) : null}
        </div>

        <Card title="Order details">
          <DescriptionList
            items={[
              ["Supplier", order.supplier.name],
              ["Payment terms", order.supplier.paymentTerms ?? "—"],
              ["Contact", order.supplier.contactPerson ?? "—"],
              ["Phone", order.supplier.phone ?? "—"],
              ["Deliver to", order.branch.name],
              ["Raised by", order.createdBy.name],
              ["Order date", formatDate(order.orderDate)],
              ["Expected", formatDate(order.expectedDate)],
              ["Outstanding units", String(outstanding)],
              ["Order value", formatMoney(orderValue)],
            ]}
          />
          {order.notes ? (
            <p className="mt-4 border-t border-line pt-3 text-sm text-ink-soft">{order.notes}</p>
          ) : null}
        </Card>
      </div>
    </>
  );
}
