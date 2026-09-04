/**
 * Development seed — a small but complete pharmacy.
 *
 * Creates the single business location, one user per role, a working catalog,
 * and a month of trading history (purchases, retail counter sales, wholesale
 * orders and part-paid invoices) so every screen and report has real data.
 *
 * The pharmacy trades from one premises, serving walk-in retail customers and
 * wholesale/distribution clients out of the same pool of stock.
 *
 * Stock is never written directly: like the app, this script only changes
 * `Stock.quantity` through `move()`, which writes the matching `StockMovement`
 * in the same transaction (architecture section 6).
 *
 * Run with:  npx prisma db seed
 */
import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import {
  AuditCategory,
  AuditOutcome,
  BranchType,
  DosageForm,
  InvoiceStatus,
  PaymentMethod,
  PurchaseOrderStatus,
  RoleName,
  StockMovementType,
  WholesaleOrderStatus,
} from "../src/generated/prisma/enums";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is not set. Copy .env.example to .env first.");
}

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

/** Shared demo password. Fine for a local database, never for a real one. */
const DEMO_PASSWORD = "pharmacy123";

// Deterministic pseudo-randomness, so re-seeding gives the same history.
let rngState = 20260903;
function random(): number {
  rngState = (rngState * 1664525 + 1013904223) % 4294967296;
  return rngState / 4294967296;
}
function pick<T>(items: T[]): T {
  return items[Math.floor(random() * items.length)];
}
function between(min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1));
}

