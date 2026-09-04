"use client";

import { useMemo, useRef, useState } from "react";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Input,
  Select,
  Textarea,
  cn,
} from "@/components/ui";
import { CURRENCY, formatAmount, round2 } from "@/lib/money";
import { formatDate, daysUntil } from "@/lib/format";
import { FEFO_OVERRIDE_LABELS, FEFO_OVERRIDE_REASONS } from "@/lib/constants";
import { PaymentMethod } from "@/generated/prisma/enums";
import type { ActionState } from "@/lib/action-utils";
import { createSale } from "./actions";

export type PosBatch = {
  id: string;
  batchNumber: string;
  expiryDate: string;
  available: number;
};

export type PosProduct = {
  id: string;
  genericName: string;
  brandName: string | null;
  strength: string | null;
  sku: string;
  barcode: string | null;
  category: string;
  unitOfMeasure: string;
  price: number;
  isControlled: boolean;
  available: number;
  batches: PosBatch[];
};

type CartLine = {
  key: string;
  productId: string;
  quantity: number;
  batchId: string | null;
  overrideReason: string;
};

type PaymentLine = {
  key: string;
  method: PaymentMethod;
  amount: number;
  reference: string;
};

let seq = 0;
const key = () => `k${seq++}`;

const METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: "Cash",
  CARD: "Card",
  MOBILE_MONEY: "Mobile money",
  CREDIT: "Credit (account)",
};

