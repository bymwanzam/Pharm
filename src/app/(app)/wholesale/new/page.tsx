import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth-helpers";
import { can } from "@/lib/permissions";
import { Alert, ButtonLink, PageHeader } from "@/components/ui";
import { toNumber } from "@/lib/money";
import { availabilityMap } from "@/server/inventory";
import { creditPosition } from "@/server/credit";
import { BranchType } from "@/generated/prisma/enums";
import { NewWholesaleOrderForm } from "./form";

export const metadata = { title: "New Wholesale Order" };

export default async function NewWholesaleOrderPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requirePermission("wholesale.create");
  const params = await searchParams;

  const [clients, products, branches] = await Promise.all([
    db.businessClient.findMany({ where: { isActive: true }, orderBy: { businessName: "asc" } }),
    db.product.findMany({ where: { isActive: true }, orderBy: { genericName: "asc" } }),
    db.branch.findMany({
      where: { isActive: true },
      orderBy: [{ type: "asc" }, { name: "asc" }],
    }),
  ]);

  if (clients.length === 0 || products.length === 0) {
    return (
      <>
        <PageHeader title="New Wholesale Order" />
        <Alert tone="warn" title="Set up clients and products first">
          You need at least one active business client and one active product to take an order.
        </Alert>
      </>
    );
  }

  // Default the fulfilling location to a warehouse where possible.
  const defaultBranch =
    user.branchId ??
    branches.find((branch) => branch.type === BranchType.WAREHOUSE)?.id ??
    branches[0]?.id ??
    "";

  const availability = await availabilityMap(
    products.map((product) => product.id),
    defaultBranch,
  );

  // Credit headroom for each client, so the rep sees the constraint up front.
  const positions = await Promise.all(
    clients.map(async (client) => ({
      id: client.id,
      position: await creditPosition(client.id),
    })),
  );
  const positionById = new Map(positions.map((entry) => [entry.id, entry.position]));

  return (
    <>
      <PageHeader
        title="New Wholesale Order"
        subtitle="Orders start as pending approval. Credit headroom is checked before they can be picked."
        actions={<ButtonLink href="/wholesale">Back to orders</ButtonLink>}
      />
      <NewWholesaleOrderForm
        canOverrideCredit={can(user.role, "wholesale.approve")}
        lockedBranchId={user.branchId}
        defaultClientId={params.client ?? ""}
        branches={branches.map((branch) => ({
          id: branch.id,
          name: branch.name,
          type: branch.type,
        }))}
        clients={clients.map((client) => {
          const position = positionById.get(client.id)!;
          return {
            id: client.id,
            name: client.businessName,
            terms: client.paymentTerms,
            creditLimit: position.creditLimit,
            available: position.available,
          };
        })}
        products={products.map((product) => ({
          id: product.id,
          label: product.genericName,
          sublabel:
            [product.brandName, product.strength].filter(Boolean).join(" · ") || product.sku,
          price: toNumber(product.wholesalePrice),
          unitOfMeasure: product.unitOfMeasure,
          isControlled: product.isControlled,
          available: availability[product.id] ?? 0,
        }))}
      />
    </>
  );
}
