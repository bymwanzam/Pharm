"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/form";
import { Button, Card, Checkbox, Field, Input, Select } from "@/components/ui";
import { ROLE_LABELS } from "@/lib/permissions";
import { RoleName } from "@/generated/prisma/enums";
import { createUser, resetUserPassword, updateUser } from "../actions";

type Branch = { id: string; name: string };

export type UserValues = {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: RoleName;
  branchId: string;
  isActive: boolean;
};

function Fields({ values, branches }: { values?: Partial<UserValues>; branches: Branch[] }) {
  const [role, setRole] = useState<RoleName>(values?.role ?? RoleName.CASHIER);
  const branchOptional = role === RoleName.SUPER_ADMIN;
  const singleSite = branches.length === 1;

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Full name" required>
        <Input name="name" defaultValue={values?.name ?? ""} required minLength={2} />
      </Field>
      <Field label="Email" required hint="Used to sign in">
        <Input name="email" type="email" defaultValue={values?.email ?? ""} required />
      </Field>
      <Field label="Phone">
        <Input name="phone" defaultValue={values?.phone ?? ""} />
      </Field>
      <Field label="Role" required>
        <Select
          name="role"
          required
          value={role}
          onChange={(event) => setRole(event.target.value as RoleName)}
        >
          {Object.values(RoleName).map((value) => (
            <option key={value} value={value}>
              {ROLE_LABELS[value]}
            </option>
          ))}
        </Select>
      </Field>
      {singleSite ? (
        // One location: everyone works there, so assign it rather than asking.
        <input type="hidden" name="branchId" value={branches[0].id} />
      ) : (
        <Field
          label="Branch"
          required={!branchOptional}
          hint={
            branchOptional
              ? "Super Admins work across every branch — leave blank."
              : "Staff are pinned to this location for sales, stock and orders."
          }
        >
          <Select name="branchId" defaultValue={values?.branchId ?? ""} required={!branchOptional}>
            <option value="">{branchOptional ? "All branches" : "Select a branch…"}</option>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <div className="flex items-end">
        <Checkbox
          name="isActive"
          defaultChecked={values?.isActive ?? true}
          label="Active (can sign in)"
        />
      </div>
    </div>
  );
}

export function NewUserPanel({ branches }: { branches: Branch[] }) {
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <div className="mb-5 flex justify-end">
        <Button size="sm" onClick={() => setOpen(true)}>
          New user
        </Button>
      </div>
    );
  }

  return (
    <div className="mb-5">
      <Card
        title="New user"
        description="Set a temporary password and share it securely; the user should change it after first sign-in."
        actions={
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
            Cancel
          </Button>
        }
      >
        <ActionForm action={createUser} className="flex flex-col">
          <Fields branches={branches} />
          <div className="mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
            <Field label="Temporary password" required hint="At least 10 characters">
              <Input name="password" type="password" required minLength={10} autoComplete="new-password" />
            </Field>
          </div>
          <div className="mt-4 flex justify-end">
            <SubmitButton pendingLabel="Creating…">Create user</SubmitButton>
          </div>
        </ActionForm>
      </Card>
    </div>
  );
}

export function EditUserForm({ values, branches }: { values: UserValues; branches: Branch[] }) {
  return (
    <ActionForm action={updateUser} className="flex flex-col">
      <input type="hidden" name="id" value={values.id} />
      <Fields values={values} branches={branches} />
      <div className="mt-4 flex justify-end">
        <SubmitButton pendingLabel="Saving…">Save changes</SubmitButton>
      </div>
    </ActionForm>
  );
}

export function ResetPasswordForm({ userId, userName }: { userId: string; userName: string }) {
  return (
    <ActionForm action={resetUserPassword} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={userId} />
      <Field label={`New password for ${userName}`} required hint="At least 10 characters">
        <Input name="password" type="password" required minLength={10} autoComplete="new-password" />
      </Field>
      <SubmitButton size="sm" variant="secondary" pendingLabel="Resetting…">
        Reset password
      </SubmitButton>
    </ActionForm>
  );
}
