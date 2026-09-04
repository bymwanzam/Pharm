"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/form";
import { Button, Card, Checkbox, Field, Input, Select, Textarea } from "@/components/ui";
import { PAYMENT_TERM_OPTIONS } from "@/lib/constants";
import { createSupplier, updateSupplier } from "./actions";

export type SupplierValues = {
  id: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  paymentTerms: string;
  isActive: boolean;
};

function Fields({ values }: { values?: Partial<SupplierValues> }) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Supplier name" required className="sm:col-span-2">
          <Input name="name" defaultValue={values?.name ?? ""} required minLength={2} />
        </Field>
        <Field label="Contact person">
          <Input name="contactPerson" defaultValue={values?.contactPerson ?? ""} />
        </Field>
        <Field label="Phone">
          <Input name="phone" defaultValue={values?.phone ?? ""} />
        </Field>
        <Field label="Email">
          <Input name="email" type="email" defaultValue={values?.email ?? ""} />
        </Field>
        <Field label="Payment terms">
          <Select name="paymentTerms" defaultValue={values?.paymentTerms ?? "Net 30"}>
            {PAYMENT_TERM_OPTIONS.map((term) => (
              <option key={term} value={term}>
                {term}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Address" className="sm:col-span-2">
          <Textarea name="address" rows={2} defaultValue={values?.address ?? ""} />
        </Field>
      </div>
      <div className="mt-4">
        <Checkbox name="isActive" defaultChecked={values?.isActive ?? true} label="Active supplier" />
      </div>
    </>
  );
}

export function NewSupplierPanel() {
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <div className="mb-5 flex justify-end">
        <Button onClick={() => setOpen(true)} size="sm">
          New supplier
        </Button>
      </div>
    );
  }

  return (
    <div className="mb-5 w-full">
      <Card
        title="New supplier"
        actions={
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
            Cancel
          </Button>
        }
      >
        <ActionForm action={createSupplier} className="flex flex-col">
          <Fields />
          <div className="mt-4 flex justify-end">
            <SubmitButton pendingLabel="Adding…">Add supplier</SubmitButton>
          </div>
        </ActionForm>
      </Card>
    </div>
  );
}

export function EditSupplierForm({ values }: { values: SupplierValues }) {
  return (
    <ActionForm action={updateSupplier} className="flex flex-col">
      <input type="hidden" name="id" value={values.id} />
      <Fields values={values} />
      <div className="mt-4 flex justify-end">
        <SubmitButton pendingLabel="Saving…">Save changes</SubmitButton>
      </div>
    </ActionForm>
  );
}
