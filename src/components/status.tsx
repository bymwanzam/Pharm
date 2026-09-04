import { Badge } from "@/components/ui";
import { titleCase } from "@/lib/format";
import type {
  InvoiceStatus,
  PurchaseOrderStatus,
  StockMovementType,
  WholesaleOrderStatus,
} from "@/generated/prisma/enums";

type Tone = "neutral" | "brand" | "ok" | "warn" | "danger" | "info";

const PO_TONES: Record<PurchaseOrderStatus, Tone> = {
  DRAFT: "neutral",
  ORDERED: "info",
  PARTIALLY_RECEIVED: "warn",
  RECEIVED: "ok",
  CANCELLED: "danger",
};

const WO_TONES: Record<WholesaleOrderStatus, Tone> = {
  PENDING_APPROVAL: "warn",
  APPROVED: "info",
  PICKED: "info",
  DISPATCHED: "brand",
  DELIVERED: "ok",
  CANCELLED: "danger",
};

const INVOICE_TONES: Record<InvoiceStatus, Tone> = {
  UNPAID: "warn",
  PARTIALLY_PAID: "info",
  PAID: "ok",
  OVERDUE: "danger",
  CANCELLED: "neutral",
};

const MOVEMENT_TONES: Record<StockMovementType, Tone> = {
  PURCHASE_IN: "ok",
  SALE_OUT: "info",
  WHOLESALE_OUT: "info",
  TRANSFER_OUT: "neutral",
  TRANSFER_IN: "neutral",
  ADJUSTMENT_LOSS: "danger",
  ADJUSTMENT_GAIN: "ok",
  EXPIRY_WRITE_OFF: "danger",
  RETURN_IN: "brand",
};

export function PurchaseOrderStatusBadge({ status }: { status: PurchaseOrderStatus }) {
  return <Badge tone={PO_TONES[status]}>{titleCase(status)}</Badge>;
}

export function WholesaleStatusBadge({ status }: { status: WholesaleOrderStatus }) {
  return <Badge tone={WO_TONES[status]}>{titleCase(status)}</Badge>;
}

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  return <Badge tone={INVOICE_TONES[status]}>{titleCase(status)}</Badge>;
}

export function MovementTypeBadge({ type }: { type: StockMovementType }) {
  return <Badge tone={MOVEMENT_TONES[type]}>{titleCase(type)}</Badge>;
}

/** Expiry proximity, shared by the batch tables and the expiry report. */
export function ExpiryBadge({ days }: { days: number }) {
  if (days < 0) return <Badge tone="danger">Expired {Math.abs(days)}d ago</Badge>;
  if (days <= 30) return <Badge tone="danger">{days}d left</Badge>;
  if (days <= 90) return <Badge tone="warn">{days}d left</Badge>;
  return <Badge tone="neutral">{days}d left</Badge>;
}
