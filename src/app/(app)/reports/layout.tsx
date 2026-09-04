import { Suspense } from "react";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import { ReportNav, type ReportTab } from "./report-nav";

export default async function ReportsLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePermission("reports.view");

  const tabs: ReportTab[] = [
    { href: "/reports", label: "Overview" },
    { href: "/reports/sales", label: "Sales" },
    { href: "/reports/inventory", label: "Stock status" },
    ...(can(user.role, "reports.financial")
      ? [{ href: "/reports/financial", label: "Financial" }]
      : []),
    { href: "/reports/controlled", label: "Controlled register" },
  ];

  return (
    <>
      {/* useSearchParams needs a Suspense boundary during static rendering. */}
      <Suspense fallback={<div className="mb-5 h-10 border-b border-line" />}>
        <ReportNav tabs={tabs} />
      </Suspense>
      {children}
    </>
  );
}
