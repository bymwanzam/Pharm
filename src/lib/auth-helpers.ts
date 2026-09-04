import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { can, type Permission } from "@/lib/permissions";
import type { RoleName } from "@/generated/prisma/enums";

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: RoleName;
  branchId: string | null;
  branchName: string | null;
};

/** Thrown by server actions; surfaced to the user as a form error. */
export class AppError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AppError";
  }
}

export async function getCurrentUser(): Promise<SessionUser | null> {
  const session = await auth();
  if (!session?.user?.id) return null;
  return {
    id: session.user.id,
    name: session.user.name ?? "",
    email: session.user.email ?? "",
    role: session.user.role,
    branchId: session.user.branchId,
    branchName: session.user.branchName,
  };
}

/** For pages: bounce to /login when there is no session. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/** For pages: bounce to the dashboard when the role lacks the permission. */
export async function requirePermission(permission: Permission): Promise<SessionUser> {
  const user = await requireUser();
  if (!can(user.role, permission)) redirect("/dashboard?denied=1");
  return user;
}

/**
 * For server actions: the real authorisation gate. Throws instead of
 * redirecting so the caller can return a form error.
 */
export async function authorize(permission: Permission): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new AppError("Your session has expired. Please sign in again.");
  if (!can(user.role, permission)) {
    throw new AppError("You do not have permission to perform this action.");
  }
  return user;
}

/**
 * Resolve the branch an action should operate on. Staff are pinned to their own
 * branch; only roles that can see every branch (no branchId assigned, e.g.
 * SUPER_ADMIN) may target another one.
 */
export function resolveBranchId(user: SessionUser, requested?: string | null): string {
  if (user.branchId) {
    if (requested && requested !== user.branchId) {
      throw new AppError("You can only work within your assigned branch.");
    }
    return user.branchId;
  }
  if (!requested) throw new AppError("Select a branch to continue.");
  return requested;
}
