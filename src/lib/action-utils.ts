import { z } from "zod";
import { AppError } from "@/lib/auth-helpers";

export type ActionState = {
  error?: string;
  success?: string;
  fieldErrors?: Record<string, string>;
};

export const EMPTY_STATE: ActionState = {};

function isRedirectError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    typeof (error as { digest?: unknown }).digest === "string" &&
    ((error as { digest: string }).digest.startsWith("NEXT_REDIRECT") ||
      (error as { digest: string }).digest === "NEXT_NOT_FOUND")
  );
}

/**
 * Wraps a server action body so expected failures (`AppError`, validation)
 * become form state instead of a crashed request, while `redirect()` still
 * works and unexpected errors are logged server-side without leaking details.
 */
export async function runAction(fn: () => Promise<ActionState | void>): Promise<ActionState> {
  try {
    return (await fn()) ?? {};
  } catch (error) {
    if (isRedirectError(error)) throw error;

    if (error instanceof AppError) return { error: error.message };

    if (error instanceof z.ZodError) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of error.issues) {
        const key = issue.path.join(".") || "form";
        fieldErrors[key] ??= issue.message;
      }
      return { error: "Please correct the highlighted fields.", fieldErrors };
    }

    if (isUniqueViolation(error)) {
      return { error: `That ${uniqueTarget(error)} is already in use.` };
    }
    if (isForeignKeyViolation(error)) {
      return { error: "This record is referenced elsewhere and cannot be changed or removed." };
    }

    console.error("[action]", error);
    return { error: "Something went wrong. Please try again." };
  }
}

function prismaCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? (error as { code?: string }).code
    : undefined;
}

export function isUniqueViolation(error: unknown): boolean {
  return prismaCode(error) === "P2002";
}

export function isForeignKeyViolation(error: unknown): boolean {
  return prismaCode(error) === "P2003" || prismaCode(error) === "P2014";
}

function uniqueTarget(error: unknown): string {
  const meta = (error as { meta?: { target?: unknown } })?.meta?.target;
  if (Array.isArray(meta)) return meta.join(" + ");
  if (typeof meta === "string") return meta;
  return "value";
}

// ------------------------------------------------------------
// FormData coercion helpers
// ------------------------------------------------------------

export function str(form: FormData, key: string): string {
  return String(form.get(key) ?? "").trim();
}

export function optionalStr(form: FormData, key: string): string | null {
  const value = str(form, key);
  return value.length > 0 ? value : null;
}

export function num(form: FormData, key: string, fallback = 0): number {
  const raw = str(form, key);
  if (raw === "") return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function int(form: FormData, key: string, fallback = 0): number {
  return Math.trunc(num(form, key, fallback));
}

export function bool(form: FormData, key: string): boolean {
  const value = form.get(key);
  return value === "on" || value === "true" || value === "1";
}

export function date(form: FormData, key: string): Date | null {
  const raw = str(form, key);
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** Parse repeated indexed rows: `items[0][productId]`, `items[1][quantity]`, … */
export function rows(form: FormData, prefix: string): Array<Record<string, string>> {
  const collected = new Map<number, Record<string, string>>();
  const pattern = new RegExp(`^${prefix}\\[(\\d+)\\]\\[(\\w+)\\]$`);

  for (const [key, value] of form.entries()) {
    const match = pattern.exec(key);
    if (!match) continue;
    const index = Number(match[1]);
    const row = collected.get(index) ?? {};
    row[match[2]] = String(value).trim();
    collected.set(index, row);
  }

  return [...collected.entries()].sort((a, b) => a[0] - b[0]).map(([, row]) => row);
}
