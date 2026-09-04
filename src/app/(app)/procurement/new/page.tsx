import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { ButtonLink, PageHeader, Alert } from "@/components/ui";
import { NewPurchaseOrderForm } from "./form";
import { toNumber } from "@/lib/money";

export const metadata = { title: "New Purchase Order" };

export default async function NewPurchaseOrderPage() {
  const user = await requirePermission("procurement.manage");

  const [suppliers, products, branches] = await Promise.all([
    db.supplier.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
    db.product.findMany({
      where: { isActive: true },
      orderBy: { genericName: "asc" },
      include: { batches: { select: { unitCost: true }, orderBy: { receivedDate: "desc" }, take: 1 } },
    }),
    db.branch.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
  ]);

  if (suppliers.length === 0 || products.length === 0) {
    return (
      <>
        <PageHeader title="New Purchase Order" />
        <Alert tone="warn" title="Set up the catalog first">
          You need at least one active supplier and one active product before raising an order.
        </Alert>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="New Purchase Order"
        subtitle="Order stock from a supplier. Receiving it later creates the batches."
        actions={<ButtonLink href="/procurement">Back to orders</ButtonLink>}
      />
      <NewPurchaseOrderForm
        suppliers={suppliers.map((s) => ({ id: s.id, name: s.name, terms: s.paymentTerms }))}
        branches={branches.map((b) => ({ id: b.id, name: b.name, type: b.type }))}
        lockedBranchId={user.branchId}
        products={products.map((product) => ({
          id: product.id,
          label: product.genericName,
          sublabel: [product.brandName, product.strength].filter(Boolean).join(" · ") || product.sku,
          // Default to the most recent purchase cost so buyers rarely retype it.
          price: toNumber(product.batches[0]?.unitCost ?? 0),
          unitOfMeasure: product.unitOfMeasure,
          isControlled: product.isControlled,
        }))}
      />
    </>
  );
}
