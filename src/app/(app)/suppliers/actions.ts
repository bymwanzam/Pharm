"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { authorize, AppError } from "@/lib/auth-helpers";
import { runAction, str, optionalStr, bool, type ActionState } from "@/lib/action-utils";
import { audit, diff } from "@/server/audit";
import { AuditCategory } from "@/generated/prisma/enums";

function parse(formData: FormData) {
  const name = str(formData, "name");
  if (name.length < 2) throw new AppError("Supplier name is required.");
  return {
    name,
    contactPerson: optionalStr(formData, "contactPerson"),
    phone: optionalStr(formData, "phone"),
    email: optionalStr(formData, "email"),
    address: optionalStr(formData, "address"),
    paymentTerms: optionalStr(formData, "paymentTerms"),
    isActive: bool(formData, "isActive"),
  };
}

export async function createSupplier(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(async () => {
    const user = await authorize("supplier.manage");
    const data = parse(formData);
    const supplier = await db.supplier.create({ data });
    await audit(user, {
      category: AuditCategory.PROCUREMENT,
      action: "SUPPLIER_CREATED",
      entityType: "Supplier",
      entityId: supplier.id,
      detail: supplier.name,
      metadata: { paymentTerms: data.paymentTerms },
    });
    revalidatePath("/suppliers");
    return { success: `${supplier.name} added.` };
  });
}

export async function updateSupplier(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(async () => {
    const user = await authorize("supplier.manage");
    const id = str(formData, "id");
    if (!id) throw new AppError("Missing supplier id.");

    const before = await db.supplier.findUnique({ where: { id } });
    if (!before) throw new AppError("Supplier not found.");
    const data = parse(formData);

    await db.supplier.update({ where: { id }, data });
    await audit(user, {
      category: AuditCategory.PROCUREMENT,
      action: "SUPPLIER_UPDATED",
      entityType: "Supplier",
      entityId: id,
      detail: data.name,
      metadata: diff(
        before as unknown as Record<string, unknown>,
        data as unknown as Record<string, unknown>,
        ["name", "contactPerson", "phone", "email", "address", "paymentTerms", "isActive"],
      ),
    });
    revalidatePath("/suppliers");
    revalidatePath(`/suppliers/${id}`);
    return { success: "Supplier updated." };
  });
}
