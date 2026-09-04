import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import {
  Alert,
  Badge,
  ButtonLink,
  Card,
  EmptyState,
  PageHeader,
  Stat,
  Table,
  Td,
  Th,
} from "@/components/ui";
import { ExpiryBadge, WholesaleStatusBadge } from "@/components/status";
import { can } from "@/lib/permissions";
import { formatAmount, toNumber, CURRENCY } from "@/lib/money";
import { daysUntil, formatDate, formatDateTime } from "@/lib/format";
import { EXPIRY_ALERT_DAYS } from "@/lib/constants";
import { expiryCutoff } from "@/server/inventory";
import { InvoiceStatus, PurchaseOrderStatus, WholesaleOrderStatus } from "@/generated/prisma/enums";

export const metadata = { title: "Dashboard" };

function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("dashboard.view");
  const params = await searchParams;

  const role = user.role;
  const showSales = can(role, "sale.view");
  const showInventory = can(role, "inventory.view");
  const showWholesale = can(role, "wholesale.view");
  const showInvoices = can(role, "invoice.view");
  const showProcurement = can(role, "procurement.view");

  // Branch-pinned staff only ever see their own location's numbers.
  const branchScope = user.branchId ? { branchId: user.branchId } : {};
  const today = startOfToday();
  const cutoff = expiryCutoff();

  const [
    salesToday,
    recentSales,
    stockRows,
    expiringBatches,
    pendingOrders,
    openInvoices,
    overdueInvoices,
    openPurchaseOrders,
  ] = await Promise.all([
    showSales
      ? db.sale.aggregate({
          where: { ...branchScope, isVoided: false, createdAt: { gte: today } },
          _sum: { totalAmount: true },
          _count: true,
        })
      : null,
    showSales
      ? db.sale.findMany({
          where: { ...branchScope, isVoided: false },
          include: {
            branch: { select: { name: true } },
            cashier: { select: { name: true } },
            _count: { select: { items: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 6,
        })
      : [],
    showInventory
      ? db.stock.findMany({
          where: { quantity: { gt: 0 }, ...branchScope },
          select: {
            quantity: true,
            branch: { select: { name: true } },
            batch: {
              select: {
                unitCost: true,
                product: {
                  select: {
                    id: true,
                    genericName: true,
                    strength: true,
                    unitOfMeasure: true,
                    reorderLevel: true,
                  },
                },
              },
            },
          },
        })
      : [],
    showInventory
      ? db.stock.findMany({
          where: {
            quantity: { gt: 0 },
            ...branchScope,
            batch: { expiryDate: { lte: cutoff } },
          },
          select: {
            quantity: true,
            branch: { select: { name: true } },
            batch: {
              select: {
                id: true,
                batchNumber: true,
                expiryDate: true,
                product: { select: { id: true, genericName: true, strength: true } },
              },
            },
          },
          orderBy: { batch: { expiryDate: "asc" } },
          take: 6,
        })
      : [],
    showWholesale
      ? db.wholesaleOrder.findMany({
          where: {
            status: {
              in: [
                WholesaleOrderStatus.PENDING_APPROVAL,
                WholesaleOrderStatus.APPROVED,
                WholesaleOrderStatus.PICKED,
              ],
            },
            ...branchScope,
          },
          include: { client: { select: { businessName: true } } },
          orderBy: { orderDate: "asc" },
          take: 6,
        })
      : [],
    showInvoices
      ? db.invoice.aggregate({
          where: {
            status: {
              in: [InvoiceStatus.UNPAID, InvoiceStatus.PARTIALLY_PAID, InvoiceStatus.OVERDUE],
            },
          },
          _sum: { totalAmount: true, amountPaid: true },
          _count: true,
        })
      : null,
    showInvoices
      ? db.invoice.findMany({
          where: { status: InvoiceStatus.OVERDUE },
          include: {
            order: { select: { id: true, client: { select: { businessName: true } } } },
          },
          orderBy: { dueDate: "asc" },
          take: 5,
        })
      : [],
    showProcurement
      ? db.purchaseOrder.count({
          where: {
            status: {
              in: [PurchaseOrderStatus.ORDERED, PurchaseOrderStatus.PARTIALLY_RECEIVED],
            },
            ...branchScope,
          },
        })
      : 0,
  ]);

  // Roll the raw stock rows up per product+branch so "below reorder level" is
  // judged on the total held there, not on one batch at a time.
  const stockByProduct = new Map<
    string,
    {
      productId: string;
      name: string;
      meta: string;
      unit: string;
      branchName: string;
      quantity: number;
      reorderLevel: number;
    }
  >();
  let stockValue = 0;

  for (const row of stockRows) {
    const product = row.batch.product;
    stockValue += row.quantity * toNumber(row.batch.unitCost);
    const key = `${product.id}:${row.branch.name}`;
    const entry = stockByProduct.get(key) ?? {
      productId: product.id,
      name: product.genericName,
      meta: product.strength ?? "",
      unit: product.unitOfMeasure,
      branchName: row.branch.name,
      quantity: 0,
      reorderLevel: product.reorderLevel,
    };
    entry.quantity += row.quantity;
    stockByProduct.set(key, entry);
  }

  const reorderRows = [...stockByProduct.values()]
    .filter((row) => row.reorderLevel > 0 && row.quantity <= row.reorderLevel)
    .sort((a, b) => a.quantity - b.quantity)
    .slice(0, 6);

  const revenueToday = toNumber(salesToday?._sum.totalAmount);
  const receiptCount = salesToday?._count ?? 0;
  const receivables =
    toNumber(openInvoices?._sum.totalAmount) - toNumber(openInvoices?._sum.amountPaid);
  const pendingApproval = pendingOrders.filter(
    (order) => order.status === WholesaleOrderStatus.PENDING_APPROVAL,
  ).length;

  return (
    <>
      <PageHeader
        title={`Good day, ${user.name.split(" ")[0]}`}
        subtitle={`${user.branchName ?? "All branches"} · ${formatDate(new Date())}`}
        actions={
          <>
            {can(role, "pos.operate") ? (
              <ButtonLink href="/pos" variant="primary">
                Open POS
              </ButtonLink>
            ) : null}
            {can(role, "wholesale.create") ? (
              <ButtonLink href="/wholesale/new">New wholesale order</ButtonLink>
            ) : null}
            {can(role, "procurement.manage") ? (
              <ButtonLink href="/procurement/new">New purchase order</ButtonLink>
            ) : null}
          </>
        }
      />

      {params.denied ? (
        <div className="mb-5">
          <Alert tone="warn" title="Not available to your role">
            You were redirected here because that page needs a permission your role does not carry.
            Ask an administrator if you need access.
          </Alert>
        </div>
      ) : null}

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {showSales ? (
          <Stat
            label={`Sales today (${CURRENCY})`}
            value={formatAmount(revenueToday)}
            hint={`${receiptCount} receipt${receiptCount === 1 ? "" : "s"}`}
            href="/sales"
          />
        ) : null}
        {showInventory ? (
          <Stat
            label={`Stock value at cost (${CURRENCY})`}
            value={formatAmount(stockValue)}
            hint={`${reorderRows.length || "No"} line${
              reorderRows.length === 1 ? "" : "s"
            } at or below reorder level`}
            tone={reorderRows.length > 0 ? "warn" : "neutral"}
            href="/inventory"
          />
        ) : null}
        {showWholesale ? (
          <Stat
            label="Orders awaiting approval"
            value={pendingApproval}
            tone={pendingApproval > 0 ? "warn" : "neutral"}
            hint={`${pendingOrders.length} order${pendingOrders.length === 1 ? "" : "s"} in flight`}
            href="/wholesale?status=PENDING_APPROVAL"
          />
        ) : null}
        {showInvoices ? (
          <Stat
            label={`Receivables outstanding (${CURRENCY})`}
            value={formatAmount(receivables)}
            tone={overdueInvoices.length > 0 ? "danger" : "neutral"}
            hint={`${overdueInvoices.length} overdue`}
            href="/invoices?status=OVERDUE"
          />
        ) : null}
        {showProcurement && !showInvoices ? (
          <Stat
            label="Purchase orders awaiting delivery"
            value={openPurchaseOrders}
            href="/procurement"
          />
        ) : null}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {showSales ? (
          <Card
            title="Latest sales"
            actions={
              <Link href="/sales" className="text-xs font-medium text-brand hover:underline">
                View all
              </Link>
            }
            bodyClassName={recentSales.length === 0 ? "p-4" : "p-0"}
          >
            {recentSales.length === 0 ? (
              <EmptyState
                title="No sales recorded yet"
                description="Sales rung up at the point of sale appear here."
              />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Receipt</Th>
                    <Th>Cashier</Th>
                    <Th className="text-right">Items</Th>
                    <Th className="text-right">Total ({CURRENCY})</Th>
                  </tr>
                </thead>
                <tbody>
                  {recentSales.map((sale) => (
                    <tr key={sale.id} className="hover:bg-canvas">
                      <Td>
                        <Link
                          href={`/sales/${sale.id}`}
                          className="numeric font-medium text-ink hover:text-brand hover:underline"
                        >
                          {sale.receiptNumber}
                        </Link>
                        <span className="block text-xs text-ink-faint">
                          {formatDateTime(sale.createdAt)}
                        </span>
                      </Td>
                      <Td className="text-xs text-ink-soft">
                        {sale.cashier.name}
                        {!user.branchId ? (
                          <span className="block text-ink-faint">{sale.branch.name}</span>
                        ) : null}
                      </Td>
                      <Td className="numeric text-right text-ink-soft">{sale._count.items}</Td>
                      <Td className="numeric text-right font-medium">
                        {formatAmount(sale.totalAmount)}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        ) : null}

        {showInventory ? (
          <Card
            title="Expiring soon"
            description={`Batches expiring within ${EXPIRY_ALERT_DAYS} days — prioritise, discount or return to supplier.`}
            actions={
              <Link
                href="/inventory/batches?view=expiring"
                className="text-xs font-medium text-brand hover:underline"
              >
                View all
              </Link>
            }
            bodyClassName={expiringBatches.length === 0 ? "p-4" : "p-0"}
          >
            {expiringBatches.length === 0 ? (
              <EmptyState
                title="Nothing expiring soon"
                description={`No batch on hand expires within ${EXPIRY_ALERT_DAYS} days.`}
              />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Product</Th>
                    <Th>Batch</Th>
                    <Th className="text-right">Qty</Th>
                    <Th>Expiry</Th>
                  </tr>
                </thead>
                <tbody>
                  {expiringBatches.map((row) => (
                    <tr key={`${row.batch.id}:${row.branch.name}`} className="hover:bg-canvas">
                      <Td>
                        <Link
                          href={`/products/${row.batch.product.id}`}
                          className="font-medium text-ink hover:text-brand hover:underline"
                        >
                          {row.batch.product.genericName}
                        </Link>
                        {row.batch.product.strength ? (
                          <span className="block text-xs text-ink-soft">
                            {row.batch.product.strength}
                          </span>
                        ) : null}
                      </Td>
                      <Td className="numeric text-xs text-ink-soft">
                        {row.batch.batchNumber}
                        {!user.branchId ? (
                          <span className="block text-ink-faint">{row.branch.name}</span>
                        ) : null}
                      </Td>
                      <Td className="numeric text-right text-ink-soft">{row.quantity}</Td>
                      <Td>
                        <ExpiryBadge days={daysUntil(row.batch.expiryDate)} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        ) : null}

        {showInventory ? (
          <Card
            title="Reorder now"
            description="On hand has fallen to or below the reorder level set on the product."
            actions={
              <Link
                href="/inventory?view=reorder"
                className="text-xs font-medium text-brand hover:underline"
              >
                View all
              </Link>
            }
            bodyClassName={reorderRows.length === 0 ? "p-4" : "p-0"}
          >
            {reorderRows.length === 0 ? (
              <EmptyState
                title="Stock levels are healthy"
                description="No product has dropped to its reorder level."
              />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Product</Th>
                    <Th className="text-right">On hand</Th>
                    <Th className="text-right">Reorder at</Th>
                  </tr>
                </thead>
                <tbody>
                  {reorderRows.map((row) => (
                    <tr key={`${row.productId}:${row.branchName}`} className="hover:bg-canvas">
                      <Td>
                        <Link
                          href={`/products/${row.productId}`}
                          className="font-medium text-ink hover:text-brand hover:underline"
                        >
                          {row.name}
                        </Link>
                        <span className="block text-xs text-ink-soft">
                          {[row.meta, user.branchId ? null : row.branchName]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </Td>
                      <Td className="numeric text-right font-semibold text-danger">
                        {row.quantity}
                        <span className="block text-xs font-normal text-ink-faint">{row.unit}s</span>
                      </Td>
                      <Td className="numeric text-right text-ink-soft">{row.reorderLevel}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        ) : null}

        {showWholesale ? (
          <Card
            title="Wholesale in flight"
            description="Orders still to be approved, picked or dispatched."
            actions={
              <Link href="/wholesale" className="text-xs font-medium text-brand hover:underline">
                View all
              </Link>
            }
            bodyClassName={pendingOrders.length === 0 ? "p-4" : "p-0"}
          >
            {pendingOrders.length === 0 ? (
              <EmptyState
                title="Nothing outstanding"
                description="Every wholesale order has been dispatched or delivered."
              />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Order</Th>
                    <Th>Client</Th>
                    <Th>Status</Th>
                    <Th className="text-right">Total ({CURRENCY})</Th>
                  </tr>
                </thead>
                <tbody>
                  {pendingOrders.map((order) => (
                    <tr key={order.id} className="hover:bg-canvas">
                      <Td>
                        <Link
                          href={`/wholesale/${order.id}`}
                          className="numeric font-medium text-ink hover:text-brand hover:underline"
                        >
                          {order.orderNumber}
                        </Link>
                        <span className="block text-xs text-ink-faint">
                          {formatDate(order.orderDate)}
                        </span>
                      </Td>
                      <Td className="text-xs text-ink-soft">{order.client.businessName}</Td>
                      <Td>
                        <WholesaleStatusBadge status={order.status} />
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
        ) : null}

        {showInvoices && overdueInvoices.length > 0 ? (
          <Card
            title="Overdue invoices"
            description="Past their payment terms — chase these before extending more credit."
            actions={
              <Link
                href="/invoices?status=OVERDUE"
                className="text-xs font-medium text-brand hover:underline"
              >
                View all
              </Link>
            }
            bodyClassName="p-0"
          >
            <Table>
              <thead>
                <tr>
                  <Th>Invoice</Th>
                  <Th>Client</Th>
                  <Th>Due</Th>
                  <Th className="text-right">Balance ({CURRENCY})</Th>
                </tr>
              </thead>
              <tbody>
                {overdueInvoices.map((invoice) => {
                  const balance = toNumber(invoice.totalAmount) - toNumber(invoice.amountPaid);
                  return (
                    <tr key={invoice.id} className="hover:bg-canvas">
                      <Td>
                        <Link
                          href={`/invoices/${invoice.id}`}
                          className="numeric font-medium text-ink hover:text-brand hover:underline"
                        >
                          {invoice.invoiceNumber}
                        </Link>
                      </Td>
                      <Td className="text-xs text-ink-soft">{invoice.order.client.businessName}</Td>
                      <Td className="text-xs">
                        <span className="block text-ink-soft">{formatDate(invoice.dueDate)}</span>
                        <Badge tone="danger">{Math.abs(daysUntil(invoice.dueDate))}d late</Badge>
                      </Td>
                      <Td className="numeric text-right font-medium">{formatAmount(balance)}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </Card>
        ) : null}
      </div>

      {showProcurement && showInvoices && openPurchaseOrders > 0 ? (
        <p className="mt-5 text-xs text-ink-soft">
          {openPurchaseOrders} purchase order{openPurchaseOrders === 1 ? " is" : "s are"} still
          awaiting delivery ·{" "}
          <Link href="/procurement" className="font-medium text-brand hover:underline">
            Review procurement
          </Link>
        </p>
      ) : null}

      {!showSales && !showInventory && !showWholesale && !showInvoices ? (
        <Card>
          <EmptyState
            title="Nothing to summarise yet"
            description="Your role does not include any of the dashboard's summary views. Use the menu to reach the areas you work in."
          />
        </Card>
      ) : null}
    </>
  );
}
