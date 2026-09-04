"use server";

import { revalidatePath } from "next/cache";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { authorize, AppError } from "@/lib/auth-helpers";
import { runAction, str, optionalStr, bool, type ActionState } from "@/lib/action-utils";
import { audit, diff } from "@/server/audit";
import { AuditCategory, BranchType, RoleName } from "@/generated/prisma/enums";

const MIN_PASSWORD_LENGTH = 10;

function parseUser(formData: FormData) {
  const name = str(formData, "name");
  const email = str(formData, "email").toLowerCase();
  const role = str(formData, "role") as RoleName;

  if (name.length < 2) throw new AppError("Full name is required.");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new AppError("Enter a valid email address.");
  if (!Object.values(RoleName).includes(role)) throw new AppError("Choose a valid role.");

  return {
    name,
    email,
    role,
    phone: optionalStr(formData, "phone"),
    branchId: optionalStr(formData, "branchId"),
    isActive: bool(formData, "isActive"),
  };
}

export async function createUser(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(async () => {
    const actor = await authorize("admin.users");
    const data = parseUser(formData);
    const password = str(formData, "password");

    if (password.length < MIN_PASSWORD_LENGTH) {
      throw new AppError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
    }
    // Branch-bound roles must sit at a location; only SUPER_ADMIN sees them all.
    if (!data.branchId && data.role !== RoleName.SUPER_ADMIN) {
      throw new AppError("Assign this user to a branch. Only Super Admins work across all branches.");
    }

    const user = await db.user.create({
      data: { ...data, passwordHash: await bcrypt.hash(password, 12) },
    });

    await audit(actor, {
      category: AuditCategory.ADMIN,
      action: "USER_CREATED",
      entityType: "User",
      entityId: user.id,
      detail: `${data.name} <${data.email}> as ${data.role}`,
      metadata: { role: data.role, branchId: data.branchId, isActive: data.isActive },
    });

    revalidatePath("/admin/users");
    return { success: `${data.name} can now sign in.` };
  });
}

export async function updateUser(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(async () => {
    const actor = await authorize("admin.users");
    const id = str(formData, "id");
    if (!id) throw new AppError("Missing user id.");

    const before = await db.user.findUnique({ where: { id } });
    if (!before) throw new AppError("User not found.");

    const data = parseUser(formData);
    if (!data.branchId && data.role !== RoleName.SUPER_ADMIN) {
      throw new AppError("Assign this user to a branch. Only Super Admins work across all branches.");
    }

    // Don't let an admin lock everyone out by demoting or disabling the last one.
    if (before.role === RoleName.SUPER_ADMIN && (data.role !== RoleName.SUPER_ADMIN || !data.isActive)) {
      const remaining = await db.user.count({
        where: { role: RoleName.SUPER_ADMIN, isActive: true, id: { not: id } },
      });
      if (remaining === 0) {
        throw new AppError("This is the last active Super Admin — promote someone else first.");
      }
    }

    await db.user.update({ where: { id }, data });

    await audit(actor, {
      category: AuditCategory.ADMIN,
      action: "USER_UPDATED",
      entityType: "User",
      entityId: id,
      detail: `${data.name} <${data.email}>`,
      metadata: diff(
        before as unknown as Record<string, unknown>,
        data as unknown as Record<string, unknown>,
        ["name", "email", "phone", "role", "branchId", "isActive"],
      ),
    });

    revalidatePath("/admin/users");
    return { success: "User updated." };
  });
}

export async function resetUserPassword(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runAction(async () => {
    const actor = await authorize("admin.users");
    const id = str(formData, "id");
    const password = str(formData, "password");

    if (!id) throw new AppError("Missing user id.");
    if (password.length < MIN_PASSWORD_LENGTH) {
      throw new AppError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
    }

    const user = await db.user.findUnique({ where: { id } });
    if (!user) throw new AppError("User not found.");

    await db.user.update({
      where: { id },
      data: { passwordHash: await bcrypt.hash(password, 12) },
    });

    // The new password itself is never recorded — only that a reset happened.
    await audit(actor, {
      category: AuditCategory.ADMIN,
      action: "USER_PASSWORD_RESET",
      entityType: "User",
      entityId: id,
      detail: `Password reset for ${user.name} <${user.email}>`,
    });

    revalidatePath("/admin/users");
    return { success: `Password reset for ${user.name}. Share it securely and ask them to change it.` };
  });
}

// ------------------------------------------------------------
// Business location
//
// Single-site pharmacy: the location record is edited, never created from the
// UI. `Branch` stays a schema dimension so a second site remains possible.
// ------------------------------------------------------------

function parseBranch(formData: FormData) {
  const name = str(formData, "name");
  const code = str(formData, "code").toUpperCase();
  const type = str(formData, "type") as BranchType;

  if (name.length < 2) throw new AppError("Branch name is required.");
  if (!/^[A-Z0-9]{2,6}$/.test(code)) {
    throw new AppError("Branch code must be 2–6 letters or digits (used in document numbers).");
  }
  if (!Object.values(BranchType).includes(type)) throw new AppError("Choose a branch type.");

  return {
    name,
    code,
    type,
    address: optionalStr(formData, "address"),
    phone: optionalStr(formData, "phone"),
    isActive: bool(formData, "isActive"),
  };
}

export async function updateBranch(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(async () => {
    const actor = await authorize("admin.branches");
    const id = str(formData, "id");
    if (!id) throw new AppError("Missing branch id.");

    const before = await db.branch.findUnique({ where: { id } });
    if (!before) throw new AppError("Branch not found.");

    const data = parseBranch(formData);

    await db.branch.update({ where: { id }, data });

    await audit(actor, {
      category: AuditCategory.ADMIN,
      action: "BRANCH_UPDATED",
      entityType: "Branch",
      entityId: id,
      detail: data.name,
      metadata: diff(
        before as unknown as Record<string, unknown>,
        data as unknown as Record<string, unknown>,
        ["name", "code", "type", "address", "phone", "isActive"],
      ),
    });

    revalidatePath("/admin/branches");
    return { success: "Branch updated." };
  });
}
