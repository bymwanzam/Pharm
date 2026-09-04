import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { Alert, ButtonLink, Card, PageHeader, Table, Td, Th } from "@/components/ui";
import { InlineActionForm } from "@/components/form";
import { CategoryForms } from "./category-forms";
import { deleteCategory } from "../actions";

export const metadata = { title: "Product Categories" };

export default async function CategoriesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requirePermission("product.manage");
  const params = await searchParams;

  const categories = await db.productCategory.findMany({
    orderBy: { name: "asc" },
    include: { _count: { select: { products: true } } },
  });

  return (
    <>
      <PageHeader
        title="Product Categories"
        subtitle="Categories group the catalog for reporting and POS browsing."
        actions={<ButtonLink href="/products">Back to catalog</ButtonLink>}
      />

      {params.error === "in-use" ? (
        <div className="mb-4">
          <Alert tone="warn">
            That category still has products assigned to it. Move them first, then delete it.
          </Alert>
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card title="All categories" bodyClassName="p-0">
            <Table>
              <thead>
                <tr>
                  <Th>Name</Th>
                  <Th className="text-right">Products</Th>
                  <Th className="w-24" />
                </tr>
              </thead>
              <tbody>
                {categories.length === 0 ? (
                  <tr>
                    <Td colSpan={3} className="text-center text-ink-soft">
                      No categories yet.
                    </Td>
                  </tr>
                ) : (
                  categories.map((category) => (
                    <tr key={category.id}>
                      <Td className="font-medium">{category.name}</Td>
                      <Td className="numeric text-right text-ink-soft">
                        {category._count.products}
                      </Td>
                      <Td className="text-right">
                        <InlineActionForm
                          action={deleteCategory}
                          hidden={{ id: category.id }}
                          variant="ghost"
                          confirm={`Delete the category "${category.name}"?`}
                        >
                          Delete
                        </InlineActionForm>
                      </Td>
                    </tr>
                  ))
                )}
              </tbody>
            </Table>
          </Card>
        </div>

        <CategoryForms categories={categories.map((c) => ({ id: c.id, name: c.name }))} />
      </div>
    </>
  );
}
