"use client";

import { ActionForm, SubmitButton } from "@/components/form";
import { Card, Checkbox, Field, Input, Select, Textarea } from "@/components/ui";
import { titleCase } from "@/lib/format";
import { CURRENCY } from "@/lib/money";
import { DosageForm } from "@/generated/prisma/enums";
import type { ActionState } from "@/lib/action-utils";

export type ProductFormValues = {
  id?: string;
  sku: string;
  barcode: string;
  genericName: string;
  brandName: string;
  categoryId: string;
  dosageForm: string;
  strength: string;
  unitOfMeasure: string;
  isControlled: boolean;
  reorderLevel: number;
  retailPrice: number;
  wholesalePrice: number;
  isActive: boolean;
};

export function ProductForm({
  action,
  values,
  categories,
  canEditPrice,
  submitLabel,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  values: ProductFormValues;
  categories: Array<{ id: string; name: string }>;
  canEditPrice: boolean;
  submitLabel: string;
}) {
  const isEdit = Boolean(values.id);

  return (
    <ActionForm action={action} className="flex flex-col gap-5">
      {(state: ActionState) => (
        <>
          {values.id ? <input type="hidden" name="id" value={values.id} /> : null}

          <Card title="Identification">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="SKU"
                required
                error={state.fieldErrors?.sku}
                hint="Internal code, e.g. PAR-500-TAB"
              >
                <Input name="sku" defaultValue={values.sku} required maxLength={40} />
              </Field>
              <Field label="Barcode" error={state.fieldErrors?.barcode} hint="Scanned at the POS">
                <Input name="barcode" defaultValue={values.barcode} maxLength={64} />
              </Field>
              <Field label="Generic name" required error={state.fieldErrors?.genericName}>
                <Input name="genericName" defaultValue={values.genericName} required />
              </Field>
              <Field label="Brand name" error={state.fieldErrors?.brandName}>
                <Input name="brandName" defaultValue={values.brandName} />
              </Field>
            </div>
          </Card>

          <Card title="Classification">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Category" required error={state.fieldErrors?.categoryId}>
                <Select name="categoryId" defaultValue={values.categoryId} required>
                  <option value="">Select a category…</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Dosage form" required error={state.fieldErrors?.dosageForm}>
                <Select name="dosageForm" defaultValue={values.dosageForm} required>
                  {Object.values(DosageForm).map((form) => (
                    <option key={form} value={form}>
                      {titleCase(form)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Strength" hint="e.g. 500mg, 125mg/5ml">
                <Input name="strength" defaultValue={values.strength} />
              </Field>
              <Field
                label="Unit of measure"
                required
                hint="The unit a customer buys: tablet, bottle, vial"
                error={state.fieldErrors?.unitOfMeasure}
              >
                <Input name="unitOfMeasure" defaultValue={values.unitOfMeasure} required />
              </Field>
            </div>

            <div className="mt-4 flex flex-wrap gap-5 border-t border-line pt-4">
              <Checkbox
                name="isControlled"
                defaultChecked={values.isControlled}
                label="Controlled substance (requires pharmacist sign-off to dispense)"
              />
              <Checkbox name="isActive" defaultChecked={values.isActive} label="Active" />
            </div>
          </Card>

          <Card
            title="Pricing & stock policy"
            description={
              canEditPrice
                ? "Changing a price writes a price-history entry; past invoices keep their original price."
                : "You do not have permission to change prices — these fields are read-only."
            }
          >
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label={`Retail price (${CURRENCY})`} required error={state.fieldErrors?.retailPrice}>
                <Input
                  name="retailPrice"
                  type="number"
                  step="0.01"
                  min="0"
                  defaultValue={values.retailPrice}
                  required
                  readOnly={!canEditPrice}
                  className="numeric"
                />
              </Field>
              <Field
                label={`Wholesale price (${CURRENCY})`}
                required
                error={state.fieldErrors?.wholesalePrice}
              >
                <Input
                  name="wholesalePrice"
                  type="number"
                  step="0.01"
                  min="0"
                  defaultValue={values.wholesalePrice}
                  required
                  readOnly={!canEditPrice}
                  className="numeric"
                />
              </Field>
              <Field
                label="Reorder level"
                hint="Flag the product when on-hand falls to this"
                error={state.fieldErrors?.reorderLevel}
              >
                <Input
                  name="reorderLevel"
                  type="number"
                  min="0"
                  step="1"
                  defaultValue={values.reorderLevel}
                  className="numeric"
                />
              </Field>
            </div>

            {isEdit && canEditPrice ? (
              <div className="mt-4">
                <Field label="Reason for price change" hint="Recorded in the price history">
                  <Textarea name="priceNote" rows={2} placeholder="e.g. Supplier cost increase, Q3" />
                </Field>
              </div>
            ) : null}
          </Card>

          <div className="flex justify-end gap-2">
            <SubmitButton pendingLabel="Saving…">{submitLabel}</SubmitButton>
          </div>
        </>
      )}
    </ActionForm>
  );
}
