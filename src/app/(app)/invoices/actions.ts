"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { authorize, AppError } from "@/lib/auth-helpers";
import { runAction, str, optionalStr, type ActionState } from "@/lib/action-utils";
import { auditTx } from "@/server/audit";
import { AuditCategory, InvoiceStatus, PaymentMethod } from "@/generated/prisma/enums";
import { round2, toNumber, formatMoney } from "@/lib/money";

/**
 * Payments against a wholesale invoice. Partial payments are allowed
 * (architecture section 5.2); the invoice status is derived from the running
 * total rather than set by hand.
 */
export async function recordInvoicePayment(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  return runAction(async () => {
    const user = await authorize("payment.record");

    const invoiceId = str(formData, "invoiceId");
    const amount = round2(Number(formData.get("amount") ?? 0));
    const method = str(formData, "method") as PaymentMethod;
    const reference = optionalStr(formData, "reference");

    if (!invoiceId) throw new AppError("Missing invoice.");
    if (amount <= 0) throw new AppError("Enter a payment amount greater than zero.");
    if (!Object.values(PaymentMethod).includes(method)) {
      throw new AppError("Choose a valid payment method.");
    }
    if (method !== PaymentMethod.CASH && !reference) {
      throw new AppError("Card, mobile-money and credit payments need a reference.");
    }

    await db.$transaction(async (tx) => {
      const invoice = await tx.invoice.findUnique({
        where: { id: invoiceId },
        include: { order: { select: { orderNumber: true, clientId: true, branchId: true } } },
      });
      if (!invoice) throw new AppError("Invoice not found.");
      if (invoice.status === InvoiceStatus.CANCELLED) {
        throw new AppError("This invoice has been cancelled.");
      }

      const balance = round2(toNumber(invoice.totalAmount) - toNumber(invoice.amountPaid));
      if (balance <= 0) throw new AppError("This invoice is already settled.");
      if (amount > balance + 0.001) {
        throw new AppError(
          `Payment of ${formatMoney(amount)} exceeds the outstanding balance of ${formatMoney(balance)}.`,
        );
      }

      await tx.invoicePayment.create({
        data: { invoiceId, amount, method, reference, userId: user.id },
      });

      const amountPaid = round2(toNumber(invoice.amountPaid) + amount);
      const settled = amountPaid + 0.001 >= toNumber(invoice.totalAmount);
      const overdue = !settled && invoice.dueDate < new Date();

      await tx.invoice.update({
        where: { id: invoiceId },
        data: {
          amountPaid,
          status: settled
            ? InvoiceStatus.PAID
            : overdue
              ? InvoiceStatus.OVERDUE
              : InvoiceStatus.PARTIALLY_PAID,
        },
      });

      await auditTx(tx, user, {
        category: AuditCategory.FINANCE,
        action: settled ? "INVOICE_SETTLED" : "INVOICE_PAYMENT_RECORDED",
        entityType: "Invoice",
        entityId: invoiceId,
        branchId: invoice.order.branchId,
        detail: `${invoice.invoiceNumber}: ${formatMoney(amount)} by ${method}${
          reference ? ` (${reference})` : ""
        }`,
        metadata: {
          invoiceNumber: invoice.invoiceNumber,
          orderNumber: invoice.order.orderNumber,
          clientId: invoice.order.clientId,
          amount,
          method,
          reference,
          amountPaidAfter: amountPaid,
          balanceAfter: round2(toNumber(invoice.totalAmount) - amountPaid),
        },
      });
    });

    revalidatePath("/invoices");
    revalidatePath(`/invoices/${invoiceId}`);
    return { success: `Payment of ${formatMoney(amount)} recorded.` };
  });
}

/** Cancel an invoice (credit note style — the order stays for the record). */
export async function cancelInvoice(formData: FormData): Promise<void> {
  const user = await authorize("invoice.manage");
  const id = str(formData, "id");
  const reason = str(formData, "reason") || "Cancelled by finance";

  await db.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUnique({
      where: { id },
      include: { order: { select: { orderNumber: true, branchId: true } } },
    });
    if (!invoice) throw new AppError("Invoice not found.");
    if (invoice.status === InvoiceStatus.PAID) {
      throw new AppError("A settled invoice cannot be cancelled — raise a refund instead.");
    }
    if (toNumber(invoice.amountPaid) > 0) {
      throw new AppError("This invoice has payments against it and cannot be cancelled.");
    }

    await tx.invoice.update({ where: { id }, data: { status: InvoiceStatus.CANCELLED } });

    await auditTx(tx, user, {
      category: AuditCategory.FINANCE,
      action: "INVOICE_CANCELLED",
      entityType: "Invoice",
      entityId: id,
      branchId: invoice.order.branchId,
      detail: `${invoice.invoiceNumber} (${invoice.order.orderNumber}) — ${reason}`,
      metadata: { reason },
    });
  });

  revalidatePath("/invoices");
  revalidatePath(`/invoices/${id}`);
}

/**
 * Sweep unpaid invoices whose due date has passed into OVERDUE. Safe to run
 * repeatedly; the invoices page calls it so the aging report stays honest
 * without a scheduled job.
 */
export async function refreshOverdueInvoices(): Promise<number> {
  const result = await db.invoice.updateMany({
    where: {
      dueDate: { lt: new Date() },
      status: { in: [InvoiceStatus.UNPAID, InvoiceStatus.PARTIALLY_PAID] },
    },
    data: { status: InvoiceStatus.OVERDUE },
  });
  return result.count;
}
