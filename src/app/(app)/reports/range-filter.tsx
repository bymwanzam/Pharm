import { DateField, FilterBar, SelectField } from "@/components/filters";
import type { DateRange } from "@/server/reports";

export type BranchOption = { id: string; name: string };

/**
 * Shared period + location filter. Branch-pinned staff report on their own
 * location only, so the selector is hidden for them.
 */
export function RangeFilter({
  action,
  range,
  branches,
  branchId,
  pinned,
  children,
}: {
  action: string;
  range: DateRange;
  branches: BranchOption[];
  branchId: string | null;
  pinned: boolean;
  children?: React.ReactNode;
}) {
  return (
    <FilterBar action={action} resetHref={action}>
      <DateField name="from" label="From" defaultValue={range.fromInput} />
      <DateField name="to" label="To" defaultValue={range.toInput} />
      {!pinned ? (
        <SelectField
          name="branch"
          label="Location"
          defaultValue={branchId ?? ""}
          allLabel="All locations"
          options={branches.map((branch) => ({ value: branch.id, label: branch.name }))}
        />
      ) : null}
      {children}
    </FilterBar>
  );
}
