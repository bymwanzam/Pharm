"use client";

import { useState } from "react";

/**
 * Structured `metadata` for one audit entry. Field-level changes are rendered
 * as "before → after"; anything else falls back to a readable key/value list.
 */
export function AuditDetail({ metadata }: { metadata: unknown }) {
  const [open, setOpen] = useState(false);

  if (!metadata || typeof metadata !== "object") return null;
  const entries = Object.entries(metadata as Record<string, unknown>);
  if (entries.length === 0) return null;

  return (
    <div className="mt-1">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="text-[11px] font-medium text-ink-faint underline-offset-2 hover:text-brand hover:underline"
      >
        {open ? "Hide details" : `Details (${entries.length})`}
      </button>

      {open ? (
        <dl className="mt-1.5 max-w-md space-y-1 rounded-md bg-canvas p-2 text-[11px]">
          {entries.map(([key, value]) => (
            <div key={key} className="flex gap-2">
              <dt className="shrink-0 font-medium text-ink-soft">{humanise(key)}</dt>
              <dd className="numeric min-w-0 break-words text-ink">{render(value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

function humanise(key: string): string {
  return key
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (char) => char.toUpperCase())
    .trim();
}

function render(value: unknown): string {
  if (value === null || value === undefined) return "—";

  if (typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    // The shape produced by `diff()` in server/audit.ts.
    if ("from" in record && "to" in record) {
      return `${format(record.from)} → ${format(record.to)}`;
    }
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return value.length <= 3
      ? value.map((item) => format(item)).join(", ")
      : `${value.length} entries`;
  }

  return format(value);
}

function format(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
