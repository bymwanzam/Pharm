import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { Badge, Card, EmptyState, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { DateField, FilterBar, Pagination, SearchField, SelectField } from "@/components/filters";
import { formatDateTime, titleCase } from "@/lib/format";
import { ROLE_LABELS } from "@/lib/permissions";
import { AuditCategory, AuditOutcome } from "@/generated/prisma/enums";
import { AuditDetail } from "./audit-detail";
import type { Prisma } from "@/generated/prisma/client";

export const metadata = { title: "Audit Trail" };

const PAGE_SIZE = 50;

const CATEGORY_TONES: Record<AuditCategory, "neutral" | "brand" | "ok" | "warn" | "danger" | "info"> = {
  AUTH: "info",
  SALE: "brand",
  WHOLESALE: "brand",
  INVENTORY: "neutral",
  PROCUREMENT: "neutral",
  FINANCE: "ok",
  CATALOG: "neutral",
  ADMIN: "warn",
};

/** Entity types whose records have a page worth linking to. */
const ENTITY_LINKS: Record<string, (id: string) => string> = {
  Sale: (id) => `/sales/${id}`,
  Product: (id) => `/products/${id}`,
  PurchaseOrder: (id) => `/procurement/${id}`,
  WholesaleOrder: (id) => `/wholesale/${id}`,
  Invoice: (id) => `/invoices/${id}`,
  BusinessClient: (id) => `/clients/${id}`,
  Supplier: (id) => `/suppliers/${id}`,
};

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requirePermission("audit.view");
  const params = await searchParams;

  const q = params.q?.trim() ?? "";
  const category = params.category ?? "";
  const outcome = params.outcome ?? "";
  const userId = params.user ?? "";
  const entityType = params.entity ?? "";
  const from = params.from ? new Date(params.from) : null;
  const to = params.to ? new Date(`${params.to}T23:59:59`) : null;
  const page = Math.max(1, Number(params.page ?? 1) || 1);

  const where: Prisma.AuditLogWhereInput = {
    ...(category ? { category: category as AuditCategory } : {}),
    ...(outcome ? { outcome: outcome as AuditOutcome } : {}),
    ...(userId ? { userId } : {}),
    ...(entityType ? { entityType } : {}),
    ...(from || to
      ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
      : {}),
    ...(q
      ? {
          OR: [
            { action: { contains: q, mode: "insensitive" as const } },
            { detail: { contains: q, mode: "insensitive" as const } },
            { actorEmail: { contains: q, mode: "insensitive" as const } },
            { actorName: { contains: q, mode: "insensitive" as const } },
            { entityId: { equals: q } },
            { ipAddress: { contains: q, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };

  const since = new Date();
  since.setDate(since.getDate() - 1);

  const [entries, total, users, entityTypes, failedLogins, eventsToday] = await Promise.all([
    db.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    db.auditLog.count({ where }),
    db.user.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, role: true } }),
    db.auditLog.findMany({
      distinct: ["entityType"],
      select: { entityType: true },
      orderBy: { entityType: "asc" },
    }),
    db.auditLog.count({
      where: {
        category: AuditCategory.AUTH,
        outcome: AuditOutcome.FAILURE,
        createdAt: { gte: since },
      },
    }),
    db.auditLog.count({ where: { createdAt: { gte: since } } }),
  ]);

  return (
    <>
      <PageHeader
        title="Audit Trail"
        subtitle="Sign-in activity, transactions, catalog and price edits, and administrative changes — who did what, when, and from where."
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <Stat label="Events in last 24h" value={eventsToday} />
        <Stat
          label="Failed sign-ins (24h)"
          value={failedLogins}
          tone={failedLogins > 0 ? "warn" : "neutral"}
          hint="Wrong password, unknown email, or deactivated account"
          href="/admin/audit?category=AUTH&outcome=FAILURE"
        />
        <Stat label="Entries in view" value={total} />
      </div>

      <FilterBar action="/admin/audit" resetHref="/admin/audit">
        <SearchField defaultValue={q} placeholder="Action, detail, actor, entity id or IP" />
        <SelectField
          name="category"
          label="Area"
          defaultValue={category}
          options={Object.values(AuditCategory).map((value) => ({
            value,
            label: titleCase(value),
          }))}
        />
        <SelectField
          name="outcome"
          label="Outcome"
          defaultValue={outcome}
          options={Object.values(AuditOutcome).map((value) => ({
            value,
            label: titleCase(value),
          }))}
        />
        <SelectField
          name="user"
          label="Actor"
          defaultValue={userId}
          options={users.map((entry) => ({
            value: entry.id,
            label: `${entry.name} (${ROLE_LABELS[entry.role]})`,
          }))}
        />
        <SelectField
          name="entity"
          label="Entity"
          defaultValue={entityType}
          options={entityTypes.map((row) => ({ value: row.entityType, label: row.entityType }))}
        />
        <DateField name="from" label="From" defaultValue={params.from} />
        <DateField name="to" label="To" defaultValue={params.to} />
      </FilterBar>

      <Card bodyClassName="p-0">
        {entries.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No audit entries match these filters"
              description="Every sign-in, sale, stock movement, order, invoice and administrative change is recorded here."
            />
          </div>
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Actor</Th>
                  <Th>Area</Th>
                  <Th>Action</Th>
                  <Th>Subject</Th>
                  <Th>Source</Th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => {
                  const link =
                    entry.entityId && ENTITY_LINKS[entry.entityType]
                      ? ENTITY_LINKS[entry.entityType](entry.entityId)
                      : null;
                  return (
                    <tr key={entry.id} className="align-top hover:bg-canvas">
                      <Td className="whitespace-nowrap text-xs text-ink-soft">
                        {formatDateTime(entry.createdAt)}
                      </Td>
                      <Td className="text-xs">
                        <span className="font-medium text-ink">
                          {entry.actorName ?? entry.actorEmail ?? "Unknown"}
                        </span>
                        <span className="block text-ink-faint">
                          {entry.actorRole ? ROLE_LABELS[entry.actorRole] : entry.actorEmail ?? "—"}
                        </span>
                      </Td>
                      <Td>
                        <Badge tone={CATEGORY_TONES[entry.category]}>
                          {titleCase(entry.category)}
                        </Badge>
                      </Td>
                      <Td>
                        <span className="text-xs font-medium text-ink">
                          {titleCase(entry.action)}
                        </span>
                        {entry.outcome !== AuditOutcome.SUCCESS ? (
                          <Badge
                            tone={entry.outcome === AuditOutcome.DENIED ? "warn" : "danger"}
                            className="ml-1"
                          >
                            {titleCase(entry.outcome)}
                          </Badge>
                        ) : null}
                        {entry.detail ? (
                          <span className="mt-0.5 block max-w-md text-xs text-ink-soft">
                            {entry.detail}
                          </span>
                        ) : null}
                        <AuditDetail metadata={entry.metadata} />
                      </Td>
                      <Td className="text-xs">
                        <span className="text-ink-soft">{entry.entityType}</span>
                        {link ? (
                          <Link href={link} className="block text-brand hover:underline">
                            Open record
                          </Link>
                        ) : entry.entityId ? (
                          <span className="numeric block text-ink-faint">
                            {entry.entityId.slice(0, 10)}…
                          </span>
                        ) : null}
                      </Td>
                      <Td className="numeric text-xs text-ink-faint">
                        {entry.ipAddress ?? "—"}
                        {entry.userAgent ? (
                          <span
                            className="block max-w-40 truncate"
                            title={entry.userAgent}
                          >
                            {shortAgent(entry.userAgent)}
                          </span>
                        ) : null}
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
              basePath="/admin/audit"
              params={params}
            />
          </>
        )}
      </Card>

      <p className="mt-4 text-xs text-ink-faint">
        Stock quantities have their own immutable ledger — see{" "}
        <Link href="/inventory/movements" className="text-brand hover:underline">
          the stock ledger
        </Link>{" "}
        for every unit in and out.
      </p>
    </>
  );
}

/** Trim a user-agent to the recognisable browser/OS part. */
function shortAgent(agent: string): string {
  const match = /(Firefox|Edg|Chrome|Safari)\/[\d.]+/.exec(agent);
  const platform = /\(([^;)]+)/.exec(agent)?.[1] ?? "";
  return [match?.[0].split("/")[0], platform].filter(Boolean).join(" · ") || agent.slice(0, 40);
}
