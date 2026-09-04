"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/form";
import { Alert, Card, Checkbox, Field, Input, Select, Textarea } from "@/components/ui";
import { LineItemsEditor, type LineProduct } from "@/components/line-items";
import { CURRENCY, formatAmount } from "@/lib/money";
import { titleCase } from "@/lib/format";
import { createWholesaleOrder } from "../actions";

type ClientOption = {
  id: string;
  name: string;
  terms: string | null;
  creditLimit: number;
  available: number;
};

export function NewWholesaleOrderForm({
  clients,
  branches,
  products,
  lockedBranchId,
  defaultClientId,
  canOverrideCredit,
}: {
  clients: ClientOption[];
  branches: Array<{ id: string; name: string; type: string }>;
  products: LineProduct[];
  lockedBranchId: string | null;
  defaultClientId: string;
  canOverrideCredit: boolean;
}) {
  const [clientId, setClientId] = useState(defaultClientId);
  const selected = clients.find((client) => client.id === clientId);

  const branchOptions = lockedBranchId
    ? branches.filter((branch) => branch.id === lockedBranchId)
    : branches;

  return (
    <ActionForm action={createWholesaleOrder} className="flex flex-col gap-5">
      <Card title="Order header">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Business client" required>
            <Select
              name="clientId"
              required
              value={clientId}
              onChange={(event) => setClientId(event.target.value)}
            >
              <option value="" disabled>
                Select a client…
              </option>
              {clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                  {client.terms ? ` (${client.terms})` : ""}
                </option>
              ))}
            </Select>
          </Field>

          <Field
            label="Fulfil from"
            required
            hint={lockedBranchId ? "Fixed to your assigned location" : "Usually the warehouse"}
          >
            <Select
              name="branchId"
              required
              defaultValue={lockedBranchId ?? branchOptions[0]?.id ?? ""}
              disabled={Boolean(lockedBranchId)}
            >
              {branchOptions.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name} ({titleCase(branch.type)})
                </option>
              ))}
            </Select>
            {lockedBranchId ? <input type="hidden" name="branchId" value={lockedBranchId} /> : null}
          </Field>

          <Field label={`Order discount (${CURRENCY})`} hint="Applied to the order total">
            <Input
              name="discountAmount"
              type="number"
              min="0"
              step="0.01"
              defaultValue={0}
              className="numeric"
            />
          </Field>
        </div>

        {selected ? (
          <div className="mt-4">
            <Alert tone={selected.available <= 0 ? "danger" : "info"}>
              <span className="numeric">
                {selected.name} — credit limit {CURRENCY} {formatAmount(selected.creditLimit)},
                available {CURRENCY} {formatAmount(selected.available)}.
              </span>{" "}
              {selected.available <= 0
                ? "This account has no headroom; the order will need a manager override."
                : "An order above the available headroom is held for manager approval."}
            </Alert>
          </div>
        ) : null}

        <div className="mt-4">
          <Field label="Notes">
            <Textarea name="notes" rows={2} placeholder="Delivery window, PO reference…" />
          </Field>
        </div>
      </Card>

      <Card
        title="Order lines"
        description="Prices default to the wholesale price list; stock shown is at the fulfilling location."
      >
        <LineItemsEditor
          products={products}
          prefix="items"
          priceField="unitPrice"
          priceLabel="Unit price"
          checkAvailability
          emptyHint="No lines yet. Pick a product above to add it to the order."
        />
      </Card>

      {canOverrideCredit ? (
        <Card title="Credit override" description="Managers only — recorded in the audit trail.">
          <Checkbox
            name="creditOverride"
            label="Allow this order even if it exceeds the client's credit limit"
          />
        </Card>
      ) : null}

      <div className="flex justify-end">
        <SubmitButton pendingLabel="Creating…">Create order</SubmitButton>
      </div>
    </ActionForm>
  );
}
