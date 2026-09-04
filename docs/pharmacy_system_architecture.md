# Standalone Pharmacy Management System — Architecture & Database Design

**Scope:** Retail (walk-in/POS) + Wholesale/Distribution, fully independent of any hospital/clinic system.

---

## 1. Goals & Design Principles

- **Standalone** — no dependency on a hospital EMR/HAMS-style system; prescriptions (if any) are entered manually by the pharmacist, not pulled from a clinical record.
- **Two sales channels, one inventory** — retail counter sales and wholesale/distribution orders both draw from the same stock, so stock levels stay accurate across channels.
- **Multi-location** — supports a distribution warehouse plus one or more retail branches, with stock transfers between them.
- **Batch/expiry aware** — every unit of stock is tracked at the batch level (FEFO dispensing logic).
- **Financially complete** — handles cash, card, mobile money, and wholesale credit/terms, with proper invoicing and reconciliation.

---

## 2. High-Level Architecture

```
                         ┌─────────────────────────┐
                         │        Web App           │
                         │  (Next.js, App Router)    │
                         └────────────┬─────────────┘
                                      │
        ┌─────────────────────────────┼─────────────────────────────┐
        │                             │                             │
 ┌──────────────┐            ┌───────────────┐             ┌───────────────┐
 │  Retail POS   │            │  Wholesale /   │             │  Admin/Back    │
 │  (in-branch)  │            │  Distribution  │             │  Office        │
 │               │            │  Ordering      │             │  (Inventory,   │
 │               │            │  Portal        │             │  Reports, HR)  │
 └──────┬────────┘            └───────┬────────┘             └───────┬────────┘
        │                             │                              │
        └─────────────────────────────┼──────────────────────────────┘
                                       │
                             ┌───────────────────┐
                             │   API / Server     │
                             │   Actions Layer     │
                             │  (Next.js server     │
                             │   actions + REST)    │
                             └─────────┬───────────┘
                                       │
                             ┌───────────────────┐
                             │   PostgreSQL DB     │
                             │   (via Prisma ORM)   │
                             └───────────────────┘
```

**Recommended stack** (kept consistent with a Next.js/Prisma/PostgreSQL approach for maintainability and familiarity):
- **Frontend/Backend:** Next.js (App Router), TypeScript
- **ORM:** Prisma
- **Database:** PostgreSQL
- **Auth:** NextAuth (credentials-based, role-based access control)
- **Deployment:** Docker Compose (Postgres) + systemd services, or containerized cloud deployment
- **Optional integrations:** Mobile money API (e.g., Paystack/Hubtel for Ghana), barcode scanner (USB HID, no special driver needed), receipt printer (ESC/POS via browser print or local print service)

---

## 3. Core Modules

### 3.1 Product & Inventory
- Drug/product catalog (generic + brand names, dosage form, strength, category, controlled-substance flag)
- Multi-location stock (per warehouse/branch)
- Batch & expiry tracking with FEFO dispensing
- Stock adjustments (damage, loss, returns, expiry write-off)
- Stock transfer between branches/warehouse

### 3.2 Procurement
- Supplier management
- Purchase orders → Goods Received Notes (GRN) → stock intake
- Supplier invoices & payment tracking

### 3.3 Retail POS
- Walk-in sales (OTC and pharmacist-entered prescription items)
- Cart-based multi-item transactions
- Real-time stock deduction, FEFO batch selection
- Cash / card / mobile money payment
- Receipt printing

### 3.4 Wholesale / Distribution
- Business customer accounts (other pharmacies, clinics, institutions)
- Credit terms & credit limits per account
- Bulk order placement (portal or back-office entry)
- Delivery/dispatch tracking
- Wholesale invoicing (with payment terms, not always paid at point of sale)
- Statements of account / aging reports

### 3.5 Customer Management
- **Retail customers** — optional record (loyalty, chronic refill tracking); most retail sales can be anonymous/walk-in
- **Wholesale/business clients** — mandatory record with credit terms, billing address, contact person

### 3.6 Billing & Finance
- Price lists: retail price, wholesale price (tiered by volume/customer type)
- Discounts & promotions
- Invoicing (retail receipt vs. wholesale invoice with due date)
- Payment recording & reconciliation
- Accounts receivable aging (for wholesale credit customers)

### 3.7 Reporting & Analytics
- Stock status (on hand, near-expiry, stockouts, slow/fast movers)
- Sales reports (by branch, by channel, by product, by period)
- Financial reports (revenue, outstanding receivables, profit margin by product)
- Regulatory reports (controlled substances register)

### 3.8 Users & Access Control
- Roles: Super Admin, Branch Manager, Pharmacist, Cashier/POS Operator, Warehouse Staff, Sales Rep (wholesale), Accountant
- Permission-gated actions (e.g., only Pharmacist can approve controlled substance dispensing)
- Full audit trail on stock and financial transactions

---

## 4. Database Schema (Prisma-style)

Entities are grouped by module. Relationships are described first, followed by the full Prisma schema.

### 4.1 Entity Relationship Summary

