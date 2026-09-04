"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/form";
import { Button, Card, Field, Input, Textarea } from "@/components/ui";
import { createCustomer } from "./actions";

export function NewCustomerPanel() {
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <div className="mb-5 flex justify-end">
        <Button size="sm" onClick={() => setOpen(true)}>
          New customer
        </Button>
      </div>
    );
  }

  return (
    <div className="mb-5">
      <Card
        title="New customer"
        description="At least a name or a phone number is required."
        actions={
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
            Cancel
          </Button>
        }
      >
        <ActionForm action={createCustomer} className="flex flex-col">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Name">
              <Input name="name" />
            </Field>
            <Field label="Phone" hint="Used to find repeat customers at the counter">
              <Input name="phone" />
            </Field>
            <Field label="Email">
              <Input name="email" type="email" />
            </Field>
            <Field label="Notes" className="sm:col-span-3">
              <Textarea name="notes" rows={2} placeholder="Chronic medication, allergies, refill cycle…" />
            </Field>
          </div>
          <div className="mt-4 flex justify-end">
            <SubmitButton pendingLabel="Saving…">Add customer</SubmitButton>
          </div>
        </ActionForm>
      </Card>
    </div>
  );
}
