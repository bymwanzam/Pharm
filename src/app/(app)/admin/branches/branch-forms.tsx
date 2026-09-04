"use client";

import { ActionForm, SubmitButton } from "@/components/form";
import { Checkbox, Field, Input, Textarea } from "@/components/ui";
import { BranchType } from "@/generated/prisma/enums";
import { updateBranch } from "../actions";

export type BranchValues = {
  id: string;
  name: string;
  code: string;
  type: BranchType;
  address: string;
  phone: string;
  isActive: boolean;
};

/**
 * The business trades from one location, so this edits that record in place
 * rather than managing a list. `Branch` remains a dimension in the schema
 * (architecture section 7), which is what keeps a second location possible
 * later without reshaping the data.
 */
export function BusinessLocationForm({ values }: { values: BranchValues }) {
  return (
    <ActionForm action={updateBranch} className="flex flex-col">
      <input type="hidden" name="id" value={values.id} />
      {/* The schema still distinguishes warehouse from retail; a single-site
          pharmacy is both, so the value is carried through unchanged. */}
      <input type="hidden" name="type" value={values.type} />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Business name" required hint="Shown in the sidebar and on printed documents.">
          <Input name="name" defaultValue={values.name} required minLength={2} />
        </Field>
        <Field
          label="Document code"
          required
          hint="2–6 letters or digits, embedded in every receipt and order number (e.g. RCP-MAIN-…)."
        >
          <Input
            name="code"
            defaultValue={values.code}
            required
            maxLength={6}
            pattern="[A-Za-z0-9]{2,6}"
            className="uppercase"
          />
        </Field>
        <Field label="Phone">
          <Input name="phone" defaultValue={values.phone} />
        </Field>
        <Field label="Address" className="sm:col-span-2">
          <Textarea name="address" rows={2} defaultValue={values.address} />
        </Field>
      </div>

      <div className="mt-4">
        <Checkbox
          name="isActive"
          defaultChecked={values.isActive}
          label="Trading (staff can sell and receive stock here)"
        />
      </div>

      <div className="mt-4 flex justify-end">
        <SubmitButton pendingLabel="Saving…">Save details</SubmitButton>
      </div>
    </ActionForm>
  );
}
