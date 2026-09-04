"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/db";
import { authorize, AppError } from "@/lib/auth-helpers";
import { runAction, type ActionState } from "@/lib/action-utils";
import { DosageForm } from "@/generated/prisma/enums";
import { toNumber, round2 } from "@/lib/money";
import { audit, auditTx, diff } from "@/server/audit";
import { AuditCategory } from "@/generated/prisma/enums";

const productSchema = z.object({
  sku: z.string().min(2, "SKU must be at least 2 characters").max(40),
  barcode: z.string().max(64).optional().nullable(),
  genericName: z.string().min(2, "Generic name is required"),
  brandName: z.string().max(120).optional().nullable(),
  categoryId: z.string().min(1, "Choose a category"),
  dosageForm: z.enum(
    Object.values(DosageForm) as [DosageForm, ...DosageForm[]],
  ),
  strength: z.string().max(60).optional().nullable(),
  unitOfMeasure: z.string().min(1, "Unit of measure is required").max(40),
  isControlled: z.boolean(),
  reorderLevel: z.number().int().min(0, "Reorder level cannot be negative"),
  retailPrice: z.number().min(0, "Retail price cannot be negative"),
  wholesalePrice: z.number().min(0, "Wholesale price cannot be negative"),
  isActive: z.boolean(),
});

function parse(formData: FormData) {
  const raw = {
    sku: String(formData.get("sku") ?? "").trim().toUpperCase(),
    barcode: String(formData.get("barcode") ?? "").trim() || null,
    genericName: String(formData.get("genericName") ?? "").trim(),
    brandName: String(formData.get("brandName") ?? "").trim() || null,
    categoryId: String(formData.get("categoryId") ?? ""),
    dosageForm: String(formData.get("dosageForm") ?? "") as DosageForm,
    strength: String(formData.get("strength") ?? "").trim() || null,
    unitOfMeasure: String(formData.get("unitOfMeasure") ?? "").trim(),
    isControlled: formData.get("isControlled") === "on",
    reorderLevel: Number(formData.get("reorderLevel") ?? 0),
    retailPrice: round2(Number(formData.get("retailPrice") ?? 0)),
    wholesalePrice: round2(Number(formData.get("wholesalePrice") ?? 0)),
    isActive: formData.get("isActive") !== null ? formData.get("isActive") === "on" : true,
  };
  return productSchema.parse(raw);
}

export async function createProduct(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let newId: string | null = null;

  const result = await runAction(async () => {
    const user = await authorize("product.manage");
    const data = parse(formData);

    const product = await db.$transaction(async (tx) => {
      const created = await tx.product.create({ data });
      await tx.priceHistory.create({
        data: {
          productId: created.id,
          retailPrice: created.retailPrice,
          wholesalePrice: created.wholesalePrice,
          changedByUserId: user.id,
          note: "Initial price",
        },
      });
      await auditTx(tx, user, {
        category: AuditCategory.CATALOG,
        action: "PRODUCT_CREATED",
        entityType: "Product",
        entityId: created.id,
        detail: `${created.genericName} (${created.sku})`,
        metadata: {
          sku: created.sku,
          retailPrice: data.retailPrice,
          wholesalePrice: data.wholesalePrice,
          isControlled: data.isControlled,
        },
      });
      return created;
    });

    newId = product.id;
  });

  if (result.error) return result;
  revalidatePath("/products");
  redirect(`/products/${newId}`);
}

