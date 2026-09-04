"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { authorize, AppError } from "@/lib/auth-helpers";
import { runAction, str, optionalStr, type ActionState } from "@/lib/action-utils";
import { audit, diff } from "@/server/audit";
import { AuditCategory } from "@/generated/prisma/enums";

function parse(formData: FormData) {
  const name = optionalStr(formData, "name");
  const phone = optionalStr(formData, "phone");
  if (!name && !phone) throw new AppError("Enter at least a name or a phone number.");
  return {
    name,
    phone,
    email: optionalStr(formData, "email"),
    notes: optionalStr(formData, "notes"),
  };
}

export async function createCustomer(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(async () => {
    const user = await authorize("customer.manage");
    const data = parse(formData);
    const customer = await db.customer.create({ data });
    await audit(user, {
      category: AuditCategory.SALE,
      action: "CUSTOMER_CREATED",
      entityType: "Customer",
      entityId: customer.id,
      detail: data.name ?? data.phone ?? customer.id,
    });
    revalidatePath("/customers");
    return { success: "Customer added." };
  });
}

export async function updateCustomer(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(async () => {
    const user = await authorize("customer.manage");
    const id = str(formData, "id");
    if (!id) throw new AppError("Missing customer id.");

    const before = await db.customer.findUnique({ where: { id } });
    if (!before) throw new AppError("Customer not found.");
    const data = parse(formData);

    await db.customer.update({ where: { id }, data });
    await audit(user, {
      category: AuditCategory.SALE,
      action: "CUSTOMER_UPDATED",
      entityType: "Customer",
      entityId: id,
      detail: data.name ?? data.phone ?? id,
      metadata: diff(
        before as unknown as Record<string, unknown>,
        data as unknown as Record<string, unknown>,
        ["name", "phone", "email", "notes"],
      ),
    });
    revalidatePath("/customers");
    return { success: "Customer updated." };
  });
}
