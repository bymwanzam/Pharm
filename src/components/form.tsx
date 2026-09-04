"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import type { ReactNode } from "react";
import { Alert, Button } from "@/components/ui";
import type { ActionState } from "@/lib/action-utils";

export function SubmitButton({
  children = "Save",
  pendingLabel,
  variant = "primary",
  size = "md",
  className,
  disabled,
}: {
  children?: ReactNode;
  pendingLabel?: string;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
  className?: string;
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      variant={variant}
      size={size}
      className={className}
      disabled={pending || disabled}
    >
      {pending ? (pendingLabel ?? "Working…") : children}
    </Button>
  );
}

/**
 * Standard action form: wires an `ActionState` server action to
 * `useActionState` and renders its error/success banners above the fields.
 * `children` receives the current state so fields can show inline errors.
 */
export function ActionForm({
  action,
  children,
  className,
  id,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  children: ReactNode | ((state: ActionState) => ReactNode);
  className?: string;
  id?: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(action, {});

  return (
    <form id={id} action={formAction} className={className}>
      {state.error ? (
        <div className="mb-4">
          <Alert tone="danger">{state.error}</Alert>
        </div>
      ) : null}
      {state.success ? (
        <div className="mb-4">
          <Alert tone="ok">{state.success}</Alert>
        </div>
      ) : null}
      {typeof children === "function" ? children(state) : children}
    </form>
  );
}

/** Small inline form for a single button action (approve, cancel, receive…). */
export function InlineActionForm({
  action,
  children,
  hidden,
  confirm,
  variant = "secondary",
  size = "sm",
  pendingLabel,
  className,
}: {
  action: (formData: FormData) => Promise<void>;
  children: ReactNode;
  hidden?: Record<string, string>;
  confirm?: string;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
  pendingLabel?: string;
  className?: string;
}) {
  return (
    <form
      action={action}
      className={className}
      onSubmit={(event) => {
        if (confirm && !window.confirm(confirm)) event.preventDefault();
      }}
    >
      {Object.entries(hidden ?? {}).map(([key, value]) => (
        <input key={key} type="hidden" name={key} value={value} />
      ))}
      <SubmitButton variant={variant} size={size} pendingLabel={pendingLabel}>
        {children}
      </SubmitButton>
    </form>
  );
}
