"use client";

import { ActionForm, SubmitButton } from "@/components/form";
import { Card, Field, Input, Select, Textarea } from "@/components/ui";
import { LineItemsEditor, type LineProduct } from "@/components/line-items";
import { titleCase } from "@/lib/format";
import { createPurchaseOrder } from "../actions";

export function NewPurchaseOrderForm({
  suppliers,
  branches,
  products,
  lockedBranchId,
}: {
  suppliers: Array<{ id: string; name: string; terms: string | null }>;
  branches: Array<{ id: string; name: string; type: string }>;
  products: LineProduct[];
  lockedBranchId: string | null;
}) {
  const branchOptions = lockedBranchId
    ? branches.filter((branch) => branch.id === lockedBranchId)
    : branches;

  return (
    <ActionForm action={createPurchaseOrder} className="flex flex-col gap-5">
      <Card title="Order header">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Supplier" required>
            <Select name="supplierId" required defaultValue="">
              <option value="" disabled>
                Select a supplier…
              </option>
              {suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name}
                  {supplier.terms ? ` (${supplier.terms})` : ""}
                </option>
              ))}
            </Select>
          </Field>

          <Field
            label="Deliver to"
            required
            hint={lockedBranchId ? "Fixed to your assigned location" : undefined}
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

          <Field label="Expected delivery">
            <Input type="date" name="expectedDate" />
          </Field>
        </div>

        <div className="mt-4">
          <Field label="Notes">
            <Textarea name="notes" rows={2} placeholder="Delivery instructions, quotes referenced…" />
          </Field>
        </div>
      </Card>

      <Card title="Order lines" description="Unit cost defaults to the last purchase cost.">
        <LineItemsEditor
          products={products}
          prefix="items"
          priceField="unitCost"
          priceLabel="Unit cost"
          emptyHint="No lines yet. Pick a product above to add it to the order."
        />
      </Card>

      <div className="flex justify-end">
        <SubmitButton pendingLabel="Creating…">Create draft order</SubmitButton>
      </div>
    </ActionForm>
  );
}
