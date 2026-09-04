import "server-only";
import { headers } from "next/headers";
import { db } from "@/lib/db";
import type { Tx } from "@/lib/numbering";
import { AuditCategory, AuditOutcome } from "@/generated/prisma/enums";
import type { RoleName } from "@/generated/prisma/enums";
import type { SessionUser } from "@/lib/auth-helpers";

/**
 * Central audit trail (architecture section 3.8).
 *
 * Two complementary records exist:
 *   - `StockMovement` is the *quantity* ledger — every unit in or out.
 *   - `AuditLog` (here) is the *activity* trail — who signed in, who took which
 *     action, on what, from where, and whether it succeeded.
 *
 * Every server action that changes state calls `audit()`; sign-in attempts call
 * `auditAuth()`. Writing the log must never break the business operation, so
 * failures here are logged to the console and swallowed.
 */

export type AuditInput = {
  category: AuditCategory;
  action: string;
  entityType: string;
  entityId?: string | null;
  branchId?: string | null;
  detail?: string | null;
  outcome?: AuditOutcome;
  metadata?: Record<string, unknown> | null;
};

type Actor = {
  id?: string | null;
  email?: string | null;
  name?: string | null;
  role?: RoleName | null;
};

/** Best-effort client attribution; behind a proxy, trust the forwarded header. */
export async function requestContext(): Promise<{ ipAddress: string | null; userAgent: string | null }> {
  try {
    const headerList = await headers();
    const forwarded = headerList.get("x-forwarded-for");
    const ipAddress =
      forwarded?.split(",")[0]?.trim() || headerList.get("x-real-ip")?.trim() || null;
    return { ipAddress, userAgent: headerList.get("user-agent")?.slice(0, 512) ?? null };
  } catch {
    // `headers()` is unavailable outside a request scope (e.g. the seed script).
    return { ipAddress: null, userAgent: null };
  }
}

function buildData(
  actor: Actor,
  input: AuditInput,
  context: { ipAddress: string | null; userAgent: string | null },
) {
  return {
    userId: actor.id ?? null,
    actorEmail: actor.email ?? null,
    actorName: actor.name ?? null,
    actorRole: actor.role ?? null,
    category: input.category,
    action: input.action,
    outcome: input.outcome ?? AuditOutcome.SUCCESS,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    branchId: input.branchId ?? null,
    detail: input.detail ?? null,
    metadata: (input.metadata ?? undefined) as never,
    ipAddress: context.ipAddress,
    userAgent: context.userAgent,
  };
}

/** Log an action performed by a signed-in user. */
export async function audit(user: SessionUser, input: AuditInput): Promise<void> {
  try {
    const context = await requestContext();
    await db.auditLog.create({
      data: buildData(
        { id: user.id, email: user.email, name: user.name, role: user.role },
        { branchId: user.branchId, ...input },
        context,
      ),
    });
  } catch (error) {
    console.error("[audit] failed to write audit entry", error);
  }
}

/**
 * Log inside an open transaction, so the trail commits or rolls back with the
 * business record it describes. Use this for money and stock movements.
 */
export async function auditTx(tx: Tx, user: SessionUser, input: AuditInput): Promise<void> {
  const context = await requestContext();
  await tx.auditLog.create({
    data: buildData(
      { id: user.id, email: user.email, name: user.name, role: user.role },
      { branchId: user.branchId, ...input },
      context,
    ),
  });
}

/**
 * Sign-in / sign-out activity. The actor may not resolve to a user row at all
 * (unknown email), which is exactly why failures are worth recording.
 */
export async function auditAuth(
  action: "LOGIN_SUCCEEDED" | "LOGIN_FAILED" | "LOGIN_BLOCKED_INACTIVE" | "LOGOUT",
  actor: Actor,
  detail?: string,
): Promise<void> {
  try {
    const context = await requestContext();
    await db.auditLog.create({
      data: buildData(
        actor,
        {
          category: AuditCategory.AUTH,
          action,
          entityType: "User",
          entityId: actor.id ?? null,
          detail: detail ?? null,
          outcome:
            action === "LOGIN_FAILED" || action === "LOGIN_BLOCKED_INACTIVE"
              ? AuditOutcome.FAILURE
              : AuditOutcome.SUCCESS,
        },
        context,
      ),
    });
  } catch (error) {
    console.error("[audit] failed to write auth audit entry", error);
  }
}

/** Log an authorisation refusal, so denied attempts are visible too. */
export async function auditDenied(
  user: SessionUser,
  permission: string,
  entityType: string,
  entityId?: string | null,
): Promise<void> {
  await audit(user, {
    category: AuditCategory.ADMIN,
    action: "PERMISSION_DENIED",
    entityType,
    entityId,
    outcome: AuditOutcome.DENIED,
    detail: `Missing permission: ${permission}`,
  });
}

/**
 * Diff two records into a `{ field: { from, to } }` map for `metadata`, so the
 * trail shows what actually changed rather than a full copy of the row.
 */
export function diff<T extends Record<string, unknown>>(
  before: T,
  after: Partial<T>,
  fields: Array<keyof T>,
): Record<string, { from: unknown; to: unknown }> | null {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const field of fields) {
    if (!(field in after)) continue;
    const from = normalise(before[field]);
    const to = normalise(after[field]);
    if (from !== to) changes[String(field)] = { from, to };
  }
  return Object.keys(changes).length > 0 ? changes : null;
}

function normalise(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object" && "toString" in value) {
    const asString = String(value);
    // Prisma Decimal and similar wrappers compare cleanly as strings.
    return /^-?\d+(\.\d+)?$/.test(asString) ? asString : value;
  }
  return value;
}
