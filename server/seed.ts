import "dotenv/config";
import bcrypt from "bcrypt";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, or } from "drizzle-orm";
import { positions, stores, staff, pricelist } from "@shared/schema";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set in .env");
}

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD;

if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
  throw new Error(
    "SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD must be set. " +
      "Example: SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_PASSWORD=secret npm run db:seed",
  );
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool);

async function seedPosition(): Promise<number> {
  const existing = await db
    .select()
    .from(positions)
    .where(eq(positions.positionName, "System Administrator"));

  if (existing.length > 0) {
    console.log(`[skip] position "System Administrator" already exists (id=${existing[0].positionId})`);
    return existing[0].positionId;
  }

  const [inserted] = await db
    .insert(positions)
    .values({
      positionName: "System Administrator",
      description: "Full system access",
      canAccessDashboard: true,
      canAccessAnalytics: true,
      canAccessSalesEntry: true,
      canAccessSettlements: true,
      canAccessPriceLists: true,
      canAccessDiscounts: true,
      canAccessReferenceSheet: true,
      canAccessStoreInventory: true,
      canAccessStockOpname: true,
      canAccessTransfers: true,
      canAccessBazars: true,
      canAccessPaymentMethods: true,
      canAccessReceivables: true,
      canAccessAdminSettings: true,
      canAccessReturns: true,
      canAccessGoodsReceipt: true,
      canAccessHrLetters: true,
      scopeAllStores: true,
      scopeType: "all",
      canCreateSales: true,
      canEditSales: true,
      canDeleteSales: true,
      canManageStock: true,
      canApproveSettlements: true,
      canManageStaff: true,
    })
    .returning();

  console.log(`[insert] position "System Administrator" (id=${inserted.positionId})`);
  return inserted.positionId;
}

async function seedStore(): Promise<void> {
  const existing = await db
    .select()
    .from(stores)
    .where(eq(stores.kodeGudang, "STORE001"));

  if (existing.length > 0) {
    console.log(`[skip] store "STORE001" already exists`);
    return;
  }

  await db.insert(stores).values({
    kodeGudang: "STORE001",
    namaGudang: "Demo Store",
    jenisGudang: "store",
    storeType: "independent",
    storeCategory: "normal",
    margin: "0",
    additionalFee: "0",
  });

  console.log(`[insert] store "STORE001" (Demo Store)`);
}

async function seedAdminStaff(): Promise<void> {
  const existing = await db
    .select()
    .from(staff)
    .where(or(eq(staff.nik, "ADMIN001"), eq(staff.email, ADMIN_EMAIL!)));

  if (existing.length > 0) {
    console.log(`[skip] admin staff already exists (nik=${existing[0].nik}, email=${existing[0].email})`);
    return;
  }

  const hashedPassword = await bcrypt.hash(ADMIN_PASSWORD!, 10);
  const today = new Date().toISOString().split("T")[0];

  await db.insert(staff).values({
    nik: "ADMIN001",
    email: ADMIN_EMAIL!,
    password: hashedPassword,
    namaLengkap: "System Administrator",
    kota: "Jakarta",
    alamat: "-",
    noHp: "-",
    tempatLahir: "-",
    tanggalLahir: "1990-01-01",
    tanggalMasuk: today,
    jabatan: "System Administrator",
    kodeGudang: "STORE001",
    isActive: true,
  });

  console.log(`[insert] admin staff "ADMIN001" (${ADMIN_EMAIL})`);
}

async function seedPricelist(): Promise<void> {
  const items = [
    {
      sn: "PIL-STD-5070",
      kodeItem: "PIL001",
      kelompok: "Pillow",
      family: "Standard",
      deskripsiMaterial: "Pillow Standard 50x70",
      kodeMotif: "PLAIN",
      namaMotif: "Plain",
      normalPrice: "150000",
      sp: "120000",
    },
    {
      sn: "BSH-QN-160200",
      kodeItem: "BSH001",
      kelompok: "Bedsheet",
      family: "Queen",
      deskripsiMaterial: "Bedsheet Queen 160x200",
      kodeMotif: "FLORAL",
      namaMotif: "Floral",
      normalPrice: "450000",
      sp: "380000",
    },
    {
      sn: "CMF-KG-200220",
      kodeItem: "CMF001",
      kelompok: "Comforter",
      family: "King",
      deskripsiMaterial: "Comforter King 200x220",
      kodeMotif: "SOLID",
      namaMotif: "Solid",
      normalPrice: "850000",
      sp: "720000",
    },
  ];

  for (const item of items) {
    const existing = await db
      .select()
      .from(pricelist)
      .where(eq(pricelist.sn, item.sn));

    if (existing.length > 0) {
      console.log(`[skip] pricelist "${item.sn}" already exists`);
      continue;
    }

    await db.insert(pricelist).values(item);
    console.log(`[insert] pricelist "${item.deskripsiMaterial}" (sn=${item.sn})`);
  }
}

async function main(): Promise<void> {
  console.log("Connecting to database...");
  try {
    await seedPosition();
    await seedStore();
    await seedAdminStaff();
    await seedPricelist();
    console.log("\nSeed completed successfully.");
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
