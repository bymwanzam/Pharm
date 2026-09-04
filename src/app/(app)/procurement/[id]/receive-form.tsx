"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/form";
import { Field, Input, Table, Td, Th, Textarea } from "@/components/ui";
import { CURRENCY } from "@/lib/money";
import { toDateInput } from "@/lib/format";
import { receiveGoods } from "../actions";

export type ReceiveLine = {
  itemId: string;
  productName: string;
  productMeta: string;
  outstanding: number;
  unitCost: number;
};

export function ReceiveGoodsForm({
  purchaseOrderId,
  branchName,
  lines,
}: {
  purchaseOrderId: string;
  branchName: string;
  lines: ReceiveLine[];
}) {
  // Default every line to its full outstanding quantity — the common case is a
  // complete delivery, and the receiver corrects the exceptions.
  const [quantities, setQuantities] = useState<Record<string, number>>(() =>
    Object.fromEntries(lines.map((line) => [line.itemId, line.outstanding])),
  );

  return (
    <ActionForm action={receiveGoods} className="flex flex-col gap-4">
      <input type="hidden" name="purchaseOrderId" value={purchaseOrderId} />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Received date" hint={`Stock will be added to ${branchName}`}>
          <Input type="date" name="receivedDate" defaultValue={toDateInput(new Date())} />
        </Field>
        <Field label="Delivery note reference">
          <Textarea name="notes" rows={1} placeholder="Supplier waybill / invoice number" />
        </Field>
      </div>

      <div className="rounded-lg border border-line">
        <Table>
          <thead>
            <tr>
              <Th>Product</Th>
              <Th className="w-24 text-right">Outstanding</Th>
              <Th className="w-28 text-right">Receiving</Th>
              <Th className="w-36">Batch number</Th>
              <Th className="w-40">Expiry date</Th>
              <Th className="w-28 text-right">Unit cost ({CURRENCY})</Th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => {
              const receiving = quantities[line.itemId] ?? 0;
              const required = receiving > 0;
              return (
                <tr key={line.itemId}>
                  <Td>
                    <input type="hidden" name={`lines[${index}][itemId]`} value={line.itemId} />
                    <span className="font-medium">{line.productName}</span>
                    <span className="block text-xs text-ink-soft">{line.productMeta}</span>
                  </Td>
                  <Td className="numeric text-right text-ink-soft">{line.outstanding}</Td>
                  <Td>
                    <Input
                      type="number"
                      min="0"
                      max={line.outstanding}
                      step="1"
                      className="numeric h-8 text-right"
                      name={`lines[${index}][quantity]`}
                      value={receiving}
                      onChange={(event) =>
                        setQuantities((current) => ({
                          ...current,
                          [line.itemId]: Math.max(
                            0,
                            Math.min(line.outstanding, Math.trunc(Number(event.target.value) || 0)),
                          ),
                        }))
                      }
                    />
                  </Td>
                  <Td>
                    <Input
                      className="h-8"
                      name={`lines[${index}][batchNumber]`}
                      required={required}
                      disabled={!required}
                      placeholder="e.g. B24A017"
                    />
                  </Td>
                  <Td>
                    <Input
                      type="date"
                      className="h-8"
                      name={`lines[${index}][expiryDate]`}
                      required={required}
                      disabled={!required}
                    />
                  </Td>
                  <Td>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      className="numeric h-8 text-right"
                      name={`lines[${index}][unitCost]`}
                      defaultValue={line.unitCost}
                      disabled={!required}
                    />
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </div>

      <div className="flex justify-end">
        <SubmitButton pendingLabel="Receiving…">Record receipt & add stock</SubmitButton>
      </div>
    </ActionForm>
  );
}
