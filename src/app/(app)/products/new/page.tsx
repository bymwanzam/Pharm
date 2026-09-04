import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import { PageHeader, Alert, ButtonLink } from "@/components/ui";
import { ProductForm } from "../product-form";
import { createProduct } from "../actions";

export const metadata = { title: "New Product" };

export default async function NewProductPage() {
  const user = await requirePermission("product.manage");
  const categories = await db.productCategory.findMany({ orderBy: { name: "asc" } });

  if (categories.length === 0) {
    return (
      <>
        <PageHeader title="New Product" />
        <Alert tone="warn" title="Add a category first">
          Every product belongs to a category. Create one, then come back.
          <div className="mt-2">
            <ButtonLink href="/products/categories" size="sm">
              Manage categories
            </ButtonLink>
          </div>
        </Alert>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="New Product"
        subtitle="Add a drug or consumable to the catalog."
        actions={<ButtonLink href="/products">Back to catalog</ButtonLink>}
      />
      <ProductForm
        action={createProduct}
        categories={categories}
        canEditPrice={can(user.role, "product.price")}
        submitLabel="Create product"
        values={{
          sku: "",
          barcode: "",
          genericName: "",
          brandName: "",
          categoryId: categories[0]?.id ?? "",
          dosageForm: "TABLET",
          strength: "",
          unitOfMeasure: "tablet",
          isControlled: false,
          reorderLevel: 0,
          retailPrice: 0,
          wholesalePrice: 0,
          isActive: true,
        }}
      />
    </>
  );
}
