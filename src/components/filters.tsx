import type { ReactNode } from "react";
import Link from "next/link";
import { Input, Select, Button, cn } from "@/components/ui";

/**
 * Plain GET form — filters live in the URL, so pages stay server-rendered and
 * every filtered view is shareable and back-button friendly.
 */
export function FilterBar({
  action,
  children,
  resetHref,
}: {
  action: string;
  children: ReactNode;
  resetHref?: string;
}) {
  return (
    <form
      method="get"
      action={action}
      className="mb-4 flex flex-wrap items-end gap-2 rounded-xl border border-line bg-surface p-3"
    >
      {children}
      <Button type="submit" size="sm">
        Apply
      </Button>
      {resetHref ? (
        <Link
          href={resetHref}
          className="px-2 py-1.5 text-xs font-medium text-ink-soft hover:text-ink"
        >
          Reset
        </Link>
      ) : null}
    </form>
  );
}

export function FilterField({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("flex flex-col gap-1", className)}>
      <span className="text-[10px] font-semibold uppercase tracking-wide text-ink-faint">
        {label}
      </span>
      {children}
    </label>
  );
}

export function SearchField({
  name = "q",
  defaultValue,
  placeholder,
  label = "Search",
}: {
  name?: string;
  defaultValue?: string;
  placeholder?: string;
  label?: string;
}) {
  return (
    <FilterField label={label} className="min-w-56 flex-1">
      <Input name={name} defaultValue={defaultValue} placeholder={placeholder} className="h-8 text-xs" />
    </FilterField>
  );
}

export function SelectField({
  name,
  label,
  defaultValue,
  options,
  allLabel = "All",
}: {
  name: string;
  label: string;
  defaultValue?: string;
  options: Array<{ value: string; label: string }>;
  allLabel?: string;
}) {
  return (
    <FilterField label={label}>
      <Select name={name} defaultValue={defaultValue ?? ""} className="h-8 min-w-40 text-xs">
        <option value="">{allLabel}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </FilterField>
  );
}

export function DateField({
  name,
  label,
  defaultValue,
}: {
  name: string;
  label: string;
  defaultValue?: string;
}) {
  return (
    <FilterField label={label}>
      <Input type="date" name={name} defaultValue={defaultValue} className="h-8 text-xs" />
    </FilterField>
  );
}

/** Offset pagination controls that preserve the current query string. */
export function Pagination({
  page,
  pageSize,
  total,
  basePath,
  params,
}: {
  page: number;
  pageSize: number;
  total: number;
  basePath: string;
  params: Record<string, string | undefined>;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total === 0) return null;

  const buildHref = (target: number) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value && key !== "page") search.set(key, value);
    }
    if (target > 1) search.set("page", String(target));
    const qs = search.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  };

  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  return (
    <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 text-xs text-ink-soft">
      <span className="numeric">
        {from}–{to} of {total}
      </span>
      <div className="flex items-center gap-2">
        {page > 1 ? (
          <Link href={buildHref(page - 1)} className="font-medium text-brand hover:underline">
            Previous
          </Link>
        ) : (
          <span className="text-ink-faint">Previous</span>
        )}
        <span className="numeric">
          Page {page} / {pages}
        </span>
        {page < pages ? (
          <Link href={buildHref(page + 1)} className="font-medium text-brand hover:underline">
            Next
          </Link>
        ) : (
          <span className="text-ink-faint">Next</span>
        )}
      </div>
    </div>
  );
}
