export const EXPIRY_ALERT_DAYS = Number(process.env.EXPIRY_ALERT_DAYS ?? 90);

export const BUSINESS_NAME = process.env.NEXT_PUBLIC_BUSINESS_NAME || "Pharmacy";

/** Reasons a cashier may bypass FEFO (business rule, section 6). */
export const FEFO_OVERRIDE_REASONS = [
  "CUSTOMER_PREFERENCE",
  "DAMAGED_PACKAGING",
  "BATCH_RECALL_HOLD",
  "PHYSICAL_LOCATION",
] as const;

export type FefoOverrideReason = (typeof FEFO_OVERRIDE_REASONS)[number];

export const FEFO_OVERRIDE_LABELS: Record<FefoOverrideReason, string> = {
  CUSTOMER_PREFERENCE: "Customer preference",
  DAMAGED_PACKAGING: "Damaged packaging on earlier batch",
  BATCH_RECALL_HOLD: "Earlier batch on recall hold",
  PHYSICAL_LOCATION: "Earlier batch not physically accessible",
};

export const PAYMENT_TERM_OPTIONS = ["Prepaid", "Net 7", "Net 14", "Net 30", "Net 60"] as const;

/** Convert "Net 30" into a due date. Unknown/prepaid terms are due immediately. */
export function dueDateFromTerms(terms: string | null | undefined, from = new Date()): Date {
  const match = /net\s*(\d+)/i.exec(terms ?? "");
  const days = match ? Number(match[1]) : 0;
  const due = new Date(from);
  due.setDate(due.getDate() + days);
  return due;
}
