"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { authorize, AppError, resolveBranchId } from "@/lib/auth-helpers";
import { runAction, str, type ActionState } from "@/lib/action-utils";
import { applyMovement } from "@/server/inventory";
import { auditTx } from "@/server/audit";
import { AuditCategory, StockMovementType } from "@/generated/prisma/enums";

const ADJUSTMENT_TYPES = [
  StockMovementType.ADJUSTMENT_LOSS,
  StockMovementType.ADJUSTMENT_GAIN,
  StockMovementType.EXPIRY_WRITE_OFF,
  StockMovementType.RETURN_IN,
] as const;

/**
 * Manual stock correction (damage, loss, expiry write-off, customer return).
 * Goes through the ledger like everything else, and always needs a reason.
 */
export async function adjustStock(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(async () => {
    const user = await authorize("inventory.adjust");

    const batchId = str(formData, "batchId");
    const branchId = resolveBranchId(user, str(formData, "branchId") || null);
    const type = str(formData, "type") as StockMovementType;
    const magnitude = Math.trunc(Number(formData.get("quantity") ?? 0));
    const reason = str(formData, "reason");

    if (!batchId) throw new AppError("Choose a batch to adjust.");
    if (!ADJUSTMENT_TYPES.includes(type as (typeof ADJUSTMENT_TYPES)[number])) {
      throw new AppError("Choose a valid adjustment type.");
    }
    if (!Number.isInteger(magnitude) || magnitude <= 0) {
      throw new AppError("Enter a whole quantity greater than zero.");
    }
    if (reason.length < 3) throw new AppError("A reason is required for every adjustment.");

    const outbound =
      type === StockMovementType.ADJUSTMENT_LOSS || type === StockMovementType.EXPIRY_WRITE_OFF;
    const signed = outbound ? -magnitude : magnitude;

    const batch = await db.batch.findUnique({
      where: { id: batchId },
      include: { product: { select: { genericName: true } } },
    });
    if (!batch) throw new AppError("Batch not found.");

    await db.$transaction(async (tx) => {
      await applyMovement(tx, {
        batchId,
        branchId,
        type,
        quantity: signed,
        userId: user.id,
        reason,
      });

      await auditTx(tx, user, {
        category: AuditCategory.INVENTORY,
        action: "STOCK_ADJUSTED",
        entityType: "Batch",
        entityId: batchId,
        branchId,
        detail: `${type} ${signed} of ${batch.product.genericName} #${batch.batchNumber} — ${reason}`,
        metadata: { type, quantity: signed, reason, batchNumber: batch.batchNumber },
      });
    });

    revalidatePath("/inventory");
    revalidatePath("/inventory/batches");
    revalidatePath("/inventory/movements");
    return { success: `Stock adjusted by ${signed}.` };
  });
}

/**
 * Stock transfer, step 1 (architecture section 5.4): stock leaves the source
 * branch immediately and sits "in transit" until the destination confirms.
 */
