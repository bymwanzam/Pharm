import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { ButtonLink, Card, PageHeader, Table, Td, Th } from "@/components/ui";
import { PurchaseOrderStatusBadge } from "@/components/status";
import { formatDate } from "@/lib/format";
import { EditSupplierForm } from "../supplier-forms";

export default async function SupplierDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requirePermission("supplier.manage");
  const { id } = await params;

  const supplier = await db.supplier.findUnique({
    where: { id },
    include: {
      purchaseOrders: {
        orderBy: { orderDate: "desc" },
        take: 20,
        include: { branch: { select: { name: true } } },
      },
    },
  });

  if (!supplier) notFound();

  return (
    <>
      <PageHeader
        title={supplier.name}
        subtitle="Supplier record and recent purchase orders."
        actions={<ButtonLink href="/suppliers">Back to suppliers</ButtonLink>}
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card title="Supplier details">
            <EditSupplierForm
              values={{
                id: supplier.id,
                name: supplier.name,
                contactPerson: supplier.contactPerson ?? "",
                phone: supplier.phone ?? "",
                email: supplier.email ?? "",
                address: supplier.address ?? "",
                paymentTerms: supplier.paymentTerms ?? "Net 30",
                isActive: supplier.isActive,
              }}
            />
          </Card>
        </div>

        <Card title="Recent purchase orders" bodyClassName="p-0">
          {supplier.purchaseOrders.length === 0 ? (
            <p className="p-4 text-sm text-ink-soft">No purchase orders yet.</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Order</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {supplier.purchaseOrders.map((order) => (
                  <tr key={order.id}>
                    <Td>
                      <Link
                        href={`/procurement/${order.id}`}
                        className="numeric text-xs font-medium text-brand hover:underline"
                      >
                        {order.orderNumber}
                      </Link>
                      <span className="block text-xs text-ink-faint">
                        {formatDate(order.orderDate)} · {order.branch.name}
                      </span>
                    </Td>
                    <Td>
                      <PurchaseOrderStatusBadge status={order.status} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
