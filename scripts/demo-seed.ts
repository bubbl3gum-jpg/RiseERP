// Synthetic local demo only. No dependency on company data or the legacy seed.
import bcrypt from "bcrypt";
import { sql } from "drizzle-orm";
import {
  edc, positions, pricelist, referenceSheet, staff, stock,
  storeEdc, stores, virtualStoreInventory,
} from "../shared/schema";

const target = new URL(process.env.DATABASE_URL || "postgresql://invalid/");
if (
  !["postgresql:", "postgres:"].includes(target.protocol) ||
  !["localhost", "127.0.0.1", "[::1]"].includes(target.hostname) ||
  target.pathname !== "/salescompass_demo" || target.search || target.hash
) {
  throw new Error("Demo setup requires a local PostgreSQL URL ending in /salescompass_demo with no query parameters.");
}

const password = process.env.DEMO_PASSWORD;
if (!password || password.length < 12 || Buffer.byteLength(password) > 72) {
  throw new Error("Set DEMO_PASSWORD to a new, local-only password of 12+ characters (at most 72 bytes).");
}

const store = { kodeGudang: "DEMO", namaGudang: "Demo Boutique" };
const admin = { nik: "DEMO-ADMIN", email: "admin@example.test", jabatan: "System Administrator" };
const products = [
  { sn: "DEMO-001", kodeItem: "TOTE-01", namaItem: "Canvas Tote", normalPrice: "125000" },
  { sn: "DEMO-002", kodeItem: "PACK-02", namaItem: "Day Pack", normalPrice: "295000" },
  { sn: "DEMO-003", kodeItem: "BAG-03", namaItem: "Shoulder Bag", normalPrice: "185000" },
];
const { db, pool } = await import("../server/db");

try {
  const hash = await bcrypt.hash(password, 12);
  await db.transaction(async (tx) => {
    const [database] = await tx.select({ name: sql<string>`current_database()` }).from(sql`(values (1)) as check_db(x)`);
    if (database.name !== "salescompass_demo") {
      throw new Error("Unexpected database. No demo records written.");
    }

    const [existing] = await tx.select({ nik: staff.nik, email: staff.email }).from(staff).limit(1);
    const [existingStore] = await tx.select({ code: stores.kodeGudang }).from(stores).limit(1);
    if (existing || existingStore) {
      if (existing?.nik === admin.nik && existing.email === admin.email && existingStore?.code === store.kodeGudang) {
        console.log("Demo already initialized. Existing sales, stock and password kept.");
        return;
      }
      throw new Error("Demo setup requires a fresh database. No existing data was changed.");
    }

    await tx.insert(stores).values({ ...store, jenisGudang: "Store", storeType: "independent" });
    await tx.insert(positions).values({
      positionName: admin.jabatan, scopeAllStores: true, scopeType: "all",
      canAccessDashboard: true, canAccessAnalytics: true, canAccessSalesEntry: true,
      canAccessSettlements: true, canAccessPriceLists: true, canAccessDiscounts: true,
      canAccessReferenceSheet: true, canAccessStoreInventory: true, canAccessStockOpname: true,
      canAccessTransfers: true, canAccessPaymentMethods: true, canAccessReceivables: true,
      canAccessAdminSettings: true, canAccessBazars: true, canAccessReturns: true,
      canAccessGoodsReceipt: true, canAccessHrLetters: true, canCreateSales: true,
      canEditSales: true, canDeleteSales: true, canManageStock: true,
      canApproveSettlements: true, canManageStaff: true,
    });
    await tx.insert(staff).values({
      ...admin, password: hash, namaLengkap: "Demo Admin", kodeGudang: store.kodeGudang,
      kota: "Demo City", alamat: "Demo Street", noHp: "0000000000",
      tempatLahir: "Demo City", tanggalLahir: "1990-01-01", tanggalMasuk: "2024-01-01",
    });

    const payment = { merchantName: "Demo Card", edcType: "EDC", adminFee: "0", edcKey: "DEMO-CARD" };
    const [terminal] = await tx.insert(edc).values(payment).returning({ id: edc.edcId });
    await tx.insert(storeEdc).values({ ...store, ...payment, edcId: terminal.id });

    // One physical unit per serial. Both stock views describe the same three items.
    const tanggalIn = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    for (const { sn, kodeItem, namaItem, normalPrice } of products) {
      const group = { kodeItem, kelompok: "Accessories", family: "Bags" };
      await tx.insert(referenceSheet).values({ ...group, namaItem });
      await tx.insert(pricelist).values({ ...group, sn, normalPrice });
      const unit = { kodeGudang: store.kodeGudang, kodeItem, qty: 1 };
      await tx.insert(stock).values({ ...unit, serialNumber: sn, tanggalIn });
      await tx.insert(virtualStoreInventory).values({ ...unit, sn, namaBarang: namaItem });
    }
  });
  console.log("Local demo: admin@example.test | Demo Boutique (DEMO) | DEMO-001 through DEMO-003");
} finally {
  await pool.end();
}
