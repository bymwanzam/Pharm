import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import { formatAmount, CURRENCY } from "@/lib/money";
import { titleCase } from "@/lib/format";
import {
  Badge,
  ButtonLink,
  Card,
  EmptyState,
  PageHeader,
  Table,
  Td,
  Th,
} from "@/components/ui";
import { FilterBar, Pagination, SearchField, SelectField } from "@/components/filters";
import { DosageForm } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

export const metadata = { title: "Product Catalog" };

const PAGE_SIZE = 25;

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("product.view");
  const params = await searchParams;

  const q = params.q?.trim() ?? "";
  const categoryId = params.category ?? "";
  const dosageForm = params.form ?? "";
  const status = params.status ?? "";
  const page = Math.max(1, Number(params.page ?? 1) || 1);

  const where: Prisma.ProductWhereInput = {
    ...(q
      ? {
          OR: [
            { genericName: { contains: q, mode: "insensitive" as const } },
            { brandName: { contains: q, mode: "insensitive" as const } },
            { sku: { contains: q, mode: "insensitive" as const } },
            { barcode: { contains: q, mode: "insensitive" as const } },
          ],
        }
      : {}),
    ...(categoryId ? { categoryId } : {}),
    ...(dosageForm ? { dosageForm: dosageForm as DosageForm } : {}),
    ...(status === "inactive"
      ? { isActive: false }
      : status === "controlled"
        ? { isControlled: true, isActive: true }
        : status === "all"
          ? {}
          : { isActive: true }),
  };

  const [products, total, categories] = await Promise.all([
    db.product.findMany({
      where,
      include: { category: { select: { name: true } } },
      orderBy: [{ genericName: "asc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.product.count({ where }),
    db.productCategory.findMany({ orderBy: { name: "asc" } }),
  ]);

  const canManage = can(user.role, "product.manage");

  return (
    <>
      <PageHeader
        title="Product Catalog"
        subtitle="Drugs and consumables sold through the retail counter and the distribution channel."
        actions={
          canManage ? (
            <>
              <ButtonLink href="/products/categories">Categories</ButtonLink>
              <ButtonLink href="/products/new" variant="primary">
                New product
              </ButtonLink>
            </>
          ) : null
        }
      />

      <FilterBar action="/products" resetHref="/products">
        <SearchField defaultValue={q} placeholder="Generic, brand, SKU or barcode" />
        <SelectField
          name="category"
          label="Category"
          defaultValue={categoryId}
          options={categories.map((c) => ({ value: c.id, label: c.name }))}
        />
        <SelectField
          name="form"
          label="Dosage form"
          defaultValue={dosageForm}
          options={Object.values(DosageForm).map((f) => ({ value: f, label: titleCase(f) }))}
        />
        <SelectField
          name="status"
          label="Status"
          defaultValue={status}
          allLabel="Active only"
          options={[
            { value: "all", label: "Active + inactive" },
            { value: "inactive", label: "Inactive only" },
            { value: "controlled", label: "Controlled only" },
          ]}
        />
      </FilterBar>

      <Card bodyClassName="p-0">
        {products.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No products match these filters"
              description="Adjust the filters, or add the product to the catalog."
              action={
                canManage ? (
                  <ButtonLink href="/products/new" variant="primary" size="sm">
                    New product
                  </ButtonLink>
                ) : null
              }
            />
          </div>
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Product</Th>
                  <Th>SKU</Th>
                  <Th>Category</Th>
                  <Th>Form / Strength</Th>
                  <Th className="text-right">Retail ({CURRENCY})</Th>
                  <Th className="text-right">Wholesale ({CURRENCY})</Th>
                  <Th className="text-right">Reorder at</Th>
                </tr>
              </thead>
              <tbody>
                {products.map((product) => (
                  <tr key={product.id} className="hover:bg-canvas">
                    <Td>
                      <Link
                        href={`/products/${product.id}`}
                        className="font-medium text-ink hover:text-brand hover:underline"
                      >
                        {product.genericName}
                      </Link>
                      {product.brandName ? (
                        <span className="block text-xs text-ink-soft">{product.brandName}</span>
                      ) : null}
                      <span className="mt-1 flex flex-wrap gap-1">
                        {product.isControlled ? <Badge tone="danger">Controlled</Badge> : null}
                        {!product.isActive ? <Badge tone="neutral">Inactive</Badge> : null}
                      </span>
                    </Td>
                    <Td className="numeric text-xs text-ink-soft">{product.sku}</Td>
                    <Td className="text-ink-soft">{product.category.name}</Td>
                    <Td className="text-ink-soft">
                      {titleCase(product.dosageForm)}
                      {product.strength ? ` · ${product.strength}` : ""}
                    </Td>
                    <Td className="numeric text-right">{formatAmount(product.retailPrice)}</Td>
                    <Td className="numeric text-right">{formatAmount(product.wholesalePrice)}</Td>
                    <Td className="numeric text-right text-ink-soft">{product.reorderLevel}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              basePath="/products"
              params={params}
            />
          </>
        )}
      </Card>
    </>
  );
}
