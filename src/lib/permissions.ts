import { RoleName } from "@/generated/prisma/enums";

/**
 * Role-based access control (architecture section 3.8).
 *
 * Permissions are declared once here and consumed by the proxy, the page
 * shells and every server action. A server action must never trust the UI —
 * `requirePermission` in `auth-helpers.ts` is the real gate.
 */
export const PERMISSIONS = [
  "dashboard.view",

  "pos.operate",
  "sale.view",
  "sale.void",
  "sale.discount",
  "controlled.approve",

  "product.view",
  "product.manage",
  "product.price",

  "inventory.view",
  "inventory.adjust",

  "procurement.view",
  "procurement.manage",
  "procurement.receive",
  "supplier.manage",

  "customer.view",
  "customer.manage",

  "client.view",
  "client.manage",
  "client.credit",

  "wholesale.view",
  "wholesale.create",
  "wholesale.approve",
  "wholesale.fulfil",

  "invoice.view",
  "invoice.manage",
  "payment.record",

  "reports.view",
  "reports.financial",

  "admin.users",
  "admin.branches",
  "audit.view",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ALL: Permission[] = [...PERMISSIONS];

const ROLE_PERMISSIONS: Record<RoleName, Permission[]> = {
  SUPER_ADMIN: ALL,

  BRANCH_MANAGER: [
    "dashboard.view",
    "pos.operate",
    "sale.view",
    "sale.void",
    "sale.discount",
    "product.view",
    "product.manage",
    "product.price",
    "inventory.view",
    "inventory.adjust",
    "procurement.view",
    "procurement.manage",
    "procurement.receive",
    "supplier.manage",
    "customer.view",
    "customer.manage",
    "client.view",
    "client.manage",
    "wholesale.view",
    "wholesale.create",
    "wholesale.approve",
    "wholesale.fulfil",
    "invoice.view",
    "invoice.manage",
    "payment.record",
    "reports.view",
    "reports.financial",
    "audit.view",
  ],

  // Only a pharmacist may sign off controlled-substance dispensing (section 6).
  PHARMACIST: [
    "dashboard.view",
    "pos.operate",
    "sale.view",
    "sale.discount",
    "controlled.approve",
    "product.view",
    "inventory.view",
    "inventory.adjust",
    "procurement.view",
    "customer.view",
    "customer.manage",
    "reports.view",
  ],

  CASHIER: [
    "dashboard.view",
    "pos.operate",
    "sale.view",
    "product.view",
    "inventory.view",
    "customer.view",
    "customer.manage",
  ],

  WAREHOUSE_STAFF: [
    "dashboard.view",
    "product.view",
    "inventory.view",
    "inventory.adjust",
    "procurement.view",
    "procurement.receive",
    "wholesale.view",
    "wholesale.fulfil",
  ],

  SALES_REP: [
    "dashboard.view",
    "product.view",
    "inventory.view",
    "client.view",
    "client.manage",
    "wholesale.view",
    "wholesale.create",
    "invoice.view",
    "reports.view",
  ],

  ACCOUNTANT: [
    "dashboard.view",
    "sale.view",
    "product.view",
    "product.price",
    "inventory.view",
    "procurement.view",
    "customer.view",
    "client.view",
    "client.credit",
    "wholesale.view",
    "invoice.view",
    "invoice.manage",
    "payment.record",
    "reports.view",
    "reports.financial",
    "audit.view",
  ],
};

export function permissionsFor(role: RoleName): Permission[] {
  return ROLE_PERMISSIONS[role] ?? [];
}

export function can(role: RoleName | undefined | null, permission: Permission): boolean {
  if (!role) return false;
  return permissionsFor(role).includes(permission);
}

export function canAny(role: RoleName | undefined | null, permissions: Permission[]): boolean {
  return permissions.some((p) => can(role, p));
}

export const ROLE_LABELS: Record<RoleName, string> = {
  SUPER_ADMIN: "Super Admin",
  BRANCH_MANAGER: "Branch Manager",
  PHARMACIST: "Pharmacist",
  CASHIER: "Cashier / POS Operator",
  WAREHOUSE_STAFF: "Warehouse Staff",
  SALES_REP: "Sales Rep",
  ACCOUNTANT: "Accountant",
};

/**
 * Route prefix -> permission required to open it. Longest prefix wins, so a
 * nested route can be stricter than its parent.
 */
export const ROUTE_PERMISSIONS: Array<[string, Permission]> = [
  ["/pos", "pos.operate"],
  ["/sales", "sale.view"],
  ["/products", "product.view"],
  ["/inventory", "inventory.view"],
  ["/procurement", "procurement.view"],
  ["/suppliers", "procurement.view"],
  ["/customers", "customer.view"],
  ["/clients", "client.view"],
  ["/wholesale", "wholesale.view"],
  ["/invoices", "invoice.view"],
  ["/reports", "reports.view"],
  ["/admin/audit", "audit.view"],
  ["/admin/branches", "admin.branches"],
  ["/admin", "admin.users"],
  ["/dashboard", "dashboard.view"],
];

export function permissionForPath(pathname: string): Permission | null {
  const match = ROUTE_PERMISSIONS.filter(([prefix]) => pathname.startsWith(prefix)).sort(
    (a, b) => b[0].length - a[0].length,
  )[0];
  return match ? match[1] : null;
}
