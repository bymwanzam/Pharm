"use client";

import { Field, Input } from "@/components/ui";
import { SubmitButton } from "@/components/form";
import { voidSale } from "../../pos/actions";

export function VoidSaleForm({
  saleId,
  receiptNumber,
}: {
  saleId: string;
  receiptNumber: string;
}) {
  return (
    <form
      action={voidSale}
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        if (!window.confirm(`Void ${receiptNumber} and return every item to stock?`)) {
          event.preventDefault();
        }
      }}
    >
      <input type="hidden" name="id" value={saleId} />
      <Field label="Reason" required>
        <Input name="reason" required placeholder="e.g. Wrong item dispensed" />
      </Field>
      <SubmitButton variant="danger" size="sm" pendingLabel="Voiding…">
        Void sale
      </SubmitButton>
    </form>
  );
}