export async function updateProduct(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(async () => {
    const user = await authorize("product.manage");
    const id = String(formData.get("id") ?? "");
    if (!id) throw new AppError("Missing product id.");

    const existing = await db.product.findUnique({ where: { id } });
    if (!existing) throw new AppError("Product not found.");

    const data = parse(formData);

    const priceChanged =
      toNumber(existing.retailPrice) !== data.retailPrice ||
      toNumber(existing.wholesalePrice) !== data.wholesalePrice;

    if (priceChanged) {
      // Price changes are a separate, more privileged action (section 3.6).
      await authorize("product.price");
    }

    const changes = diff(
      existing as unknown as Record<string, unknown>,
      data as unknown as Record<string, unknown>,
      [
        "sku",
        "barcode",
        "genericName",
        "brandName",
        "categoryId",
        "dosageForm",
        "strength",
        "unitOfMeasure",
        "isControlled",
        "reorderLevel",
        "retailPrice",
        "wholesalePrice",
        "isActive",
      ],
    );

    await db.$transaction(async (tx) => {
      await tx.product.update({ where: { id }, data });

      await auditTx(tx, user, {
        category: AuditCategory.CATALOG,
        action: "PRODUCT_UPDATED",
        entityType: "Product",
        entityId: id,
        detail: `${data.genericName} (${data.sku})`,
        metadata: changes,
      });

      if (priceChanged) {
        await tx.priceHistory.create({
          data: {
            productId: id,
            retailPrice: data.retailPrice,
            wholesalePrice: data.wholesalePrice,
            changedByUserId: user.id,
            note: String(formData.get("priceNote") ?? "").trim() || null,
          },
        });
        await auditTx(tx, user, {
          category: AuditCategory.CATALOG,
          action: "PRODUCT_PRICE_CHANGED",
          entityType: "Product",
          entityId: id,
          detail:
            `retail ${toNumber(existing.retailPrice)} -> ${data.retailPrice}; ` +
            `wholesale ${toNumber(existing.wholesalePrice)} -> ${data.wholesalePrice}`,
          metadata: {
            retailPrice: { from: toNumber(existing.retailPrice), to: data.retailPrice },
            wholesalePrice: { from: toNumber(existing.wholesalePrice), to: data.wholesalePrice },
            note: String(formData.get("priceNote") ?? "").trim() || null,
          },
        });
      }
    });

    revalidatePath("/products");
    revalidatePath(`/products/${id}`);
    return { success: priceChanged ? "Product and price list updated." : "Product updated." };
  });
}

export async function createCategory(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(async () => {
    const user = await authorize("product.manage");
    const name = String(formData.get("name") ?? "").trim();
    if (name.length < 2) throw new AppError("Category name is too short.");

    const category = await db.productCategory.create({ data: { name } });
    await audit(user, {
      category: AuditCategory.CATALOG,
      action: "CATEGORY_CREATED",
      entityType: "ProductCategory",
      entityId: category.id,
      detail: name,
    });
    revalidatePath("/products/categories");
    revalidatePath("/products");
    return { success: `Category "${name}" added.` };
  });
}

export async function renameCategory(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(async () => {
    const user = await authorize("product.manage");
    const id = String(formData.get("id") ?? "");
    const name = String(formData.get("name") ?? "").trim();
    if (!id || name.length < 2) throw new AppError("Provide a valid category name.");

    const before = await db.productCategory.findUnique({ where: { id } });
    await db.productCategory.update({ where: { id }, data: { name } });
    await audit(user, {
      category: AuditCategory.CATALOG,
      action: "CATEGORY_RENAMED",
      entityType: "ProductCategory",
      entityId: id,
      detail: `${before?.name ?? "?"} -> ${name}`,
    });
    revalidatePath("/products/categories");
    return { success: "Category renamed." };
  });
}

export async function deleteCategory(formData: FormData): Promise<void> {
  const user = await authorize("product.manage");
  const id = String(formData.get("id") ?? "");
  const count = await db.product.count({ where: { categoryId: id } });
  if (count > 0) {
    // Categories in use stay put; the UI shows the product count.
    redirect("/products/categories?error=in-use");
  }
  const before = await db.productCategory.findUnique({ where: { id } });
  await db.productCategory.delete({ where: { id } });
  await audit(user, {
    category: AuditCategory.CATALOG,
    action: "CATEGORY_DELETED",
    entityType: "ProductCategory",
    entityId: id,
    detail: before?.name ?? id,
  });
  revalidatePath("/products/categories");
}
