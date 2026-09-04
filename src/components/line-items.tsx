"use client";

import { useMemo, useState } from "react";
import { Button, Input, Select, Table, Td, Th, Badge } from "@/components/ui";
import { CURRENCY, formatAmount, round2 } from "@/lib/money";

export type LineProduct = {
  id: string;
  label: string;
  sublabel?: string;
  price: number;
  unitOfMeasure: string;
  isControlled?: boolean;
  /** On-hand at the relevant location; omitted when stock is not relevant (POs). */
  available?: number;
};

type Line = {
  key: string;
  productId: string;
  quantity: number;
  price: number;
};

let counter = 0;
const nextKey = () => `line-${counter++}`;

/**
 * Editable order lines shared by purchase orders and wholesale orders.
 * Serialises to `<prefix>[i][productId] | [quantity] | [<priceField>]`, which
 * `rows()` in action-utils parses back out.
 */
export function LineItemsEditor({
  products,
  prefix = "items",
  priceField,
  priceLabel,
  checkAvailability = false,
  emptyHint,
}: {
  products: LineProduct[];
  prefix?: string;
  priceField: "unitCost" | "unitPrice";
  priceLabel: string;
  checkAvailability?: boolean;
  emptyHint?: string;
}) {
  const [lines, setLines] = useState<Line[]>([]);
  const [pick, setPick] = useState("");

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  function addLine(productId: string) {
    if (!productId) return;
    const product = byId.get(productId);
    if (!product) return;

    setLines((current) => {
      const existing = current.findIndex((line) => line.productId === productId);
      if (existing >= 0) {
        const next = [...current];
        next[existing] = { ...next[existing], quantity: next[existing].quantity + 1 };
        return next;
      }
      return [...current, { key: nextKey(), productId, quantity: 1, price: product.price }];
    });
    setPick("");
  }

  function update(key: string, patch: Partial<Line>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function remove(key: string) {
    setLines((current) => current.filter((line) => line.key !== key));
  }

  const total = round2(lines.reduce((sum, line) => sum + line.quantity * line.price, 0));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <label className="flex min-w-64 flex-1 flex-col gap-1">
          <span className="text-xs font-medium text-ink-soft">Add product</span>
          <Select
            value={pick}
            onChange={(event) => addLine(event.target.value)}
            aria-label="Add product to order"
          >
            <option value="">Search the catalog…</option>
            {products.map((product) => (
              <option key={product.id} value={product.id}>
                {product.label}
                {product.sublabel ? ` — ${product.sublabel}` : ""}
                {checkAvailability && product.available !== undefined
                  ? ` (${product.available} on hand)`
                  : ""}
              </option>
            ))}
          </Select>
        </label>
      </div>

      {lines.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line-strong px-4 py-8 text-center text-sm text-ink-soft">
          {emptyHint ?? "No lines yet. Pick a product above to start."}
        </p>
      ) : (
        <div className="rounded-lg border border-line">
          <Table>
            <thead>
              <tr>
                <Th>Product</Th>
                <Th className="w-28 text-right">Quantity</Th>
                <Th className="w-32 text-right">
                  {priceLabel} ({CURRENCY})
                </Th>
                <Th className="w-32 text-right">Line total</Th>
                <Th className="w-16" />
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => {
                const product = byId.get(line.productId);
                const short =
                  checkAvailability &&
                  product?.available !== undefined &&
                  line.quantity > product.available;

                return (
                  <tr key={line.key}>
                    <Td>
                      <input
                        type="hidden"
                        name={`${prefix}[${index}][productId]`}
                        value={line.productId}
                      />
                      <span className="font-medium">{product?.label}</span>
                      <span className="block text-xs text-ink-soft">
                        {product?.sublabel}
                        {product?.unitOfMeasure ? ` · per ${product.unitOfMeasure}` : ""}
                      </span>
                      <span className="mt-1 flex gap-1">
                        {product?.isControlled ? <Badge tone="danger">Controlled</Badge> : null}
                        {short ? (
                          <Badge tone="danger">Only {product?.available} on hand</Badge>
                        ) : null}
                      </span>
                    </Td>
                    <Td className="text-right">
                      <Input
                        type="number"
                        min="1"
                        step="1"
                        className="numeric h-8 text-right"
                        name={`${prefix}[${index}][quantity]`}
                        value={line.quantity}
                        onChange={(event) =>
                          update(line.key, {
                            quantity: Math.max(1, Math.trunc(Number(event.target.value) || 1)),
                          })
                        }
                      />
                    </Td>
                    <Td className="text-right">
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        className="numeric h-8 text-right"
                        name={`${prefix}[${index}][${priceField}]`}
                        value={line.price}
                        onChange={(event) =>
                          update(line.key, { price: Math.max(0, Number(event.target.value) || 0) })
                        }
                      />
                    </Td>
                    <Td className="numeric text-right font-medium">
                      {formatAmount(round2(line.quantity * line.price))}
                    </Td>
                    <Td className="text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => remove(line.key)}
                        aria-label="Remove line"
                      >
                        Remove
                      </Button>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <Td colSpan={3} className="text-right text-sm font-medium text-ink-soft">
                  Order total
                </Td>
                <Td className="numeric text-right text-base font-semibold">
                  {formatAmount(total)}
                </Td>
                <Td />
              </tr>
            </tfoot>
          </Table>
        </div>
      )}
    </div>
  );
}
