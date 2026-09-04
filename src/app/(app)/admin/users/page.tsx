import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { Badge, Card, PageHeader, Table, Td, Th } from "@/components/ui";
import { FilterBar, SearchField, SelectField } from "@/components/filters";
import { ROLE_LABELS } from "@/lib/permissions";
import { formatDateTime } from "@/lib/format";
import { AuditCategory, RoleName } from "@/generated/prisma/enums";
import { NewUserPanel } from "./user-forms";
import type { Prisma } from "@/generated/prisma/client";

export const metadata = { title: "Users & Roles" };

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requirePermission("admin.users");
  const params = await searchParams;

  const q = params.q?.trim() ?? "";
  const role = params.role ?? "";

  const where: Prisma.UserWhereInput = {
    ...(role ? { role: role as RoleName } : {}),
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" as const } },
            { email: { contains: q, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };

  const [users, branches, lastLogins] = await Promise.all([
    db.user.findMany({
      where,
      include: { branch: { select: { name: true } } },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
    }),
    db.branch.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
    db.auditLog.findMany({
      where: { category: AuditCategory.AUTH, action: "LOGIN_SUCCEEDED" },
      distinct: ["userId"],
      orderBy: { createdAt: "desc" },
      select: { userId: true, createdAt: true, ipAddress: true },
      take: 200,
    }),
  ]);

  const lastLoginByUser = new Map(
    lastLogins
      .filter((entry) => entry.userId)
      .map((entry) => [entry.userId!, entry] as const),
  );

  return (
    <>
      <PageHeader
        title="Users & Roles"
        subtitle="Role-based access control. Each role carries a fixed set of permissions, enforced on every action — not just in the menu."
      />

      <NewUserPanel branches={branches.map((branch) => ({ id: branch.id, name: branch.name }))} />

      <FilterBar action="/admin/users" resetHref="/admin/users">
        <SearchField defaultValue={q} placeholder="Name or email" />
        <SelectField
          name="role"
          label="Role"
          defaultValue={role}
          options={Object.values(RoleName).map((value) => ({
            value,
            label: ROLE_LABELS[value],
          }))}
        />
      </FilterBar>

      <Card bodyClassName="p-0">
        <Table>
          <thead>
            <tr>
              <Th>User</Th>
              <Th>Role</Th>
              <Th>Branch</Th>
              <Th>Last sign-in</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => {
              const lastLogin = lastLoginByUser.get(user.id);
              return (
                <tr key={user.id} className="hover:bg-canvas">
                  <Td>
                    <Link
                      href={`/admin/users/${user.id}`}
                      className="font-medium text-ink hover:text-brand hover:underline"
                    >
                      {user.name}
                    </Link>
                    <span className="block text-xs text-ink-soft">{user.email}</span>
                  </Td>
                  <Td className="text-ink-soft">{ROLE_LABELS[user.role]}</Td>
                  <Td className="text-ink-soft">{user.branch?.name ?? "All branches"}</Td>
                  <Td className="text-xs text-ink-soft">
                    {lastLogin ? (
                      <>
                        {formatDateTime(lastLogin.createdAt)}
                        <span className="numeric block text-ink-faint">
                          {lastLogin.ipAddress ?? "—"}
                        </span>
                      </>
                    ) : (
                      <span className="text-ink-faint">Never</span>
                    )}
                  </Td>
                  <Td>
                    {user.isActive ? (
                      <Badge tone="ok">Active</Badge>
                    ) : (
                      <Badge tone="neutral">Deactivated</Badge>
                    )}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </Card>
    </>
  );
}
