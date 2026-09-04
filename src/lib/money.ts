/**
 * Money helpers.
 *
 * Prisma returns `Decimal` objects for `@db.Decimal` columns. Those are not
 * serialisable across the Server Component -> Client Component boundary, so
 * everything that leaves a server module is normalised to a plain `number`
 * rounded to 2 decimal places. All arithmetic goes through `round2` so we never
 * ship floating-point dust into the ledger.
 */

export type DecimalLike = { toString(): string } | string | number | null | undefined;

export function toNumber(value: DecimalLike): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === "number") return value;
  const parsed = Number(typeof value === "string" ? value : value.toString());
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Round to 2dp using half-away-from-zero, avoiding binary float surprises. */
export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const scaled = value * 100;
  const rounded =
    scaled >= 0 ? Math.round(scaled + Number.EPSILON) : -Math.round(-scaled + Number.EPSILON);
  return rounded / 100;
}

export function sum(values: number[]): number {
  return round2(values.reduce((acc, v) => acc + v, 0));
}

export const CURRENCY = process.env.NEXT_PUBLIC_CURRENCY || "GHS";

const formatter = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** e.g. `GHS 1,240.50` */
export function formatMoney(value: DecimalLike): string {
  return `${CURRENCY} ${formatter.format(toNumber(value))}`;
}

/** e.g. `1,240.50` — for table columns that carry the currency in the header. */
export function formatAmount(value: DecimalLike): string {
  return formatter.format(toNumber(value));
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-US").format(value);
}