- `Branch` (1) ──< `Stock` (many) — each branch/warehouse holds its own stock of each batch
- `Product` (1) ──< `Batch` (many) — a product has many batches (different expiry/supplier deliveries)
- `Batch` (1) ──< `Stock` (many, per branch) — a batch's quantity is tracked per branch
- `Supplier` (1) ──< `PurchaseOrder` (many) ──< `PurchaseOrderItem` (many) → `GoodsReceivedNote`
- `Customer` (1, optional for retail) ──< `Sale` (many)
- `BusinessClient` (1) ──< `WholesaleOrder` (many) ──< `WholesaleOrderItem` (many)
- `Sale` (1) ──< `SaleItem` (many) — each linked to a specific `Batch` for FEFO traceability
- `User` (1) ──< `Sale`, `WholesaleOrder`, `StockMovement` — for audit trail
- `StockMovement` — a single ledger table logging every stock change (sale, purchase, transfer, adjustment) for full traceability

### 4.2 Prisma Schema

See the accompanying `schema.prisma` file for the full, ready-to-use schema. Summary of models included:

```
Branch, User, Role
Supplier, PurchaseOrder, PurchaseOrderItem, GoodsReceivedNote
Product, ProductCategory, Batch, Stock, StockMovement, StockTransfer
Customer, BusinessClient
Sale, SaleItem, Payment
WholesaleOrder, WholesaleOrderItem, Invoice, InvoicePayment
```

---

## 5. Key Workflows

### 5.1 Retail Sale
```
Cashier opens new sale
  → scans/selects products
  → system auto-selects batch by FEFO, checks stock availability
  → applies pricing (retail price list)
  → customer pays (cash/card/mobile money)
  → Sale + SaleItems recorded, Stock decremented, StockMovement logged
  → receipt printed
```

### 5.2 Wholesale Order
```
Business client places order (portal or sales rep enters manually)
  → system checks credit limit / available balance
  → order reviewed & approved by back office
  → items picked from warehouse stock (FEFO), StockMovement logged
  → Invoice generated with payment terms (e.g., Net 30)
  → delivery dispatched, marked fulfilled
  → payments recorded against invoice over time (partial payments allowed)
```

### 5.3 Procurement
```
Purchase Order created for Supplier
  → goods arrive → Goods Received Note created
  → new Batch(es) created with expiry date, quantity, unit cost
  → Stock increased at receiving branch/warehouse
  → StockMovement logged (type: PURCHASE_IN)
```

### 5.4 Stock Transfer (Warehouse → Branch)
```
Warehouse staff initiates transfer of Batch X, quantity Y, to Branch B
  → Stock decremented at warehouse, StockMovement logged (TRANSFER_OUT)
  → Branch confirms receipt
  → Stock incremented at branch, StockMovement logged (TRANSFER_IN)
```

---

## 6. Key Business Rules

- **No sale/dispatch can exceed available stock** — validated at the database/application layer before committing a transaction.
- **FEFO enforced** — batch selection always defaults to the earliest expiry date with available stock; manual override requires a reason code (e.g., customer preference).
- **Controlled substances** require a secondary approval (Pharmacist sign-off) before the sale/dispatch is finalized.
- **Wholesale credit limits** are enforced — an order that would exceed a business client's credit limit is blocked pending manager approval.
- **Every stock change is logged** in `StockMovement` — no direct edits to `Stock.quantity` are allowed outside of this ledger, ensuring a full audit trail.
- **Expiry alerts** — batches expiring within a configurable window (e.g., 90 days) are flagged for prioritized sale, discounting, or return to supplier.
- **Price list versioning** — historical prices are preserved so past invoices remain accurate even after price changes.

---

## 7. Multi-Branch / Multi-Tenant Consideration

> **Implemented:** this build runs as a **single business at one premises**, serving both retail
> counter customers and wholesale clients from one pool of stock. Following the recommendation
> below, `Branch` is retained as a dimension holding exactly one row rather than being removed, so
> a second location remains a data change rather than a schema migration. Stock transfers are not
> part of the build, since there is nowhere to transfer between.


Since this is standalone (not tied to a single hospital), consider from the start whether this will run as:
- **Single business, multiple branches** (one database, `Branch` as a dimension) — simplest, recommended starting point.
- **Multi-tenant SaaS** (multiple pharmacy businesses on one deployment) — would require an additional `Organization`/`Tenant` model at the top of the hierarchy, with all data scoped by tenant. This is a bigger architectural decision — flag it now if it's a possibility, since retrofitting multi-tenancy later is significantly more work than designing for it up front.

---

## 8. Deployment Considerations

- **Offline resilience at POS:** retail counters need to keep functioning during brief internet/network outages if hosted centrally — consider a local caching/queuing layer for sales that sync once connectivity returns, especially for distribution to branches without reliable internet.
- **Receipt/label printing:** typically via browser print dialogs to thermal printers, or a small local print-service bridge.
- **Backups:** automated PostgreSQL backups, especially given financial data (sales, invoices, receivables).
- **Data retention:** controlled substance records often have regulatory retention requirements — confirm local pharmacy board rules.

---

*Next step: review the accompanying `schema.prisma` file for the full database schema ready to drop into a Prisma project.*
