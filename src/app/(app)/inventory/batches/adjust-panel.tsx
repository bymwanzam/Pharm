"use client";

import { useMemo, useState } from "react";
import { ActionForm, SubmitButton } from "@/components/form";
import { Card, Field, Input, Select, Textarea } from "@/components/ui";
import { StockMovementType } from "@/generated/prisma/enums";
import { adjustStock } from "../actions";

type BatchOption = {
  id: string;
  label: string;
  expiry: string;
  locations: Array<{ branchId: string; quantity: number }>;
};

const TYPES: Array<{ value: StockMovementType; label: string; hint: string }> = [
  {
    value: StockMovementType.ADJUSTMENT_LOSS,
    label: "Loss / damage (−)",
    hint: "Breakage, theft, spoilage",
  },
  {
    value: StockMovementType.EXPIRY_WRITE_OFF,
    label: "Expiry write-off (−)",
    hint: "Removes expired stock from the books",
  },
  {
    value: StockMovementType.ADJUSTMENT_GAIN,
    label: "Count correction (+)",
    hint: "Physical count found more than the system held",
  },
  {
    value: StockMovementType.RETURN_IN,
    label: "Customer return (+)",
    hint: "Sellable goods returned to stock",
  },
];

export function AdjustStockPanel({
  batches,
  branches,
  lockedBranchId,
}: {
  batches: BatchOption[];
  branches: Array<{ id: string; name: string }>;
  lockedBranchId: string | null;
}) {
  const [batchId, setBatchId] = useState("");
  const [type, setType] = useState<StockMovementType>(StockMovementType.ADJUSTMENT_LOSS);

  const selected = useMemo(
    () => batches.find((batch) => batch.id === batchId),
    [batches, batchId],
  );

  const branchOptions = lockedBranchId
    ? branches.filter((branch) => branch.id === lockedBranchId)
    : branches.filter(
        (branch) => !selected || selected.locations.some((row) => row.branchId === branch.id),
      );

  const hint = TYPES.find((option) => option.value === type)?.hint;

  return (
    <Card
      title="Adjust stock"
      description="Every adjustment is written to the stock ledger and the audit trail."
    >
      <ActionForm action={adjustStock} className="flex flex-col gap-3">
        <Field label="Batch" required hint={selected ? `Expires ${selected.expiry}` : undefined}>
          <Select
            name="batchId"
            required
            value={batchId}
            onChange={(event) => setBatchId(event.target.value)}
          >
            <option value="">Select a batch in view…</option>
            {batches.map((batch) => (
              <option key={batch.id} value={batch.id}>
                {batch.label}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Location" required>
          <Select
            name="branchId"
            required
            defaultValue={lockedBranchId ?? ""}
            disabled={Boolean(lockedBranchId)}
          >
            {!lockedBranchId ? <option value="">Select a location…</option> : null}
            {branchOptions.map((branch) => {
              const held = selected?.locations.find((row) => row.branchId === branch.id);
              return (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                  {held ? ` (${held.quantity} on hand)` : ""}
                </option>
              );
            })}
          </Select>
          {lockedBranchId ? <input type="hidden" name="branchId" value={lockedBranchId} /> : null}
        </Field>

        <Field label="Adjustment type" required hint={hint}>
          <Select
            name="type"
            required
            value={type}
            onChange={(event) => setType(event.target.value as StockMovementType)}
          >
            {TYPES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="Quantity" required hint="Always a positive number; the type sets the sign.">
          <Input
            type="number"
            name="quantity"
            min="1"
            step="1"
            required
            defaultValue={1}
            className="numeric"
          />
        </Field>

        <Field label="Reason" required>
          <Textarea
            name="reason"
            rows={2}
            required
            minLength={3}
            placeholder="e.g. 3 bottles broken in transit"
          />
        </Field>

        <SubmitButton size="sm" pendingLabel="Recording…">
          Record adjustment
        </SubmitButton>
      </ActionForm>
    </Card>
  );
}
