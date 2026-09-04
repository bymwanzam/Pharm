"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/form";
import { Field, Input, Select } from "@/components/ui";
import { CURRENCY, formatAmount } from "@/lib/money";
import { PaymentMethod } from "@/generated/prisma/enums";
import { recordInvoicePayment } from "../actions";

const METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: "Cash",
  CARD: "Card / bank transfer",
  MOBILE_MONEY: "Mobile money",
  CREDIT: "Credit note / offset",
};

export function PaymentForm({ invoiceId, balance }: { invoiceId: string; balance: number }) {
  const [method, setMethod] = useState<PaymentMethod>(PaymentMethod.CASH);
  const [amount, setAmount] = useState(balance);

  return (
    <ActionForm action={recordInvoicePayment} className="flex flex-col gap-3">
      <input type="hidden" name="invoiceId" value={invoiceId} />

      <Field label={`Amount (${CURRENCY})`} required hint={`Balance outstanding: ${formatAmount(balance)}`}>
        <Input
          name="amount"
          type="number"
          min="0.01"
          step="0.01"
          max={balance}
          required
          value={amount}
          onChange={(event) => setAmount(Math.max(0, Number(event.target.value) || 0))}
          className="numeric"
        />
      </Field>

      <Field label="Method" required>
        <Select
          name="method"
          required
          value={method}
          onChange={(event) => setMethod(event.target.value as PaymentMethod)}
        >
          {Object.values(PaymentMethod).map((value) => (
            <option key={value} value={value}>
              {METHOD_LABELS[value]}
            </option>
          ))}
        </Select>
      </Field>

      <Field
        label="Reference"
        required={method !== PaymentMethod.CASH}
        hint="Bank slip, transaction id or credit note number"
      >
        <Input name="reference" required={method !== PaymentMethod.CASH} />
      </Field>

      <SubmitButton size="sm" pendingLabel="Recording…">
        Record payment
      </SubmitButton>
    </ActionForm>
  );
}