function daysAgo(days: number, hour = 10): Date {
  const date = new Date();
  date.setDate(date.getDate() - days);
  date.setHours(hour, between(0, 59), 0, 0);
  return date;
}
function daysAhead(days: number): Date {
  const date = new Date();
  date.setDate(date.getDate() + days);
  date.setHours(0, 0, 0, 0);
  return date;
}
function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
function stamp(date: Date): string {
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

/**
 * The only path that changes stock — mirrors `applyMovement` in
 * `src/server/inventory.ts` so the seeded ledger reconciles with the balances.
 */
async function move(input: {
  batchId: string;
  branchId: string;
  type: StockMovementType;
  quantity: number;
  userId: string;
  reason?: string;
  referenceId?: string;
  at?: Date;
}) {
  const existing = await db.stock.findUnique({
    where: { batchId_branchId: { batchId: input.batchId, branchId: input.branchId } },
  });

  if (existing) {
    const next = existing.quantity + input.quantity;
    if (next < 0) {
      throw new Error(
        `Seed would oversell batch ${input.batchId}: ${existing.quantity} on hand, ${input.quantity} requested.`,
      );
    }
    await db.stock.update({ where: { id: existing.id }, data: { quantity: next } });
  } else {
    if (input.quantity < 0) throw new Error("Seed cannot take stock from an empty location.");
    await db.stock.create({
      data: { batchId: input.batchId, branchId: input.branchId, quantity: input.quantity },
    });
  }

  await db.stockMovement.create({
    data: {
      batchId: input.batchId,
      branchId: input.branchId,
      type: input.type,
      quantity: input.quantity,
      reason: input.reason ?? null,
      userId: input.userId,
      referenceId: input.referenceId ?? null,
      createdAt: input.at ?? new Date(),
    },
  });
}

/** Wipe in dependency order so the seed is repeatable. */
async function reset() {
  await db.auditLog.deleteMany();
  await db.invoicePayment.deleteMany();
  await db.invoice.deleteMany();
  await db.wholesaleOrderItem.deleteMany();
  await db.wholesaleOrder.deleteMany();
  await db.payment.deleteMany();
  await db.saleItem.deleteMany();
  await db.sale.deleteMany();
  await db.stockTransfer.deleteMany();
  await db.stockMovement.deleteMany();
  await db.stock.deleteMany();
  await db.priceHistory.deleteMany();
  await db.batch.deleteMany();
  await db.goodsReceivedNote.deleteMany();
  await db.purchaseOrderItem.deleteMany();
  await db.purchaseOrder.deleteMany();
  await db.product.deleteMany();
  await db.productCategory.deleteMany();
  await db.supplier.deleteMany();
  await db.businessClient.deleteMany();
  await db.customer.deleteMany();
  await db.user.deleteMany();
  await db.branch.deleteMany();
}

async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to seed a production database.");
  }

  console.log("Clearing existing data…");
  await reset();

  // ----------------------------------------------------------
  // The premises
  //
  // This is a single-location pharmacy that runs both a retail counter and a
  // wholesale/distribution desk out of the same building, drawing on one pool
  // of stock. `Branch` is kept as a dimension (architecture section 7) so a
  // second location can be added later without reshaping the schema, but the
  // system is seeded and presented as one place.
  // ----------------------------------------------------------
  console.log("Creating the business location…");
  const branch = await db.branch.create({
    data: {
      name: "Main Pharmacy",
      code: "MAIN",
      type: BranchType.RETAIL,
      address: "Oxford Street, Osu, Accra",
      phone: "030 277 4520",
    },
  });

  // ----------------------------------------------------------
  // Users — one per role, all working at the one location
  // ----------------------------------------------------------
  console.log("Creating users…");
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);

  const [admin, manager, pharmacist, cashier, warehouseStaff, salesRep, accountant] =
    await Promise.all(
      (
        [
          ["Ama Boateng", "admin@pharmacy.test", RoleName.SUPER_ADMIN],
          ["Kwesi Mensah", "manager@pharmacy.test", RoleName.BRANCH_MANAGER],
          ["Dr. Efua Asante", "pharmacist@pharmacy.test", RoleName.PHARMACIST],
          ["Yaw Owusu", "cashier@pharmacy.test", RoleName.CASHIER],
          ["Kofi Danso", "warehouse@pharmacy.test", RoleName.WAREHOUSE_STAFF],
          ["Abena Nkrumah", "sales@pharmacy.test", RoleName.SALES_REP],
          ["Nii Armah", "accounts@pharmacy.test", RoleName.ACCOUNTANT],
        ] as const
      ).map(([name, email, role]) =>
        db.user.create({ data: { name, email, role, branchId: branch.id, passwordHash } }),
      ),
    );

  // ----------------------------------------------------------
  // Catalog
  // ----------------------------------------------------------
  console.log("Creating catalog…");
  const categoryNames = [
    "Analgesics",
    "Antibiotics",
    "Antimalarials",
    "Cardiovascular",
    "Antidiabetics",
    "Respiratory",
    "Gastrointestinal",
    "Vitamins & Supplements",
    "Controlled Substances",
  ];
  const categories = new Map<string, string>();
  for (const name of categoryNames) {
    const category = await db.productCategory.create({ data: { name } });
    categories.set(name, category.id);
  }

  type ProductSeed = {
    sku: string;
    generic: string;
    brand?: string;
    category: string;
    form: DosageForm;
    strength?: string;
    unit: string;
    controlled?: boolean;
    reorder: number;
    cost: number;
    retail: number;
    wholesale: number;
  };

  const productSeeds: ProductSeed[] = [
    { sku: "PARA-500-T", generic: "Paracetamol", brand: "Panadol", category: "Analgesics", form: DosageForm.TABLET, strength: "500mg", unit: "tablet", reorder: 400, cost: 0.35, retail: 0.8, wholesale: 0.55 },
    { sku: "IBU-400-T", generic: "Ibuprofen", brand: "Brufen", category: "Analgesics", form: DosageForm.TABLET, strength: "400mg", unit: "tablet", reorder: 300, cost: 0.42, retail: 1.0, wholesale: 0.68 },
    { sku: "DICLO-50-T", generic: "Diclofenac", brand: "Voltaren", category: "Analgesics", form: DosageForm.TABLET, strength: "50mg", unit: "tablet", reorder: 200, cost: 0.5, retail: 1.2, wholesale: 0.82 },
    { sku: "AMOX-500-C", generic: "Amoxicillin", brand: "Amoxil", category: "Antibiotics", form: DosageForm.CAPSULE, strength: "500mg", unit: "capsule", reorder: 300, cost: 0.9, retail: 2.1, wholesale: 1.45 },
    { sku: "AZITH-500-T", generic: "Azithromycin", brand: "Zithromax", category: "Antibiotics", form: DosageForm.TABLET, strength: "500mg", unit: "tablet", reorder: 120, cost: 3.2, retail: 7.5, wholesale: 5.2 },
    { sku: "CIPRO-500-T", generic: "Ciprofloxacin", category: "Antibiotics", form: DosageForm.TABLET, strength: "500mg", unit: "tablet", reorder: 150, cost: 1.1, retail: 2.6, wholesale: 1.8 },
    { sku: "AMOX-SUS-125", generic: "Amoxicillin Suspension", category: "Antibiotics", form: DosageForm.SYRUP, strength: "125mg/5ml", unit: "bottle", reorder: 60, cost: 8.5, retail: 18.0, wholesale: 13.0 },
    { sku: "ACT-AL-20", generic: "Artemether/Lumefantrine", brand: "Coartem", category: "Antimalarials", form: DosageForm.TABLET, strength: "20/120mg", unit: "tablet", reorder: 400, cost: 1.4, retail: 3.2, wholesale: 2.2 },
    { sku: "ARTES-INJ", generic: "Artesunate Injection", category: "Antimalarials", form: DosageForm.INJECTION, strength: "60mg", unit: "vial", reorder: 40, cost: 22.0, retail: 48.0, wholesale: 34.0 },
    { sku: "AMLO-5-T", generic: "Amlodipine", brand: "Norvasc", category: "Cardiovascular", form: DosageForm.TABLET, strength: "5mg", unit: "tablet", reorder: 250, cost: 0.55, retail: 1.35, wholesale: 0.9 },
    { sku: "LISIN-10-T", generic: "Lisinopril", category: "Cardiovascular", form: DosageForm.TABLET, strength: "10mg", unit: "tablet", reorder: 200, cost: 0.6, retail: 1.5, wholesale: 1.0 },
    { sku: "ATOR-20-T", generic: "Atorvastatin", brand: "Lipitor", category: "Cardiovascular", form: DosageForm.TABLET, strength: "20mg", unit: "tablet", reorder: 180, cost: 1.3, retail: 3.1, wholesale: 2.1 },
    { sku: "METF-500-T", generic: "Metformin", brand: "Glucophage", category: "Antidiabetics", form: DosageForm.TABLET, strength: "500mg", unit: "tablet", reorder: 300, cost: 0.4, retail: 1.0, wholesale: 0.65 },
    { sku: "INSUL-MIX", generic: "Insulin (Mixtard 30/70)", category: "Antidiabetics", form: DosageForm.INJECTION, strength: "100IU/ml", unit: "vial", reorder: 30, cost: 45.0, retail: 92.0, wholesale: 68.0 },
    { sku: "SALB-INH", generic: "Salbutamol Inhaler", brand: "Ventolin", category: "Respiratory", form: DosageForm.INHALER, strength: "100mcg", unit: "inhaler", reorder: 50, cost: 24.0, retail: 52.0, wholesale: 37.0 },
    { sku: "CETIR-10-T", generic: "Cetirizine", category: "Respiratory", form: DosageForm.TABLET, strength: "10mg", unit: "tablet", reorder: 200, cost: 0.3, retail: 0.85, wholesale: 0.55 },
    { sku: "OMEP-20-C", generic: "Omeprazole", brand: "Losec", category: "Gastrointestinal", form: DosageForm.CAPSULE, strength: "20mg", unit: "capsule", reorder: 220, cost: 0.75, retail: 1.9, wholesale: 1.25 },
    { sku: "ORS-SACHET", generic: "Oral Rehydration Salts", category: "Gastrointestinal", form: DosageForm.OTHER, unit: "sachet", reorder: 300, cost: 0.9, retail: 2.2, wholesale: 1.5 },
    { sku: "MULTIVIT-T", generic: "Multivitamin", category: "Vitamins & Supplements", form: DosageForm.TABLET, unit: "tablet", reorder: 400, cost: 0.25, retail: 0.7, wholesale: 0.45 },
    { sku: "FEFOL-C", generic: "Ferrous Sulphate + Folic Acid", category: "Vitamins & Supplements", form: DosageForm.CAPSULE, strength: "200mg/0.4mg", unit: "capsule", reorder: 250, cost: 0.3, retail: 0.8, wholesale: 0.52 },
    { sku: "VITC-1000-T", generic: "Vitamin C", category: "Vitamins & Supplements", form: DosageForm.TABLET, strength: "1000mg", unit: "tablet", reorder: 200, cost: 0.4, retail: 1.1, wholesale: 0.7 },
    { sku: "CODEINE-30-T", generic: "Codeine Phosphate", category: "Controlled Substances", form: DosageForm.TABLET, strength: "30mg", unit: "tablet", controlled: true, reorder: 100, cost: 1.6, retail: 4.0, wholesale: 2.7 },
    { sku: "DIAZ-5-T", generic: "Diazepam", brand: "Valium", category: "Controlled Substances", form: DosageForm.TABLET, strength: "5mg", unit: "tablet", controlled: true, reorder: 80, cost: 1.1, retail: 2.9, wholesale: 1.95 },
    { sku: "MORPH-INJ", generic: "Morphine Sulphate", category: "Controlled Substances", form: DosageForm.INJECTION, strength: "10mg/ml", unit: "ampoule", controlled: true, reorder: 25, cost: 12.0, retail: 28.0, wholesale: 19.5 },
  ];

  const products = await Promise.all(
    productSeeds.map((seed, index) =>
      db.product.create({
        data: {
          sku: seed.sku,
          barcode: `50${String(100000 + index).padStart(8, "0")}`,
          genericName: seed.generic,
          brandName: seed.brand ?? null,
          categoryId: categories.get(seed.category)!,
          dosageForm: seed.form,
          strength: seed.strength ?? null,
          unitOfMeasure: seed.unit,
          isControlled: seed.controlled ?? false,
          reorderLevel: seed.reorder,
          retailPrice: seed.retail,
          wholesalePrice: seed.wholesale,
        },
      }),
    ),
  );

  const productBySku = new Map(products.map((product) => [product.sku, product]));

  // One historical price change, so the price-history screen is not empty.
  const repriced = productBySku.get("PARA-500-T")!;
  await db.priceHistory.create({
    data: {
      productId: repriced.id,
      retailPrice: 0.7,
      wholesalePrice: 0.48,
      effectiveFrom: daysAgo(120),
      changedByUserId: manager.id,
      note: "Opening price list",
    },
  });
  await db.priceHistory.create({
    data: {
      productId: repriced.id,
      retailPrice: 0.8,
      wholesalePrice: 0.55,
      effectiveFrom: daysAgo(35),
      changedByUserId: manager.id,
      note: "Supplier cost increase passed through",
    },
  });

  // ----------------------------------------------------------
  // Suppliers & customers
  // ----------------------------------------------------------
  console.log("Creating suppliers, clients and customers…");
  const [ernest, kinapharma, danadams] = await Promise.all([
    db.supplier.create({
      data: {
        name: "Ernest Chemists Ltd",
        contactPerson: "Selorm Adjei",
        phone: "030 222 4411",
        email: "orders@ernestchemists.test",
        address: "Tema Industrial Area",
        paymentTerms: "Net 30",
      },
    }),
    db.supplier.create({
      data: {
        name: "Kinapharma Limited",
        contactPerson: "Grace Otoo",
        phone: "030 251 7788",
        email: "sales@kinapharma.test",
        address: "Spintex Road, Accra",
        paymentTerms: "Net 14",
      },
    }),
    db.supplier.create({
      data: {
        name: "Danadams Pharmaceutical",
        contactPerson: "Ibrahim Musah",
        phone: "030 240 9922",
        email: "supply@danadams.test",
        address: "Nsawam Road, Accra",
        paymentTerms: "Net 30",
      },
    }),
  ]);

  const clients = await Promise.all([
    db.businessClient.create({
      data: {
        businessName: "Grace Community Pharmacy",
        contactPerson: "Nana Adjei",
        phone: "024 411 2233",
        email: "grace@clients.test",
        address: "Madina, Accra",
        creditLimit: 25000,
        paymentTerms: "Net 30",
      },
    }),
    db.businessClient.create({
      data: {
        businessName: "St. Michael's Clinic",
        contactPerson: "Sister Mary Owusu",
        phone: "020 778 4410",
        email: "procurement@stmichaels.test",
        address: "Tema Community 5",
        creditLimit: 40000,
        paymentTerms: "Net 30",
      },
    }),
    db.businessClient.create({
      data: {
        businessName: "Ashanti Health Supplies",
        contactPerson: "Kwabena Poku",
        phone: "027 330 5566",
        email: "orders@ashantihealth.test",
        address: "Suame, Kumasi",
        creditLimit: 15000,
        paymentTerms: "Net 14",
      },
    }),
  ]);

  const customers = await Promise.all([
    db.customer.create({
      data: { name: "Akosua Frimpong", phone: "024 555 0101", notes: "Hypertension — monthly refill" },
    }),
    db.customer.create({
      data: { name: "Joseph Tetteh", phone: "020 555 0202", notes: "Type 2 diabetes — insulin" },
    }),
    db.customer.create({ data: { name: "Mariam Iddrisu", phone: "054 555 0303" } }),
    db.customer.create({ data: { name: "Emmanuel Quartey", phone: "026 555 0404" } }),
  ]);

  // ----------------------------------------------------------
  // Procurement — purchase orders, GRNs, batches, opening stock
  // ----------------------------------------------------------
  console.log("Receiving opening stock…");

  let poSequence = 0;
  let grnSequence = 0;

  /** Raise a PO, receive it in full, and book the batches into the warehouse. */
  async function receiveIntake(
    supplierId: string,
    seeds: ProductSeed[],
    orderedDaysAgo: number,
    expiryMonths: number,
  ) {
    const orderDate = daysAgo(orderedDaysAgo, 9);
    const receivedDate = daysAgo(Math.max(0, orderedDaysAgo - 3), 11);

    const purchaseOrder = await db.purchaseOrder.create({
      data: {
        orderNumber: `PO-WH-${stamp(orderDate)}-${String(++poSequence).padStart(4, "0")}`,
        supplierId,
        branchId: branch.id,
        userId: warehouseStaff.id,
        status: PurchaseOrderStatus.RECEIVED,
        orderDate,
        expectedDate: receivedDate,
        notes: "Opening stock intake",
      },
    });

    const grn = await db.goodsReceivedNote.create({
      data: {
        grnNumber: `GRN-WH-${stamp(receivedDate)}-${String(++grnSequence).padStart(4, "0")}`,
        purchaseOrderId: purchaseOrder.id,
        branchId: branch.id,
        userId: warehouseStaff.id,
        receivedDate,
        notes: "Received in full, seals intact",
      },
    });

    for (const seed of seeds) {
      const product = productBySku.get(seed.sku)!;
      const quantity = seed.cost > 20 ? between(40, 90) : between(600, 1800);

      await db.purchaseOrderItem.create({
        data: {
          purchaseOrderId: purchaseOrder.id,
          productId: product.id,
          quantityOrdered: quantity,
          quantityReceived: quantity,
          unitCost: seed.cost,
        },
      });

      const expiry = new Date(receivedDate);
      expiry.setMonth(expiry.getMonth() + expiryMonths);

      const batch = await db.batch.create({
        data: {
          productId: product.id,
          batchNumber: `B${stamp(receivedDate)}-${seed.sku.split("-")[0]}`,
          expiryDate: expiry,
          unitCost: seed.cost,
          supplierId,
          receivedDate,
          goodsReceivedNoteId: grn.id,
        },
      });

      await move({
        batchId: batch.id,
        branchId: branch.id,
        type: StockMovementType.PURCHASE_IN,
        quantity,
        userId: warehouseStaff.id,
        referenceId: purchaseOrder.id,
        reason: `GRN ${grn.grnNumber}`,
        at: receivedDate,
      });
    }

    return purchaseOrder;
  }

  // Three intakes with different expiry horizons, so FEFO has something to sort
  // and the expiry report has both a near and a far batch to show.
  const thirdOfCatalog = Math.ceil(productSeeds.length / 3);
  await receiveIntake(ernest.id, productSeeds.slice(0, thirdOfCatalog), 75, 8);
  await receiveIntake(kinapharma.id, productSeeds.slice(thirdOfCatalog, thirdOfCatalog * 2), 60, 20);
  await receiveIntake(danadams.id, productSeeds.slice(thirdOfCatalog * 2), 45, 30);

  // A second, shorter-dated intake of the fastest movers — this is what makes
  // FEFO visible at the counter and fills the "expiring soon" panels.
  const shortDated = productSeeds.filter((seed) =>
    ["PARA-500-T", "ACT-AL-20", "AMOX-500-C", "METF-500-T", "CODEINE-30-T"].includes(seed.sku),
  );
  const shortDatedDate = daysAgo(20, 10);
  const shortPo = await db.purchaseOrder.create({
    data: {
      orderNumber: `PO-WH-${stamp(shortDatedDate)}-${String(++poSequence).padStart(4, "0")}`,
      supplierId: kinapharma.id,
      branchId: branch.id,
      userId: warehouseStaff.id,
      status: PurchaseOrderStatus.RECEIVED,
      orderDate: shortDatedDate,
      notes: "Short-dated promotional stock — clear first",
    },
  });
  const shortGrn = await db.goodsReceivedNote.create({
    data: {
      grnNumber: `GRN-WH-${stamp(shortDatedDate)}-${String(++grnSequence).padStart(4, "0")}`,
      purchaseOrderId: shortPo.id,
      branchId: branch.id,
      userId: warehouseStaff.id,
      receivedDate: shortDatedDate,
      notes: "Short-dated — prioritise for dispensing",
    },
  });

  for (const seed of shortDated) {
    const product = productBySku.get(seed.sku)!;
    const quantity = between(200, 500);
    await db.purchaseOrderItem.create({
      data: {
        purchaseOrderId: shortPo.id,
        productId: product.id,
        quantityOrdered: quantity,
        quantityReceived: quantity,
        unitCost: round2(seed.cost * 0.9),
      },
    });
    const batch = await db.batch.create({
      data: {
        productId: product.id,
        batchNumber: `SD${stamp(shortDatedDate)}-${seed.sku.split("-")[0]}`,
        expiryDate: daysAhead(between(25, 70)),
        unitCost: round2(seed.cost * 0.9),
        supplierId: kinapharma.id,
        receivedDate: shortDatedDate,
        goodsReceivedNoteId: shortGrn.id,
      },
    });
    await move({
      batchId: batch.id,
      branchId: branch.id,
      type: StockMovementType.PURCHASE_IN,
      quantity,
      userId: warehouseStaff.id,
      referenceId: shortPo.id,
      reason: `GRN ${shortGrn.grnNumber}`,
      at: shortDatedDate,
    });
  }

  // An open order still awaiting delivery, so procurement has live work on it.
  const pendingDate = daysAgo(4, 9);
  const pendingPo = await db.purchaseOrder.create({
    data: {
      orderNumber: `PO-WH-${stamp(pendingDate)}-${String(++poSequence).padStart(4, "0")}`,
      supplierId: ernest.id,
      branchId: branch.id,
      userId: warehouseStaff.id,
      status: PurchaseOrderStatus.ORDERED,
      orderDate: pendingDate,
      expectedDate: daysAhead(6),
      notes: "Monthly replenishment",
    },
  });
  for (const sku of ["PARA-500-T", "AMOX-500-C", "ACT-AL-20", "OMEP-20-C", "SALB-INH"]) {
    const seed = productSeeds.find((entry) => entry.sku === sku)!;
    await db.purchaseOrderItem.create({
      data: {
        purchaseOrderId: pendingPo.id,
        productId: productBySku.get(sku)!.id,
        quantityOrdered: seed.cost > 20 ? 60 : 1200,
        unitCost: seed.cost,
      },
    });
  }

  // ----------------------------------------------------------
  // Retail sales — a month of counter trading
  // ----------------------------------------------------------
  console.log("Recording retail sales…");

  const cashiers = [cashier, pharmacist, manager];
  const receiptCounters = new Map<string, number>();

  for (let dayOffset = 30; dayOffset >= 0; dayOffset--) {
    const salesToday = between(6, 14);

    for (let i = 0; i < salesToday; i++) {
      const at = daysAgo(dayOffset, between(8, 18));
      const staff = pick(cashiers);

      // FEFO: earliest-expiring batch with stock at this branch, per product.
      const available = await db.stock.findMany({
        where: { branchId: branch.id, quantity: { gt: 5 } },
        include: {
          batch: {
            include: { product: { select: { id: true, retailPrice: true, isControlled: true } } },
          },
        },
        orderBy: { batch: { expiryDate: "asc" } },
        take: 60,
      });
      if (available.length === 0) continue;

      const lineCount = between(1, 4);
      const chosen = new Map<string, (typeof available)[number]>();
      for (let line = 0; line < lineCount; line++) {
        const row = pick(available);
        // One batch per product per receipt keeps the seeded data simple.
        if (!chosen.has(row.batch.product.id)) chosen.set(row.batch.product.id, row);
      }
      if (chosen.size === 0) continue;

      const hasControlled = [...chosen.values()].some((row) => row.batch.product.isControlled);
      const counterKey = `${branch.code}-${stamp(at)}`;
      const sequence = (receiptCounters.get(counterKey) ?? 0) + 1;
      receiptCounters.set(counterKey, sequence);

      const items = [...chosen.values()].map((row) => {
        const quantity = Math.min(row.quantity, between(1, row.batch.product.isControlled ? 10 : 30));
        const unitPrice = Number(row.batch.product.retailPrice);
        return {
          batchId: row.batchId,
          productId: row.batch.product.id,
          quantity,
          unitPrice,
          lineTotal: round2(unitPrice * quantity),
        };
      });

      const subtotal = round2(items.reduce((total, item) => total + item.lineTotal, 0));
      // A tenth of baskets get a small counter discount.
      const discount = random() < 0.1 ? round2(subtotal * 0.05) : 0;
      const totalAmount = round2(subtotal - discount);

      const sale = await db.sale.create({
        data: {
          receiptNumber: `RCP-${branch.code}-${stamp(at)}-${String(sequence).padStart(4, "0")}`,
          branchId: branch.id,
          customerId: random() < 0.35 ? pick(customers).id : null,
          userId: staff.id,
          subtotal,
          discountAmount: discount,
          totalAmount,
          // Controlled items need a pharmacist sign-off (business rule, section 6).
          approvedById: hasControlled ? pharmacist.id : null,
          prescriber: hasControlled ? pick(["Dr. Mensah, Ridge Hospital", "Dr. Adjei, Korle Bu"]) : null,
          createdAt: at,
          items: { create: items },
        },
      });

      for (const item of items) {
        await move({
          batchId: item.batchId,
          branchId: branch.id,
          type: StockMovementType.SALE_OUT,
          quantity: -item.quantity,
          userId: staff.id,
          referenceId: sale.id,
          reason: `Sale ${sale.receiptNumber}`,
          at,
        });
      }

      const method = random() < 0.45
        ? PaymentMethod.CASH
        : random() < 0.7
          ? PaymentMethod.MOBILE_MONEY
          : PaymentMethod.CARD;

      await db.payment.create({
        data: {
          saleId: sale.id,
          method,
          amount: totalAmount,
          reference:
            method === PaymentMethod.CASH ? null : `${method === PaymentMethod.CARD ? "TXN" : "MM"}${between(100000, 999999)}`,
          userId: staff.id,
          paidAt: at,
        },
      });
    }
  }

  // One voided sale, so the void path is represented in the history.
  const voidTarget = await db.sale.findFirst({
    where: { branchId: branch.id, isVoided: false },
    include: { items: true },
    orderBy: { createdAt: "desc" },
  });
  if (voidTarget) {
    await db.sale.update({
      where: { id: voidTarget.id },
      data: { isVoided: true, notes: "Voided — customer changed their mind before leaving" },
    });
    for (const item of voidTarget.items) {
      await move({
        batchId: item.batchId,
        branchId: branch.id,
        type: StockMovementType.RETURN_IN,
        quantity: item.quantity,
        userId: manager.id,
        referenceId: voidTarget.id,
        reason: `Void of ${voidTarget.receiptNumber}`,
        at: new Date(),
      });
    }
  }

  // ----------------------------------------------------------
  // Stock adjustments
  // ----------------------------------------------------------
  console.log("Recording stock adjustments…");
  const damaged = await db.stock.findFirst({
    where: { branchId: branch.id, quantity: { gt: 20 } },
    orderBy: { quantity: "desc" },
  });
  if (damaged) {
    await move({
      batchId: damaged.batchId,
      branchId: branch.id,
      type: StockMovementType.ADJUSTMENT_LOSS,
      quantity: -6,
      userId: manager.id,
      reason: "Damaged in handling — blister packs crushed",
      at: daysAgo(9, 16),
    });
  }

  // ----------------------------------------------------------
  // Wholesale — orders, picking, dispatch, invoices, payments
  // ----------------------------------------------------------
  console.log("Creating wholesale orders and invoices…");
  let wholesaleSequence = 0;
  let invoiceSequence = 0;

  async function wholesaleOrder(
    clientId: string,
    skus: string[],
    orderedDaysAgo: number,
    status: WholesaleOrderStatus,
    options: { invoice?: boolean; paidFraction?: number; overdue?: boolean } = {},
  ) {
    const orderDate = daysAgo(orderedDaysAgo, 11);

    const lines: Array<{
      productId: string;
      batchId: string | null;
      quantity: number;
      unitPrice: number;
      lineTotal: number;
    }> = [];

    for (const sku of skus) {
      const product = productBySku.get(sku)!;
      const unitPrice = Number(product.wholesalePrice);
      let quantity = unitPrice > 20 ? between(10, 25) : between(150, 500);

      // A batch is only assigned once the order is picked. Retail and wholesale
      // share one pool of stock here, so take what the shelf actually holds
      // (FEFO) rather than insisting on the full target quantity.
      let batchId: string | null = null;
      if (
        status === WholesaleOrderStatus.PICKED ||
        status === WholesaleOrderStatus.DISPATCHED ||
        status === WholesaleOrderStatus.DELIVERED
      ) {
        const row = await db.stock.findFirst({
          where: { branchId: branch.id, quantity: { gt: 0 }, batch: { productId: product.id } },
          orderBy: { batch: { expiryDate: "asc" } },
        });
        if (!row) continue;
        batchId = row.batchId;
        quantity = Math.min(quantity, row.quantity);
      }

      lines.push({
        productId: product.id,
        batchId,
        quantity,
        unitPrice,
        lineTotal: round2(unitPrice * quantity),
      });
    }

    if (lines.length === 0) {
      console.warn(`  ! skipped a ${status} order — nothing on hand for ${skus.join(", ")}`);
      return null;
    }

    const subtotal = round2(lines.reduce((total, line) => total + line.lineTotal, 0));
    const discountAmount = subtotal > 5000 ? round2(subtotal * 0.03) : 0;
    const totalAmount = round2(subtotal - discountAmount);

    const order = await db.wholesaleOrder.create({
      data: {
        orderNumber: `WO-WH-${stamp(orderDate)}-${String(++wholesaleSequence).padStart(4, "0")}`,
        clientId,
        branchId: branch.id,
        userId: salesRep.id,
        status,
        subtotal,
        discountAmount,
        totalAmount,
        approvedById: status === WholesaleOrderStatus.PENDING_APPROVAL ? null : manager.id,
        orderDate,
        ...(status === WholesaleOrderStatus.DISPATCHED || status === WholesaleOrderStatus.DELIVERED
          ? { dispatchedDate: daysAgo(Math.max(0, orderedDaysAgo - 1), 14) }
          : {}),
        ...(status === WholesaleOrderStatus.DELIVERED
          ? { deliveredDate: daysAgo(Math.max(0, orderedDaysAgo - 2), 12) }
          : {}),
        items: { create: lines },
      },
    });

    // Picking is what actually takes stock out of the warehouse.
    for (const line of lines) {
      if (!line.batchId) continue;
      await move({
        batchId: line.batchId,
        branchId: branch.id,
        type: StockMovementType.WHOLESALE_OUT,
        quantity: -line.quantity,
        userId: warehouseStaff.id,
        referenceId: order.id,
        reason: `Order ${order.orderNumber}`,
        at: orderDate,
      });
    }

    if (options.invoice) {
      const issueDate = daysAgo(Math.max(0, orderedDaysAgo - 2), 12);
      const dueDate = new Date(issueDate);
      // Net 30 normally; an overdue example is dated so it is already past due.
      dueDate.setDate(dueDate.getDate() + (options.overdue ? -13 : 30));

      const paid = round2(totalAmount * (options.paidFraction ?? 0));
      const invoiceStatus: InvoiceStatus = options.overdue
        ? InvoiceStatus.OVERDUE
        : paid <= 0
          ? InvoiceStatus.UNPAID
          : paid >= totalAmount
            ? InvoiceStatus.PAID
            : InvoiceStatus.PARTIALLY_PAID;

      const invoice = await db.invoice.create({
        data: {
          orderId: order.id,
          invoiceNumber: `INV-${stamp(issueDate)}-${String(++invoiceSequence).padStart(4, "0")}`,
          totalAmount,
          amountPaid: paid,
          status: invoiceStatus,
          issueDate,
          dueDate,
        },
      });

      if (paid > 0) {
        await db.invoicePayment.create({
          data: {
            invoiceId: invoice.id,
            amount: paid,
            method: PaymentMethod.CARD,
            reference: `BANKTRF-${between(10000, 99999)}`,
            userId: accountant.id,
            paidAt: daysAgo(Math.max(0, orderedDaysAgo - 5), 10),
          },
        });
      }
    }

    return order;
  }

  await wholesaleOrder(
    clients[0].id,
    ["PARA-500-T", "AMOX-500-C", "ACT-AL-20", "MULTIVIT-T"],
    28,
    WholesaleOrderStatus.DELIVERED,
    { invoice: true, paidFraction: 1 },
  );
  await wholesaleOrder(
    clients[1].id,
    ["METF-500-T", "AMLO-5-T", "ATOR-20-T", "INSUL-MIX"],
    22,
    WholesaleOrderStatus.DELIVERED,
    { invoice: true, paidFraction: 0.4 },
  );
  await wholesaleOrder(
    clients[2].id,
    ["ORS-SACHET", "CETIR-10-T", "VITC-1000-T"],
    18,
    WholesaleOrderStatus.DELIVERED,
    { invoice: true, paidFraction: 0, overdue: true },
  );
  await wholesaleOrder(
    clients[0].id,
    ["OMEP-20-C", "CIPRO-500-T", "IBU-400-T"],
    9,
    WholesaleOrderStatus.DISPATCHED,
    { invoice: true, paidFraction: 0 },
  );
  await wholesaleOrder(clients[1].id, ["SALB-INH", "AMOX-SUS-125"], 3, WholesaleOrderStatus.PICKED);
  await wholesaleOrder(
    clients[2].id,
    ["PARA-500-T", "DICLO-50-T", "FEFOL-C"],
    1,
    WholesaleOrderStatus.PENDING_APPROVAL,
  );

  // ----------------------------------------------------------
  // Audit trail — a handful of entries so the trail is not empty
  // ----------------------------------------------------------
  console.log("Seeding audit trail…");

  const actors = [admin, manager, pharmacist, cashier, warehouseStaff, salesRep, accountant];
  for (const actor of actors) {
    await db.auditLog.create({
      data: {
        userId: actor.id,
        actorEmail: actor.email,
        actorName: actor.name,
        actorRole: actor.role,
        category: AuditCategory.AUTH,
        action: "LOGIN_SUCCEEDED",
        outcome: AuditOutcome.SUCCESS,
        entityType: "User",
        entityId: actor.id,
        branchId: actor.branchId,
        ipAddress: "192.168.1.24",
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
        createdAt: daysAgo(between(0, 2), between(7, 9)),
      },
    });
  }

  await db.auditLog.createMany({
    data: [
      {
        actorEmail: "unknown@pharmacy.test",
        category: AuditCategory.AUTH,
        action: "LOGIN_FAILED",
        outcome: AuditOutcome.FAILURE,
        entityType: "User",
        detail: "No account for that email address",
        ipAddress: "41.66.210.7",
        createdAt: daysAgo(2, 23),
      },
      {
        userId: manager.id,
        actorEmail: manager.email,
        actorName: manager.name,
        actorRole: manager.role,
        category: AuditCategory.CATALOG,
        action: "PRODUCT_PRICE_CHANGED",
        entityType: "Product",
        entityId: repriced.id,
        branchId: manager.branchId,
        detail: "Paracetamol 500mg retail price 0.70 → 0.80",
        metadata: {
          retailPrice: { from: "0.70", to: "0.80" },
          wholesalePrice: { from: "0.48", to: "0.55" },
        },
        createdAt: daysAgo(35, 14),
      },
      {
        userId: admin.id,
        actorEmail: admin.email,
        actorName: admin.name,
        actorRole: admin.role,
        category: AuditCategory.ADMIN,
        action: "USER_CREATED",
        entityType: "User",
        entityId: cashier.id,
        detail: `${cashier.name} <${cashier.email}> as CASHIER`,
        createdAt: daysAgo(40, 11),
      },
      {
        userId: cashier.id,
        actorEmail: cashier.email,
        actorName: cashier.name,
        actorRole: cashier.role,
        category: AuditCategory.ADMIN,
        action: "PERMISSION_DENIED",
        outcome: AuditOutcome.DENIED,
        entityType: "Page",
        branchId: cashier.branchId,
        detail: "Missing permission: reports.financial",
        createdAt: daysAgo(6, 13),
      },
    ],
  });

  // ----------------------------------------------------------
  // Summary
  // ----------------------------------------------------------
  const [productCount, batchCount, saleCount, movementCount, orderCount] = await Promise.all([
    db.product.count(),
    db.batch.count(),
    db.sale.count(),
    db.stockMovement.count(),
    db.wholesaleOrder.count(),
  ]);

  console.log(`
Seed complete.

  Location          1 (retail counter + wholesale desk)
  Users             7   password for all: ${DEMO_PASSWORD}
  Products          ${productCount}
  Batches           ${batchCount}
  Retail sales      ${saleCount}
  Wholesale orders  ${orderCount}
  Stock movements   ${movementCount}

Sign in as:
  admin@pharmacy.test       Super Admin
  manager@pharmacy.test     Branch Manager
  pharmacist@pharmacy.test  Pharmacist
  cashier@pharmacy.test     Cashier
  warehouse@pharmacy.test   Warehouse Staff
  sales@pharmacy.test       Sales Rep
  accounts@pharmacy.test    Accountant
`);
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
  });
