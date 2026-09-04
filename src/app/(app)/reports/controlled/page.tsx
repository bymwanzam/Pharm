import Link from "next/link";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { Alert, Badge, Card, EmptyState, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { MovementTypeBadge } from "@/components/status";
import { PrintButton } from "@/components/print-button";
import { formatDate, formatDateTime } from "@/lib/format";
import { controlledRegister, parseRange, reportBranchId } from "@/server/reports";
import { StockMovementType } from "@/generated/prisma/enums";
import { RangeFilter } from "../range-filter";

export const metadata = { title: "Controlled Substances Register" };

export default async function ControlledRegisterPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("reports.view");
  const params = await searchParams;

  const range = parseRange(params);
  const branchId = reportBranchId(user, params);

  const [branches, entries, onHand] = await Promise.all([
    db.branch.findMany({ where: { isActive: true }, orderBy: [{ type: "asc" }, { name: "asc" }] }),
    controlledRegister(range, branchId),
    db.stock.findMany({
      where: {
        quantity: { gt: 0 },
        ...(branchId ? { branchId } : {}),
        batch: { product: { isControlled: true } },
      },
      select: {
        quantity: true,
        branch: { select: { name: true } },
        batch: {
          select: {
            batchNumber: true,
            expiryDate: true,
            product: { select: { id: true, genericName: true, strength: true } },
          },
        },
      },
      orderBy: { batch: { expiryDate: "asc" } },
    }),
  ]);

  const dispensed = entries
    .filter((entry) => entry.type === StockMovementType.SALE_OUT)
    .reduce((total, entry) => total + Math.abs(entry.quantity), 0);
  const receivedIn = entries
    .filter((entry) => entry.type === StockMovementType.PURCHASE_IN)
    .reduce((total, entry) => total + entry.quantity, 0);
  const writtenOff = entries
    .filter(
      (entry) =>
        entry.type === StockMovementType.EXPIRY_WRITE_OFF ||
        entry.type === StockMovementType.ADJUSTMENT_LOSS,
    )
    .reduce((total, entry) => total + Math.abs(entry.quantity), 0);
  const unitsHeld = onHand.reduce((total, row) => total + row.quantity, 0);

  const unsigned = entries.filter(
    (entry) => entry.type === StockMovementType.SALE_OUT && !entry.approvedBy,
  ).length;

  return (
    <>
      <PageHeader
        title="Controlled Substances Register"
        subtitle={`Every movement of a controlled product · ${range.label} · ${
          user.branchName ?? "all locations"
        }`}
        actions={<PrintButton label="Print register" />}
      />

      <RangeFilter
        action="/reports/controlled"
        range={range}
        branches={branches}
        branchId={branchId}
        pinned={Boolean(user.branchId)}
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Units dispensed" value={dispensed.toLocaleString()} hint="Retail counter sales" />
        <Stat label="Units received" value={receivedIn.toLocaleString()} hint="Goods received intake" />
        <Stat
          label="Units written off"
          value={writtenOff.toLocaleString()}
          tone={writtenOff > 0 ? "warn" : "neutral"}
          hint="Expiry and loss adjustments"
        />
        <Stat label="Units on hand now" value={unitsHeld.toLocaleString()} />
      </div>

      {unsigned > 0 ? (
        <div className="mb-5">
          <Alert tone="warn" title="Dispensing without a recorded sign-off">
            {unsigned} controlled dispensing{unsigned === 1 ? "" : "s"} in this period{" "}
            {unsigned === 1 ? "has" : "have"} no pharmacist recorded against the sale. Controlled
            items require a pharmacist sign-off before the sale is finalised — review these receipts.
          </Alert>
        </div>
      ) : null}

      <Card
        title="Movement register"
        description="Ledger order, newest first. Capped at the 500 most recent movements in the period."
        bodyClassName={entries.length === 0 ? "p-4" : "p-0"}
      >
        {entries.length === 0 ? (
          <EmptyState
            title="No controlled movements in this period"
            description="Products flagged as controlled substances will appear here whenever stock moves."
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>When</Th>
                <Th>Product</Th>
                <Th>Batch</Th>
                <Th>Movement</Th>
                <Th className="text-right">Qty</Th>
                <Th>Reference</Th>
                <Th>Staff</Th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id} className="hover:bg-canvas">
                  <Td className="whitespace-nowrap text-xs text-ink-soft">
                    {formatDateTime(entry.createdAt)}
                    {!user.branchId ? (
                      <span className="block text-ink-faint">{entry.branchName}</span>
                    ) : null}
                  </Td>
                  <Td>
                    <span className="font-medium text-ink">{entry.productName}</span>
                    <span className="block text-xs text-ink-soft">{entry.meta}</span>
                  </Td>
                  <Td className="numeric text-xs text-ink-soft">
                    {entry.batchNumber}
                    <span className="block text-ink-faint">exp {formatDate(entry.expiryDate)}</span>
                  </Td>
                  <Td>
                    <MovementTypeBadge type={entry.type} />
                  </Td>
                  <Td
                    className={`numeric text-right font-medium ${
                      entry.quantity < 0 ? "text-danger" : "text-ok"
                    }`}
                  >
                    {entry.quantity > 0 ? `+${entry.quantity}` : entry.quantity}
                  </Td>
                  <Td className="text-xs">
                    {entry.reference && entry.referenceId ? (
                      <Link
                        href={`/sales/${entry.referenceId}`}
                        className="numeric font-medium text-brand hover:underline"
                      >
                        {entry.reference}
                      </Link>
                    ) : (
                      <span className="numeric text-ink-faint">
                        {entry.referenceId ? entry.referenceId.slice(0, 10) : "—"}
                      </span>
                    )}
                    {entry.reason ? (
                      <span className="block text-ink-soft">{entry.reason}</span>
                    ) : null}
                  </Td>
                  <Td className="text-xs text-ink-soft">
                    {entry.performedBy}
                    {entry.type === StockMovementType.SALE_OUT ? (
                      entry.approvedBy ? (
                        <span className="block text-ink-faint">
                          Signed off: {entry.approvedBy}
                        </span>
                      ) : (
                        <Badge tone="warn" className="mt-1">
                          No sign-off
                        </Badge>
                      )
                    ) : null}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card
        title="Controlled stock on hand"
        description="Current holding by batch — the physical count an inspection is checked against."
        className="mt-5"
        bodyClassName={onHand.length === 0 ? "p-4" : "p-0"}
      >
        {onHand.length === 0 ? (
          <EmptyState title="No controlled stock held" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Product</Th>
                <Th>Batch</Th>
                <Th>Location</Th>
                <Th>Expiry</Th>
                <Th className="text-right">On hand</Th>
              </tr>
            </thead>
            <tbody>
              {onHand.map((row) => (
                <tr key={`${row.batch.batchNumber}:${row.branch.name}`} className="hover:bg-canvas">
                  <Td>
                    <Link
                      href={`/products/${row.batch.product.id}`}
                      className="font-medium text-ink hover:text-brand hover:underline"
                    >
                      {row.batch.product.genericName}
                    </Link>
                    {row.batch.product.strength ? (
                      <span className="block text-xs text-ink-soft">
                        {row.batch.product.strength}
                      </span>
                    ) : null}
                  </Td>
                  <Td className="numeric text-xs text-ink-soft">{row.batch.batchNumber}</Td>
                  <Td className="text-xs text-ink-soft">{row.branch.name}</Td>
                  <Td className="text-xs text-ink-soft">{formatDate(row.batch.expiryDate)}</Td>
                  <Td className="numeric text-right font-medium">{row.quantity}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
