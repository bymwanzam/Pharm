"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { authorize, AppError } from "@/lib/auth-helpers";
import { runAction, str, optionalStr, bool, type ActionState } from "@/lib/action-utils";
import { audit, diff } from "@/server/audit";
import { AuditCategory } from "@/generated/prisma/enums";
import { round2, toNumber } from "@/lib/money";

function parse(formData: FormData) {
  const businessName = str(formData, "businessName");
  const phone = str(formData, "phone");
  if (businessName.length < 2) throw new AppError("Business name is required.");
  if (phone.length < 5) throw new AppError("A contact phone number is required.");

  const creditLimit = round2(Number(formData.get("creditLimit") ?? 0));
  if (creditLimit < 0) throw new AppError("Credit limit cannot be negative.");

  return {
    businessName,
    phone,
    contactPerson: optionalStr(formData, "contactPerson"),
    email: optionalStr(formData, "email"),
    address: optionalStr(formData, "address"),
    paymentTerms: optionalStr(formData, "paymentTerms"),
    creditLimit,
    isActive: bool(formData, "isActive"),
  };
}

export async function createClient(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(async () => {
    const user = await authorize("client.manage");
    const data = parse(formData);

    // Setting a credit limit above zero is a finance decision.
    if (data.creditLimit > 0) await authorize("client.credit");

    const client = await db.businessClient.create({ data });
    await audit(user, {
      category: AuditCategory.WHOLESALE,
      action: "CLIENT_CREATED",
      entityType: "BusinessClient",
      entityId: client.id,
      detail: `${data.businessName} — limit ${data.creditLimit}, terms ${data.paymentTerms ?? "n/a"}`,
      metadata: { creditLimit: data.creditLimit, paymentTerms: data.paymentTerms },
    });
    revalidatePath("/clients");
    return { success: `${data.businessName} added.` };
  });
}

export async function updateClient(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(async () => {
    const user = await authorize("client.manage");
    const id = str(formData, "id");
    if (!id) throw new AppError("Missing client id.");

    const before = await db.businessClient.findUnique({ where: { id } });
    if (!before) throw new AppError("Client not found.");

    const data = parse(formData);
    const limitChanged = toNumber(before.creditLimit) !== data.creditLimit;
    if (limitChanged) await authorize("client.credit");

    await db.businessClient.update({ where: { id }, data });

    await audit(user, {
      category: AuditCategory.WHOLESALE,
      action: limitChanged ? "CLIENT_CREDIT_LIMIT_CHANGED" : "CLIENT_UPDATED",
      entityType: "BusinessClient",
      entityId: id,
      detail: limitChanged
        ? `${data.businessName}: limit ${toNumber(before.creditLimit)} -> ${data.creditLimit}`
        : data.businessName,
      metadata: diff(
        before as unknown as Record<string, unknown>,
        data as unknown as Record<string, unknown>,
        [
          "businessName",
          "contactPerson",
          "phone",
          "email",
          "address",
          "paymentTerms",
          "creditLimit",
          "isActive",
        ],
      ),
    });

    revalidatePath("/clients");
    revalidatePath(`/clients/${id}`);
    return { success: limitChanged ? "Client and credit limit updated." : "Client updated." };
  });
}