export function PosTerminal({
  branchId,
  branchName,
  cashierName,
  products,
  customers,
  canDiscount,
  canApproveControlled,
}: {
  branchId: string;
  branchName: string;
  cashierName: string;
  products: PosProduct[];
  customers: Array<{ id: string; label: string; phone: string | null }>;
  canDiscount: boolean;
  canApproveControlled: boolean;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(createSale, {});

  const [query, setQuery] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState(0);
  const [payments, setPayments] = useState<PaymentLine[]>([
    { key: key(), method: PaymentMethod.CASH, amount: 0, reference: "" },
  ]);
  const [expandedLine, setExpandedLine] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return products.slice(0, 12);
    return products
      .filter((product) =>
        [product.genericName, product.brandName, product.sku, product.barcode, product.category]
          .filter(Boolean)
          .some((field) => field!.toLowerCase().includes(needle)),
      )
      .slice(0, 20);
  }, [products, query]);

  function addToCart(product: PosProduct) {
    setCart((current) => {
      const index = current.findIndex(
        (line) => line.productId === product.id && line.batchId === null,
      );
      if (index >= 0) {
        const next = [...current];
        next[index] = { ...next[index], quantity: next[index].quantity + 1 };
        return next;
      }
      return [
        ...current,
        { key: key(), productId: product.id, quantity: 1, batchId: null, overrideReason: "" },
      ];
    });
    setQuery("");
    searchRef.current?.focus();
  }

  /** Barcode scanners type fast then press Enter — treat an exact match as a scan. */
  function onSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const needle = query.trim().toLowerCase();
    if (!needle) return;
    const exact = products.find(
      (product) =>
        product.barcode?.toLowerCase() === needle || product.sku.toLowerCase() === needle,
    );
    const target = exact ?? results[0];
    if (target) addToCart(target);
  }

  function updateLine(lineKey: string, patch: Partial<CartLine>) {
    setCart((current) =>
      current.map((line) => (line.key === lineKey ? { ...line, ...patch } : line)),
    );
  }

  const subtotal = round2(
    cart.reduce((total, line) => total + line.quantity * (byId.get(line.productId)?.price ?? 0), 0),
  );
  const appliedDiscount = Math.min(Math.max(0, discount), subtotal);
  const total = round2(subtotal - appliedDiscount);
  const paid = round2(payments.reduce((sum, payment) => sum + payment.amount, 0));
  const change = round2(Math.max(0, paid - total));
  const shortfall = round2(Math.max(0, total - paid));

  const controlledInCart = cart
    .map((line) => byId.get(line.productId))
    .filter((product): product is PosProduct => Boolean(product?.isControlled));
  const blockedByControlled = controlledInCart.length > 0 && !canApproveControlled;

  const overSold = cart.filter((line) => {
    const product = byId.get(line.productId);
    if (!product) return false;
    if (line.batchId) {
      const batch = product.batches.find((candidate) => candidate.id === line.batchId);
      return !batch || line.quantity > batch.available;
    }
    return line.quantity > product.available;
  });

  const missingReason = cart.some((line) => line.batchId && !line.overrideReason);

  const canSubmit =
    cart.length > 0 &&
    !blockedByControlled &&
    overSold.length === 0 &&
    !missingReason &&
    shortfall === 0;

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="branchId" value={branchId} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">Point of Sale</h1>
          <p className="mt-0.5 text-sm text-ink-soft">
            {branchName} · {cashierName}
          </p>
        </div>
        <Badge tone="brand">FEFO batch selection is automatic</Badge>
      </div>

      {state.error ? <Alert tone="danger">{state.error}</Alert> : null}

      {blockedByControlled ? (
        <Alert tone="warn" title="Pharmacist sign-off required">
          {controlledInCart.map((product) => product.genericName).join(", ")}{" "}
          {controlledInCart.length === 1 ? "is a" : "are"} controlled{" "}
          {controlledInCart.length === 1 ? "substance" : "substances"}. A pharmacist must sign in to
          complete this sale.
        </Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        {/* ---------------- Catalog + cart ---------------- */}
        <div className="flex flex-col gap-4">
          <Card title="Find product" bodyClassName="p-3">
            <Input
              ref={searchRef}
              value={query}
              autoFocus
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={onSearchKeyDown}
              placeholder="Scan barcode, or type a generic/brand name…"
              className="h-10"
              aria-label="Product search"
            />

            <div className="mt-3 grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
              {results.length === 0 ? (
                <p className="col-span-full py-4 text-center text-sm text-ink-soft">
                  Nothing in stock matches “{query}”.
                </p>
              ) : (
                results.map((product) => (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => addToCart(product)}
                    className="rounded-lg border border-line bg-surface p-2.5 text-left transition-colors hover:border-brand hover:bg-brand-soft"
                  >
                    <span className="block truncate text-sm font-medium text-ink">
                      {product.genericName}
                    </span>
                    <span className="block truncate text-xs text-ink-soft">
                      {[product.brandName, product.strength].filter(Boolean).join(" · ") ||
                        product.category}
                    </span>
                    <span className="mt-1 flex items-center justify-between gap-2">
                      <span className="numeric text-sm font-semibold text-brand-strong">
                        {formatAmount(product.price)}
                      </span>
                      <span
                        className={cn(
                          "numeric text-xs",
                          product.available <= 5 ? "text-warn" : "text-ink-faint",
                        )}
                      >
                        {product.available} left
                      </span>
                    </span>
                    {product.isControlled ? (
                      <span className="mt-1 block">
                        <Badge tone="danger">Controlled</Badge>
                      </span>
                    ) : null}
                  </button>
                ))
              )}
            </div>
          </Card>

          <Card title={`Cart (${cart.length} ${cart.length === 1 ? "line" : "lines"})`} bodyClassName="p-0">
            {cart.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-ink-soft">
                Scan or select a product to start a sale.
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {cart.map((line, index) => {
                  const product = byId.get(line.productId)!;
                  const chosenBatch = line.batchId
                    ? product.batches.find((batch) => batch.id === line.batchId)
                    : null;
                  const isOver = overSold.includes(line);

                  return (
                    <li key={line.key} className="p-3">
                      <input
                        type="hidden"
                        name={`items[${index}][productId]`}
                        value={line.productId}
                      />
                      {line.batchId ? (
                        <>
                          <input type="hidden" name={`items[${index}][batchId]`} value={line.batchId} />
                          <input
                            type="hidden"
                            name={`items[${index}][overrideReason]`}
                            value={line.overrideReason}
                          />
                        </>
                      ) : null}

                      <div className="flex flex-wrap items-start gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-ink">
                            {product.genericName}
                          </p>
                          <p className="truncate text-xs text-ink-soft">
                            {[product.brandName, product.strength].filter(Boolean).join(" · ")} ·{" "}
                            {formatAmount(product.price)} / {product.unitOfMeasure}
                          </p>
                          <p className="mt-1 flex flex-wrap gap-1">
                            {product.isControlled ? <Badge tone="danger">Controlled</Badge> : null}
                            {chosenBatch ? (
                              <Badge tone="warn">
                                Manual batch {chosenBatch.batchNumber}
                              </Badge>
                            ) : (
                              <Badge tone="neutral">FEFO</Badge>
                            )}
                            {isOver ? (
                              <Badge tone="danger">Only {chosenBatch?.available ?? product.available} available</Badge>
                            ) : null}
                          </p>
                        </div>

                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            aria-label="Decrease quantity"
                            onClick={() =>
                              updateLine(line.key, { quantity: Math.max(1, line.quantity - 1) })
                            }
                          >
                            −
                          </Button>
                          <Input
                            type="number"
                            min="1"
                            step="1"
                            value={line.quantity}
                            aria-label={`Quantity of ${product.genericName}`}
                            onChange={(event) =>
                              updateLine(line.key, {
                                quantity: Math.max(1, Math.trunc(Number(event.target.value) || 1)),
                              })
                            }
                            name={`items[${index}][quantity]`}
                            className="numeric h-8 w-16 text-center"
                          />
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            aria-label="Increase quantity"
                            onClick={() => updateLine(line.key, { quantity: line.quantity + 1 })}
                          >
                            +
                          </Button>
                        </div>

                        <p className="numeric w-24 text-right text-sm font-semibold">
                          {formatAmount(round2(line.quantity * product.price))}
                        </p>

                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setCart((current) => current.filter((item) => item.key !== line.key))
                          }
                        >
                          Remove
                        </Button>
                      </div>

                      <div className="mt-2">
                        <button
                          type="button"
                          className="text-xs font-medium text-ink-faint underline-offset-2 hover:text-brand hover:underline"
                          onClick={() =>
                            setExpandedLine(expandedLine === line.key ? null : line.key)
                          }
                        >
                          {expandedLine === line.key ? "Hide batch options" : "Override batch (FEFO)"}
                        </button>

                        {expandedLine === line.key ? (
                          <div className="mt-2 grid gap-2 rounded-lg bg-canvas p-2.5 sm:grid-cols-2">
                            <Field label="Batch">
                              <Select
                                value={line.batchId ?? ""}
                                onChange={(event) =>
                                  updateLine(line.key, {
                                    batchId: event.target.value || null,
                                    overrideReason: event.target.value ? line.overrideReason : "",
                                  })
                                }
                                className="h-8 text-xs"
                              >
                                <option value="">Automatic (earliest expiry)</option>
                                {product.batches.map((batch) => (
                                  <option key={batch.id} value={batch.id}>
                                    {batch.batchNumber} · exp {formatDate(batch.expiryDate)} ·{" "}
                                    {batch.available} available
                                    {daysUntil(batch.expiryDate) <= 90 ? " · expiring soon" : ""}
                                  </option>
                                ))}
                              </Select>
                            </Field>
                            <Field
                              label="Override reason"
                              required={Boolean(line.batchId)}
                              error={
                                line.batchId && !line.overrideReason
                                  ? "A reason code is required"
                                  : undefined
                              }
                            >
                              <Select
                                value={line.overrideReason}
                                disabled={!line.batchId}
                                onChange={(event) =>
                                  updateLine(line.key, { overrideReason: event.target.value })
                                }
                                className="h-8 text-xs"
                              >
                                <option value="">Select a reason…</option>
                                {FEFO_OVERRIDE_REASONS.map((reason) => (
                                  <option key={reason} value={reason}>
                                    {FEFO_OVERRIDE_LABELS[reason]}
                                  </option>
                                ))}
                              </Select>
                            </Field>
                          </div>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        {/* ---------------- Totals + payment ---------------- */}
        <div className="flex flex-col gap-4">
          <Card title="Sale">
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-ink-soft">Subtotal</dt>
                <dd className="numeric font-medium">{formatAmount(subtotal)}</dd>
              </div>

              {canDiscount ? (
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-soft">Discount ({CURRENCY})</dt>
                  <dd>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      max={subtotal}
                      name="discountAmount"
                      value={discount}
                      onChange={(event) => setDiscount(Math.max(0, Number(event.target.value) || 0))}
                      className="numeric h-8 w-28 text-right"
                      aria-label="Discount amount"
                    />
                  </dd>
                </div>
              ) : null}

              <div className="flex justify-between border-t border-line pt-2 text-base">
                <dt className="font-semibold">Total due</dt>
                <dd className="numeric text-lg font-semibold text-brand-strong">
                  {CURRENCY} {formatAmount(total)}
                </dd>
              </div>
            </dl>
          </Card>

          <Card
            title="Payment"
            actions={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  setPayments((current) => [
                    ...current,
                    { key: key(), method: PaymentMethod.CASH, amount: 0, reference: "" },
                  ])
                }
              >
                Split
              </Button>
            }
          >
            <div className="flex flex-col gap-3">
              {payments.map((payment, index) => (
                <div key={payment.key} className="flex flex-col gap-2 rounded-lg bg-canvas p-2.5">
                  <div className="flex gap-2">
                    <Select
                      name={`payments[${index}][method]`}
                      value={payment.method}
                      onChange={(event) =>
                        setPayments((current) =>
                          current.map((item) =>
                            item.key === payment.key
                              ? { ...item, method: event.target.value as PaymentMethod }
                              : item,
                          ),
                        )
                      }
                      className="h-8 flex-1 text-xs"
                      aria-label="Payment method"
                    >
                      {Object.values(PaymentMethod)
                        .filter((method) => method !== PaymentMethod.CREDIT)
                        .map((method) => (
                          <option key={method} value={method}>
                            {METHOD_LABELS[method]}
                          </option>
                        ))}
                    </Select>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      name={`payments[${index}][amount]`}
                      value={payment.amount}
                      onChange={(event) =>
                        setPayments((current) =>
                          current.map((item) =>
                            item.key === payment.key
                              ? { ...item, amount: Math.max(0, Number(event.target.value) || 0) }
                              : item,
                          ),
                        )
                      }
                      className="numeric h-8 w-28 text-right"
                      aria-label="Amount tendered"
                    />
                    {payments.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setPayments((current) =>
                            current.filter((item) => item.key !== payment.key),
                          )
                        }
                      >
                        ×
                      </Button>
                    ) : null}
                  </div>

                  {payment.method !== PaymentMethod.CASH ? (
                    <Input
                      name={`payments[${index}][reference]`}
                      value={payment.reference}
                      onChange={(event) =>
                        setPayments((current) =>
                          current.map((item) =>
                            item.key === payment.key
                              ? { ...item, reference: event.target.value }
                              : item,
                          ),
                        )
                      }
                      placeholder="Transaction reference"
                      className="h-8 text-xs"
                      aria-label="Transaction reference"
                      required
                    />
                  ) : null}
                </div>
              ))}

              <button
                type="button"
                onClick={() =>
                  setPayments((current) =>
                    current.map((item, index) =>
                      index === 0 ? { ...item, amount: total } : { ...item, amount: 0 },
                    ),
                  )
                }
                className="self-start text-xs font-medium text-brand hover:underline"
              >
                Tender exact amount
              </button>

              <dl className="space-y-1.5 border-t border-line pt-3 text-sm">
                <div className="flex justify-between">
                  <dt className="text-ink-soft">Tendered</dt>
                  <dd className="numeric">{formatAmount(paid)}</dd>
                </div>
                {shortfall > 0 ? (
                  <div className="flex justify-between text-danger">
                    <dt>Still owing</dt>
                    <dd className="numeric font-semibold">{formatAmount(shortfall)}</dd>
                  </div>
                ) : (
                  <div className="flex justify-between">
                    <dt className="text-ink-soft">Change</dt>
                    <dd className="numeric font-semibold">{formatAmount(change)}</dd>
                  </div>
                )}
              </dl>
            </div>
          </Card>

          <Card title="Customer & notes">
            <div className="flex flex-col gap-3">
              <Field label="Customer" hint="Optional — walk-in sales can stay anonymous">
                <Select name="customerId" defaultValue="" className="h-8 text-xs">
                  <option value="">Walk-in customer</option>
                  {customers.map((customer) => (
                    <option key={customer.id} value={customer.id}>
                      {customer.label}
                      {customer.phone ? ` · ${customer.phone}` : ""}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Prescriber" hint="Entered manually for prescription items">
                <Input name="prescriber" className="h-8 text-xs" placeholder="e.g. Dr. A. Mensah" />
              </Field>
              <Field label="Notes">
                <Textarea name="notes" rows={2} className="text-xs" />
              </Field>
            </div>
          </Card>

          <CheckoutButton disabled={!canSubmit} total={total} />
        </div>
      </div>
    </form>
  );
}

function CheckoutButton({ disabled, total }: { disabled: boolean; total: number }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={disabled || pending} className="h-12 w-full text-base">
      {pending ? "Completing sale…" : `Complete sale · ${CURRENCY} ${formatAmount(total)}`}
    </Button>
  );
}
