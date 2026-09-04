# Pharmacy Management System

A standalone pharmacy system for a **single premises trading through two channels** — a retail
counter and a wholesale/distribution desk — drawing on one shared pool of stock, with batch/expiry
tracking, FEFO dispensing and a full audit trail. Built with Next.js (App Router), Prisma and
PostgreSQL.

`Branch` is kept as a dimension in the schema (architecture section 7) with a single row, so the
system presents as one location while leaving room to add a second later without reshaping data.

The design this implements is documented in
[`docs/pharmacy_system_architecture.md`](docs/pharmacy_system_architecture.md).

## What's in it

| Area | Covers |
| --- | --- |
| **Retail POS** | Cart-based sales, barcode/name search, FEFO batch selection with reason-coded override, cash/card/mobile money, receipt printing, voids |
| **Wholesale** | Business clients with credit limits, order approval, picking, dispatch, invoicing on terms, part payments |
| **Inventory** | Batch and expiry tracking, FEFO allocation, reason-coded adjustments, a full stock-movement ledger |
| **Procurement** | Suppliers, purchase orders, goods received notes that create batches and book stock in |
| **Finance** | Receipts and invoices, receivables aging, margin by product using the batch cost that actually left the shelf |
| **Reports** | Sales by day/product/channel, stock status with fast and slow movers, financial summary, controlled-substances register |
| **Admin** | Users and roles, business-location details, and an audit trail covering sign-ins, denials and every state change |

## Requirements

- Node.js 20+
- PostgreSQL 14+

## Setup

**1. Install dependencies**

```bash
npm install
```

**2. Create the database and its role**

The app connects as a dedicated `pharmacy` role. As a Postgres superuser:

```sql
CREATE ROLE pharmacy WITH LOGIN PASSWORD 'pharmacy';
CREATE DATABASE pharmacy OWNER pharmacy;
```

On Windows with a standard PostgreSQL install, that is:

```bash
psql -U postgres -c "CREATE ROLE pharmacy WITH LOGIN PASSWORD 'pharmacy';"
psql -U postgres -c "CREATE DATABASE pharmacy OWNER pharmacy;"
```

**3. Configure the environment**

```bash
cp .env.example .env
```

Then set `AUTH_SECRET` to a random value, and adjust `DATABASE_URL` if you used different
credentials:

```bash
openssl rand -base64 32
```

**4. Apply the schema and generate the client**

```bash
npx prisma migrate deploy
npx prisma generate
```

Use `npx prisma migrate dev --name <change>` instead when you have changed `schema.prisma` and want
a new migration.

**5. Seed demo data (optional, but recommended)**

```bash
npx prisma db seed
```

This wipes the database and rebuilds it as a small working pharmacy: the business location, one
user per role, a 24-product catalog, a month of retail counter trading, wholesale orders in every
state, and part-paid and overdue invoices — enough for every screen and report to show real data.
Retail and wholesale draw on the same stock, so the seeded history shows them competing for it.

Seeded sign-ins (password `pharmacy123` for all):

| Email | Role |
| --- | --- |
| `admin@pharmacy.test` | Super Admin |
| `manager@pharmacy.test` | Branch Manager |
| `pharmacist@pharmacy.test` | Pharmacist |
| `cashier@pharmacy.test` | Cashier |
| `warehouse@pharmacy.test` | Warehouse Staff |
| `sales@pharmacy.test` | Sales Rep |
| `accounts@pharmacy.test` | Accountant |

**6. Run it**

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Scripts

| Command | Does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm run start` | Serve the production build |
| `npm run lint` | ESLint |
| `npx prisma studio` | Browse the database |
| `npx prisma db seed` | Reset and reseed demo data |

## How it is put together

```
src/
  app/(auth)/          Sign-in
  app/(app)/           Every authenticated screen, one folder per module
  components/          Shared UI primitives, forms, filters, status badges
  lib/                 Auth helpers, permissions, money and date formatting, document numbering
  server/              Business logic: the stock ledger, credit exposure, audit trail, reports
  generated/prisma/    Prisma client (generated — do not edit)
prisma/
  schema.prisma        The database schema
  seed.ts              Demo data
```

Three rules hold the system together, and are worth knowing before changing anything:

- **Permissions are enforced server-side.** `src/lib/permissions.ts` declares them; the proxy
  (`src/proxy.ts`) and page shells use them for navigation, but `authorize()` inside each server
  action is the real gate. Hiding a button is never the control.
- **Stock only moves through the ledger.** `applyMovement()` in `src/server/inventory.ts` is the
  only code that writes `Stock.quantity`, and it always writes the matching `StockMovement` in the
  same transaction. Nothing else may touch stock directly.
- **One location, two channels.** Every user is assigned to the single `Branch`, so branch filters
  and location columns hide themselves throughout the UI. The code still handles the multi-location
  case, which is what makes adding a second site a data change rather than a rewrite.
- **Money is `Decimal` in the database and a rounded `number` everywhere else.** Values are
  normalised through `src/lib/money.ts` when they cross out of a server module, because Prisma's
  `Decimal` does not survive the boundary into a client component.
