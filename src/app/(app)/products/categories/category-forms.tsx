"use client";

import { ActionForm, SubmitButton } from "@/components/form";
import { Card, Field, Input, Select } from "@/components/ui";
import { createCategory, renameCategory } from "../actions";

export function CategoryForms({ categories }: { categories: Array<{ id: string; name: string }> }) {
  return (
    <div className="flex flex-col gap-5">
      <Card title="Add category">
        <ActionForm action={createCategory} className="flex flex-col gap-3">
          <Field label="Name" required>
            <Input name="name" required placeholder="e.g. Analgesics" minLength={2} />
          </Field>
          <SubmitButton size="sm" pendingLabel="Adding…">
            Add category
          </SubmitButton>
        </ActionForm>
      </Card>

      {categories.length > 0 ? (
        <Card title="Rename category">
          <ActionForm action={renameCategory} className="flex flex-col gap-3">
            <Field label="Category" required>
              <Select name="id" required defaultValue="">
                <option value="" disabled>
                  Select…
                </option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="New name" required>
              <Input name="name" required minLength={2} />
            </Field>
            <SubmitButton size="sm" variant="secondary" pendingLabel="Saving…">
              Rename
            </SubmitButton>
          </ActionForm>
        </Card>
      ) : null}
    </div>
  );
}
