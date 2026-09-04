import type { Permission } from "@/lib/permissions";

export type NavItem = {
  href: string;
  label: string;
  permission: Permission;
  /** Match nested routes too (e.g. /products/new). */
  exact?: boolean;
};

export type NavGroup = {
  label: string;
  items: NavItem[];
};

export const NAV: NavGroup[] = [
  {
    label: "Overview",
    items: [{ href: "/dashboard", label: "Dashboard", permission: "dashboard.view", exact: true }],
  },
  {
    label: "Retail",
    items: [
      { href: "/pos", label: "Point of Sale", permission: "pos.operate" },
      { href: "/sales", label: "Sales & Receipts", permission: "sale.view" },
      { href: "/customers", label: "Customers", permission: "customer.view" },
    ],
  },
  {
    label: "Wholesale",
    items: [
      { href: "/wholesale", label: "Orders", permission: "wholesale.view" },
      { href: "/clients", label: "Business Clients", permission: "client.view" },
      { href: "/invoices", label: "Invoices & AR", permission: "invoice.view" },
    ],
  },
  {
    label: "Inventory",
    items: [
      { href: "/inventory", label: "Stock on Hand", permission: "inventory.view", exact: true },
      { href: "/inventory/batches", label: "Batches & Expiry", permission: "inventory.view" },
      { href: "/inventory/movements", label: "Stock Ledger", permission: "inventory.view" },
      { href: "/products", label: "Product Catalog", permission: "product.view" },
    ],
  },
  {
    label: "Procurement",
    items: [
      { href: "/procurement", label: "Purchase Orders", permission: "procurement.view" },
      { href: "/suppliers", label: "Suppliers", permission: "procurement.view" },
    ],
  },
  {
    label: "Insight",
    items: [{ href: "/reports", label: "Reports", permission: "reports.view" }],
  },
  {
    label: "Administration",
    items: [
      { href: "/admin/users", label: "Users & Roles", permission: "admin.users" },
      { href: "/admin/branches", label: "Business Location", permission: "admin.branches" },
      { href: "/admin/audit", label: "Audit Trail", permission: "audit.view" },
    ],
  },
];
