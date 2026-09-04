import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { Alert, Card, EmptyState, PageHeader, Stat } from "@/components/ui";
import { formatNumber } from "@/lib/money";
import { BusinessLocationForm, type BranchValues } from "./branch-forms";

export const metadata = { title: "Business Location" };

export default async function BusinessLocationPage() {
  await requirePermission("admin.branches");

  // Single-site pharmacy: the oldest branch record is the premises. If a second
  // ever exists, say so plainly rather than silently editing only the first.
  const [branches, staffCount, stockUnits, salesCount] = await Promise.all([
    db.branch.findMany({ orderBy: { createdAt: "asc" } }),
    db.user.count({ where: { isActive: true } }),
    db.stock.aggregate({ _sum: { quantity: true }, where: { quantity: { gt: 0 } } }),
    db.sale.count({ where: { isVoided: false } }),
  ]);

  const branch = branches[0];

  if (!branch) {
    return (
      <>
        <PageHeader title="Business Location" />
        <Card>
          <EmptyState
            title="No location on record"
            description="Seed the database or create a location before trading. Sales, stock and orders are all recorded against it."
          />
        </Card>
      </>
    );
  }

  const values: BranchValues = {
    id: branch.id,
    name: branch.name,
    code: branch.code,
    type: branch.type,
    address: branch.address ?? "",
    phone: branch.phone ?? "",
    isActive: branch.isActive,
  };

  return (
    <>
      <PageHeader
        title="Business Location"
        subtitle="The premises you trade from. Retail counter sales and wholesale distribution both draw on this location's stock."
      />

      {branches.length > 1 ? (
        <div className="mb-5">
          <Alert tone="warn" title="More than one location on record">
            This system is set up for a single site, but {branches.length} locations exist. Only the
            oldest is shown here — the others still hold stock and appear in reports.
          </Alert>
        </div>
      ) : null}

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <Stat label="Active staff" value={staffCount} hint="Across every role" />
        <Stat
          label="Units on hand"
          value={formatNumber(stockUnits._sum.quantity ?? 0)}
          hint="Serving both the counter and wholesale"
        />
        <Stat label="Sales recorded" value={formatNumber(salesCount)} hint="Excluding voided" />
      </div>

      <Card
        title="Location details"
        description="Used on receipts, invoices and every generated document number."
      >
        <BusinessLocationForm values={values} />
      </Card>
    </>
  );
}
