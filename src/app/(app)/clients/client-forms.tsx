"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/form";
import { Button, Card, Checkbox, Field, Input, Select, Textarea } from "@/components/ui";
import { PAYMENT_TERM_OPTIONS } from "@/lib/constants";
import { CURRENCY } from "@/lib/money";
import { createClient, updateClient } from "./actions";

export type ClientValues = {
  id: string;
  businessName: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  paymentTerms: string;
  creditLimit: number;
  isActive: boolean;
};

function Fields({
  values,
  canSetCredit,
}: {
  values?: Partial<ClientValues>;
  canSetCredit: boolean;
}) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Business name" required className="sm:col-span-2">
          <Input name="businessName" defaultValue={values?.businessName ?? ""} required minLength={2} />
        </Field>
        <Field label="Contact person">
          <Input name="contactPerson" defaultValue={values?.contactPerson ?? ""} />
        </Field>
        <Field label="Phone" required>
          <Input name="phone" defaultValue={values?.phone ?? ""} required />
        </Field>
        <Field label="Email">
          <Input name="email" type="email" defaultValue={values?.email ?? ""} />
        </Field>
        <Field label="Payment terms" hint="Drives the invoice due date">
          <Select name="paymentTerms" defaultValue={values?.paymentTerms ?? "Net 30"}>
            {PAYMENT_TERM_OPTIONS.map((term) => (
              <option key={term} value={term}>
                {term}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={`Credit limit (${CURRENCY})`}
          hint={
            canSetCredit
              ? "Orders that would exceed this are held for manager approval."
              : "Only finance roles can change the credit limit."
          }
        >
          <Input
            name="creditLimit"
            type="number"
            min="0"
            step="0.01"
            defaultValue={values?.creditLimit ?? 0}
            readOnly={!canSetCredit}
            className="numeric"
          />
        </Field>
        <Field label="Billing address" className="sm:col-span-2">
          <Textarea name="address" rows={2} defaultValue={values?.address ?? ""} />
        </Field>
      </div>
      <div className="mt-4">
        <Checkbox name="isActive" defaultChecked={values?.isActive ?? true} label="Active account" />
      </div>
    </>
  );
}

export function NewClientPanel({ canSetCredit }: { canSetCredit: boolean }) {
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <div className="mb-5 flex justify-end">
        <Button size="sm" onClick={() => setOpen(true)}>
          New business client
        </Button>
      </div>
    );
  }

  return (
    <div className="mb-5">
      <Card
        title="New business client"
        description="Pharmacies, clinics and institutions buying at wholesale prices."
        actions={
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
            Cancel
          </Button>
        }
      >
        <ActionForm action={createClient} className="flex flex-col">
          <Fields canSetCredit={canSetCredit} />
          <div className="mt-4 flex justify-end">
            <SubmitButton pendingLabel="Saving…">Add client</SubmitButton>
          </div>
        </ActionForm>
      </Card>
    </div>
  );
}

export function EditClientForm({
  values,
  canSetCredit,
}: {
  values: ClientValues;
  canSetCredit: boolean;
}) {
  return (
    <ActionForm action={updateClient} className="flex flex-col">
      <input type="hidden" name="id" value={values.id} />
      <Fields values={values} canSetCredit={canSetCredit} />
      <div className="mt-4 flex justify-end">
        <SubmitButton pendingLabel="Saving…">Save changes</SubmitButton>
      </div>
    </ActionForm>
  );
}
