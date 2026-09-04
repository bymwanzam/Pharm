import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { FilterBar, SearchField } from "@/components/filters";
import { NewSupplierPanel } from "./supplier-forms";
import type { Prisma } from "@/generated/prisma/client";

export const metadata = { title: "Suppliers" };

export default async function SuppliersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("procurement.view");
  const params = await searchParams;
  const q = params.q?.trim() ?? "";

  const where: Prisma.SupplierWhereInput = q
    ? {
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { contactPerson: { contains: q, mode: "insensitive" } },
          { phone: { contains: q, mode: "insensitive" } },
        ],
      }
    : {};

  const suppliers = await db.supplier.findMany({
    where,
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
    include: {
      _count: { select: { purchaseOrders: true, batches: true } },
    },
  });

  const canManage = can(user.role, "supplier.manage");

  return (
    <>
      <PageHeader
        title="Suppliers"
        subtitle="Wholesalers and manufacturers you buy stock from."
      />

      {canManage ? <NewSupplierPanel /> : null}

      <FilterBar action="/suppliers" resetHref="/suppliers">
        <SearchField defaultValue={q} placeholder="Name, contact or phone" />
      </FilterBar>

      <Card bodyClassName="p-0">
        {suppliers.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No suppliers yet"
              description="Add the wholesalers and manufacturers you order stock from."
            />
          </div>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Supplier</Th>
                <Th>Contact</Th>
                <Th>Terms</Th>
                <Th className="text-right">Orders</Th>
                <Th className="text-right">Batches supplied</Th>
              </tr>
            </thead>
            <tbody>
              {suppliers.map((supplier) => (
                <tr key={supplier.id} className="hover:bg-canvas">
                  <Td>
                    {canManage ? (
                      <Link
                        href={`/suppliers/${supplier.id}`}
                        className="font-medium text-ink hover:text-brand hover:underline"
                      >
                        {supplier.name}
                      </Link>
                    ) : (
                      <span className="font-medium">{supplier.name}</span>
                    )}
                    {!supplier.isActive ? (
                      <Badge tone="neutral" className="ml-2">
                        Inactive
                      </Badge>
                    ) : null}
                  </Td>
                  <Td className="text-ink-soft">
                    {supplier.contactPerson ?? "—"}
                    {supplier.phone ? (
                      <span className="block text-xs text-ink-faint">{supplier.phone}</span>
                    ) : null}
                  </Td>
                  <Td className="text-ink-soft">{supplier.paymentTerms ?? "—"}</Td>
                  <Td className="numeric text-right text-ink-soft">
                    {supplier._count.purchaseOrders}
                  </Td>
                  <Td className="numeric text-right text-ink-soft">{supplier._count.batches}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
