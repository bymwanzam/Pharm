import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import { Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui";
import { FilterBar, Pagination, SearchField } from "@/components/filters";
import { formatDate } from "@/lib/format";
import { formatAmount, toNumber, CURRENCY } from "@/lib/money";
import { NewCustomerPanel } from "./customer-forms";
import type { Prisma } from "@/generated/prisma/client";

export const metadata = { title: "Customers" };

const PAGE_SIZE = 25;

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("customer.view");
  const params = await searchParams;

  const q = params.q?.trim() ?? "";
  const page = Math.max(1, Number(params.page ?? 1) || 1);

  const where: Prisma.CustomerWhereInput = q
    ? {
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { phone: { contains: q, mode: "insensitive" } },
          { email: { contains: q, mode: "insensitive" } },
        ],
      }
    : {};

  const [customers, total] = await Promise.all([
    db.customer.findMany({
      where,
      include: {
        sales: {
          where: { isVoided: false },
          select: { totalAmount: true, createdAt: true },
          orderBy: { createdAt: "desc" },
        },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.customer.count({ where }),
  ]);

  return (
    <>
      <PageHeader
        title="Customers"
        subtitle="Optional records for retail customers — used for loyalty and chronic refill tracking. Walk-in sales stay anonymous."
      />

      {can(user.role, "customer.manage") ? <NewCustomerPanel /> : null}

      <FilterBar action="/customers" resetHref="/customers">
        <SearchField defaultValue={q} placeholder="Name, phone or email" />
      </FilterBar>

      <Card bodyClassName="p-0">
        {customers.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No customers recorded"
              description="Customers can be captured at the counter during a sale, or added here."
            />
          </div>
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Customer</Th>
                  <Th>Contact</Th>
                  <Th className="text-right">Purchases</Th>
                  <Th className="text-right">Lifetime value ({CURRENCY})</Th>
                  <Th>Last purchase</Th>
                </tr>
              </thead>
              <tbody>
                {customers.map((customer) => {
                  const lifetime = customer.sales.reduce(
                    (total, sale) => total + toNumber(sale.totalAmount),
                    0,
                  );
                  return (
                    <tr key={customer.id} className="hover:bg-canvas">
                      <Td>
                        <span className="font-medium">{customer.name ?? "Unnamed"}</span>
                        {customer.notes ? (
                          <span className="block max-w-sm truncate text-xs text-ink-faint">
                            {customer.notes}
                          </span>
                        ) : null}
                      </Td>
                      <Td className="text-ink-soft">
                        {customer.phone ?? "—"}
                        {customer.email ? (
                          <span className="block text-xs text-ink-faint">{customer.email}</span>
                        ) : null}
                      </Td>
                      <Td className="numeric text-right text-ink-soft">{customer.sales.length}</Td>
                      <Td className="numeric text-right font-medium">{formatAmount(lifetime)}</Td>
                      <Td className="text-ink-soft">
                        {customer.sales[0] ? (
                          <Link
                            href={`/sales?q=${encodeURIComponent(customer.phone ?? customer.name ?? "")}`}
                            className="text-brand hover:underline"
                          >
                            {formatDate(customer.sales[0].createdAt)}
                          </Link>
                        ) : (
                          "—"
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              basePath="/customers"
              params={params}
            />
          </>
        )}
      </Card>
    </>
  );
}
