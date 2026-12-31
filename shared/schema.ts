import { sql } from 'drizzle-orm';
import {
  index,
  jsonb,
  pgTable,
  timestamp,
  varchar,
  text,
  decimal,
  integer,
  date,
  boolean,
  pgEnum,
  serial,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

// Session storage table (mandatory for Replit Auth)
export const sessions = pgTable(
  "sessions",
  {
    sid: varchar("sid").primaryKey(),
    sess: jsonb("sess").notNull(),
    expire: timestamp("expire").notNull(),
  },
  (table) => [index("IDX_session_expire").on(table.expire)],
);

// User storage table (mandatory for Replit Auth)
export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  email: varchar("email").unique(),
  firstName: varchar("first_name"),
  lastName: varchar("last_name"),
  profileImageUrl: varchar("profile_image_url"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Reference Sheet
export const referenceSheet = pgTable("reference_sheet", {
  kodeItem: varchar("kode_item", { length: 50 }).primaryKey().notNull(),
  namaItem: varchar("nama_item", { length: 255 }),
  kelompok: varchar("kelompok", { length: 100 }),
  family: varchar("family", { length: 100 }),
  originalCode: varchar("original_code", { length: 150 }),
  color: varchar("color", { length: 100 }),
  kodeMaterial: varchar("kode_material", { length: 100 }),
  deskripsiMaterial: varchar("deskripsi_material", { length: 500 }),
  kodeMotif: varchar("kode_motif", { length: 100 }),
  deskripsiMotif: varchar("deskripsi_motif", { length: 500 }),
});

// Store Types (department store names like Sogo, Matahari, Metro)
export const storeTypes = pgTable("store_types", {
  id: serial("id").primaryKey(),
  typeName: varchar("type_name", { length: 255 }).notNull(),
  margin: decimal("margin", { precision: 5, scale: 2 }).default("0"),
});

export type InsertStoreType = typeof storeTypes.$inferInsert;
export type StoreType = typeof storeTypes.$inferSelect;
export const insertStoreTypeSchema = createInsertSchema(storeTypes).omit({ id: true });

// Bazar Types (types for bazar-category stores)
export const bazarTypes = pgTable("bazar_types", {
  id: serial("id").primaryKey(),
  typeName: varchar("type_name", { length: 255 }).notNull(),
  margin: decimal("margin", { precision: 5, scale: 2 }).default("0"),
});

export type InsertBazarType = typeof bazarTypes.$inferInsert;
export type BazarType = typeof bazarTypes.$inferSelect;
export const insertBazarTypeSchema = createInsertSchema(bazarTypes).omit({ id: true });

// Stores
export const stores = pgTable("store", {
  kodeGudang: varchar("kode_gudang", { length: 50 }).primaryKey(),
  namaGudang: varchar("nama_gudang", { length: 255 }),
  jenisGudang: varchar("jenis_gudang", { length: 50 }),
  storeUsername: varchar("store_username", { length: 100 }),
  storePassword: varchar("store_password", { length: 255 }),
  storeType: varchar("store_type", { length: 100 }).default("independent"),
  storeCategory: varchar("store_category", { length: 20 }).default("normal"),
  margin: decimal("margin", { precision: 5, scale: 2 }).default("0"),
  additionalFee: decimal("additional_fee", { precision: 5, scale: 2 }).default("0"),
});

// Discount Types
export const discountTypes = pgTable("discount_types", {
  discountId: integer("discount_id").primaryKey().generatedByDefaultAsIdentity(),
  discountName: varchar("discount_name", { length: 255 }),
  discountType: varchar("discount_type", { length: 100 }),
  discountAmount: decimal("discount_amount", { precision: 12, scale: 2 }).notNull(),
  startFrom: date("start_from"),
  endAt: date("end_at"),
});

// Pricelist
export const pricelist = pgTable("pricelist", {
  pricelistId: integer("pricelist_id").primaryKey().generatedByDefaultAsIdentity(),
  sn: varchar("sn", { length: 100 }),
  kodeItem: varchar("kode_item", { length: 50 }),
  kelompok: varchar("kelompok", { length: 50 }),
  family: varchar("family", { length: 50 }),
  deskripsiMaterial: varchar("deskripsi_material", { length: 255 }),
  kodeMotif: varchar("kode_motif", { length: 50 }),
  namaMotif: varchar("nama_motif", { length: 255 }),
  normalPrice: decimal("normal_price", { precision: 12, scale: 2 }),
  sp: decimal("sp", { precision: 12, scale: 2 }),
});

// Pricelist Discount
export const pricelistDiscount = pgTable("pricelist_discount", {
  pricelistDiscountId: integer("pricelistdiscount_id").primaryKey().generatedByDefaultAsIdentity(),
  pricelistId: integer("pricelist_id").references(() => pricelist.pricelistId),
  discountId: integer("discount_id").references(() => discountTypes.discountId),
}, (table) => [
  index("uq_pricelist_discount").on(table.pricelistId, table.discountId),
]);

// Store Discounts
export const storeDiscounts = pgTable("store_discounts", {
  storeDiscountsId: integer("storediscounts_id").primaryKey().generatedByDefaultAsIdentity(),
  kodeGudang: varchar("kode_gudang", { length: 50 }).references(() => stores.kodeGudang),
  discountId: integer("discount_id").references(() => discountTypes.discountId),
}, (table) => [
  index("uq_store_discount").on(table.kodeGudang, table.discountId),
]);


// EDC / Payment Methods
export const edc = pgTable("edc", {
  edcId: integer("edc_id").primaryKey().generatedByDefaultAsIdentity(),
  merchantName: varchar("merchant_name", { length: 255 }),
  edcType: varchar("edc_type", { length: 50 }),
  adminFee: decimal("admin_fee", { precision: 12, scale: 2 }),
  edcKey: varchar("edc_key", { length: 100 }),
  serviceType: varchar("service_type", { length: 50 }),
  accountName: varchar("account_name", { length: 255 }),
  accountNumber: varchar("account_number", { length: 100 }),
  bankName: varchar("bank_name", { length: 255 }),
  marginFee: decimal("margin_fee", { precision: 5, scale: 2 }).default("0"),
});

// Store EDC
export const storeEdc = pgTable("store_edc", {
  storeEdcId: integer("storeedc_id").primaryKey().generatedByDefaultAsIdentity(),
  kodeGudang: varchar("kode_gudang", { length: 50 }),
  edcId: integer("edc_id"),
  namaGudang: varchar("nama_gudang", { length: 255 }),
  merchantName: varchar("merchant_name", { length: 255 }),
  edcType: varchar("edc_type", { length: 50 }),
  adminFee: decimal("admin_fee", { precision: 12, scale: 2 }),
  edcKey: varchar("edc_key", { length: 100 }),
});

// Sales (Laporan Penjualan)
export const laporanPenjualan = pgTable("laporan_penjualan", {
  penjualanId: integer("penjualan_id").primaryKey().generatedByDefaultAsIdentity(),
  quantity: integer("quantity").notNull().default(1),
  normalPrice: decimal("normal_price", { precision: 12, scale: 2 }),
  // Only populated by checkout. Null references identify untracked legacy sales.
  inventoryId: integer("inventory_id"),
  stockId: integer("stock_id"),
  kodeGudang: varchar("kode_gudang", { length: 50 }),
  itemId: integer("item_id"),
  tanggal: date("tanggal"),
  sn: varchar("sn", { length: 100 }),
  kodeItem: varchar("kode_item", { length: 50 }),
  discountType: varchar("discount_type", { length: 100 }),
  discByAmount: decimal("disc_by_amount", { precision: 12, scale: 2 }),
  paymentMethod: varchar("payment_method", { length: 100 }),
  notes: varchar("notes", { length: 255 }),
  preOrder: boolean("pre_order").default(false),
});

// Bazar status enum
export const bazarStatusEnum = pgEnum('bazar_status', ['upcoming', 'active', 'ended']);

// Bazars - for managing bazar events and their settlements
export const bazars = pgTable("bazars", {
  bazarId: serial("bazar_id").primaryKey(),
  bazarName: varchar("bazar_name", { length: 255 }).notNull(),
  location: varchar("location", { length: 500 }),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  status: bazarStatusEnum("status").notNull().default('upcoming'),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Settlements
export const settlements = pgTable("settlement", {
  settlementId: integer("settlement_id").primaryKey().generatedByDefaultAsIdentity(),
  kodeGudang: varchar("kode_gudang", { length: 50 }).references(() => stores.kodeGudang),
  tanggal: date("tanggal"),
  cashAwal: decimal("cash_awal", { precision: 12, scale: 2 }),
  cashAkhir: decimal("cash_akhir", { precision: 12, scale: 2 }),
  variance: decimal("variance", { precision: 12, scale: 2 }),
  bazarId: integer("bazar_id").references(() => bazars.bazarId),
}, (table) => [
  index("uq_settlement_gudang_tanggal").on(table.kodeGudang, table.tanggal),
]);

// EDC Settlement
export const edcSettlement = pgTable("edc_settlement", {
  edcSettlementId: integer("edcsettlement_id").primaryKey().generatedByDefaultAsIdentity(),
  storeEdcId: integer("storeedc_id"),
  settlementId: integer("settlement_id"),
  tanggal: date("tanggal"),
  namaGudang: varchar("nama_gudang", { length: 255 }),
  merchantName: varchar("merchant_name", { length: 255 }),
  settlementValue: decimal("settlement_value", { precision: 12, scale: 2 }),
});

// Staff
// Position table for job positions
export const positions = pgTable("positions", {
  positionId: integer("position_id").primaryKey().generatedByDefaultAsIdentity(),
  positionName: varchar("position_name", { length: 100 }).unique(),
  description: varchar("description", { length: 255 }),
  // Page Access Permissions
  canAccessDashboard: boolean("can_access_dashboard").default(true),
  canAccessAnalytics: boolean("can_access_analytics").default(false),
  canAccessSalesEntry: boolean("can_access_sales_entry").default(false),
  canAccessSettlements: boolean("can_access_settlements").default(false),
  canAccessPriceLists: boolean("can_access_price_lists").default(false),
  canAccessDiscounts: boolean("can_access_discounts").default(false),
  canAccessReferenceSheet: boolean("can_access_reference_sheet").default(false),
  canAccessStoreInventory: boolean("can_access_store_inventory").default(false),
  canAccessStockOpname: boolean("can_access_stock_opname").default(false),
  canAccessTransfers: boolean("can_access_transfers").default(false),
  canAccessBazars: boolean("can_access_bazars").default(false),
  canAccessPaymentMethods: boolean("can_access_payment_methods").default(false),
  canAccessReceivables: boolean("can_access_receivables").default(false),
  canAccessAdminSettings: boolean("can_access_admin_settings").default(false),
  canAccessReturns: boolean("can_access_returns").default(false),
  canAccessGoodsReceipt: boolean("can_access_goods_receipt").default(false),
  canAccessHrLetters: boolean("can_access_hr_letters").default(false),
  // Scope Permissions
  scopeAllStores: boolean("scope_all_stores").default(false),
  scopeType: varchar("scope_type", { length: 20 }).default("own"),
  // Data Permissions
  canCreateSales: boolean("can_create_sales").default(false),
  canEditSales: boolean("can_edit_sales").default(false),
  canDeleteSales: boolean("can_delete_sales").default(false),
  canManageStock: boolean("can_manage_stock").default(false),
  canApproveSettlements: boolean("can_approve_settlements").default(false),
  canManageStaff: boolean("can_manage_staff").default(false),
});

export const staff = pgTable("staff", {
  nik: varchar("nik", { length: 50 }).primaryKey().notNull(),
  email: varchar("email", { length: 255 }).unique().notNull(),
  password: varchar("password", { length: 255 }).notNull(),
  namaLengkap: varchar("nama_lengkap", { length: 255 }).notNull(),
  kota: varchar("kota", { length: 100 }).notNull(),
  alamat: varchar("alamat", { length: 255 }).notNull(),
  noHp: varchar("no_hp", { length: 20 }).notNull(),
  tempatLahir: varchar("tempat_lahir", { length: 100 }).notNull(),
  tanggalLahir: date("tanggal_lahir").notNull(),
  tanggalMasuk: date("tanggal_masuk").notNull(),
  jabatan: varchar("jabatan", { length: 100 }).notNull(),
  kodeGudang: varchar("kode_gudang", { length: 50 }).references(() => stores.kodeGudang),
  isActive: boolean("is_active").default(true),
  signatureImage: text("signature_image"),
});

// Staff-Store Assignments (junction table for multi-store access)
export const staffStores = pgTable("staff_stores", {
  id: serial("id").primaryKey(),
  nik: varchar("nik", { length: 50 }).notNull().references(() => staff.nik, { onDelete: "cascade" }),
  kodeGudang: varchar("kode_gudang", { length: 50 }).notNull().references(() => stores.kodeGudang, { onDelete: "cascade" }),
}, (table) => [
  index("idx_staff_stores_nik").on(table.nik),
  index("idx_staff_stores_gudang").on(table.kodeGudang),
]);

export type InsertStaffStore = typeof staffStores.$inferInsert;
export type StaffStore = typeof staffStores.$inferSelect;
export const insertStaffStoreSchema = createInsertSchema(staffStores).omit({ id: true });

// Transfer Orders
export const transferOrders = pgTable("transfer_order", {
  toNumber: varchar("to_number", { length: 50 }).primaryKey().notNull(),
  transferType: varchar("transfer_type", { length: 30 }).default("transfer_order").notNull(),
  dariGudang: varchar("dari_gudang", { length: 50 }).references(() => stores.kodeGudang),
  keGudang: varchar("ke_gudang", { length: 50 }).references(() => stores.kodeGudang),
  tanggal: date("tanggal"),
  status: varchar("status", { length: 20 }).default("pending").notNull(),
  returnReason: varchar("return_reason", { length: 100 }),
  notes: text("notes"),
  creatorNik: varchar("creator_nik", { length: 50 }),
  spgNik: varchar("spg_nik", { length: 50 }),
  creatorSignature: text("creator_signature"),
  supervisorNik: varchar("supervisor_nik", { length: 50 }),
  supervisorSignature: text("supervisor_signature"),
  adminSignature: text("admin_signature"),
  confirmedAt: timestamp("confirmed_at"),
  confirmedBy: varchar("confirmed_by", { length: 50 }),
}, (table) => [
  index("idx_transfer_dari").on(table.dariGudang),
  index("idx_transfer_ke").on(table.keGudang),
  index("idx_transfer_tanggal").on(table.tanggal),
  index("idx_transfer_status").on(table.status),
  index("idx_transfer_type").on(table.transferType),
]);

// Transfer Order Item List
export const toItemList = pgTable("to_itemlist", {
  toItemListId: integer("to_itemlist_id").primaryKey().generatedByDefaultAsIdentity(),
  toNumber: varchar("to_number", { length: 50 }).notNull().references(() => transferOrders.toNumber, { onUpdate: "cascade", onDelete: "cascade" }),
  lineNo: integer("line_no"), // Line number from import
  sn: varchar("sn", { length: 100 }),
  kodeItem: varchar("kode_item", { length: 50 }),
  namaItem: varchar("nama_item", { length: 255 }),
  qty: integer("qty").default(1),
}, (table) => [
  index("idx_to_itemlist_line_no").on(table.toNumber, table.lineNo),
]);

// Stock Opname
export const stockOpname = pgTable("stock_opname", {
  soId: integer("so_id").primaryKey().generatedByDefaultAsIdentity(),
  kodeGudang: varchar("kode_gudang", { length: 50 }),
  tanggal: date("tanggal"),
});

// Stock Opname Item List
export const soItemList = pgTable("so_itemlist", {
  soItemListId: integer("so_itemlist_id").primaryKey().generatedByDefaultAsIdentity(),
  soId: integer("so_id"),
  sn: varchar("sn", { length: 100 }),
  kodeItem: varchar("kode_item", { length: 50 }),
  namaItem: varchar("nama_item", { length: 255 }),
  qty: integer("qty"),
});



// Types
export type UpsertUser = typeof users.$inferInsert;
export type User = typeof users.$inferSelect;

export type InsertReferenceSheet = typeof referenceSheet.$inferInsert;
export type ReferenceSheet = typeof referenceSheet.$inferSelect;

export type InsertStore = typeof stores.$inferInsert;
export type Store = typeof stores.$inferSelect;

export type InsertDiscountType = typeof discountTypes.$inferInsert;
export type DiscountType = typeof discountTypes.$inferSelect;

export type InsertPricelist = typeof pricelist.$inferInsert;
export type Pricelist = typeof pricelist.$inferSelect;


export type InsertLaporanPenjualan = typeof laporanPenjualan.$inferInsert;
export type LaporanPenjualan = typeof laporanPenjualan.$inferSelect;

export type InsertBazar = typeof bazars.$inferInsert;
export type Bazar = typeof bazars.$inferSelect;

export type InsertSettlement = typeof settlements.$inferInsert;
export type Settlement = typeof settlements.$inferSelect;

export type InsertTransferOrder = typeof transferOrders.$inferInsert;
export type TransferOrder = typeof transferOrders.$inferSelect;

export type InsertToItemList = typeof toItemList.$inferInsert;
export type ToItemList = typeof toItemList.$inferSelect;

export type InsertStockOpname = typeof stockOpname.$inferInsert;
export type StockOpname = typeof stockOpname.$inferSelect;

export type InsertSoItemList = typeof soItemList.$inferInsert;
export type SoItemList = typeof soItemList.$inferSelect;

export type InsertStoreDiscount = typeof storeDiscounts.$inferInsert;
export type StoreDiscount = typeof storeDiscounts.$inferSelect;

export type InsertEdc = typeof edc.$inferInsert;
export type Edc = typeof edc.$inferSelect;

export type InsertStoreEdc = typeof storeEdc.$inferInsert;
export type StoreEdc = typeof storeEdc.$inferSelect;

export type InsertEdcSettlement = typeof edcSettlement.$inferInsert;
export type EdcSettlement = typeof edcSettlement.$inferSelect;

export type InsertStaff = typeof staff.$inferInsert;
export type Staff = typeof staff.$inferSelect;

export type InsertPosition = typeof positions.$inferInsert;
export type Position = typeof positions.$inferSelect;

// Schemas for validation
export const insertReferenceSheetSchema = createInsertSchema(referenceSheet);
export const insertStoreSchema = createInsertSchema(stores);
export const insertDiscountTypeSchema = createInsertSchema(discountTypes).omit({ discountId: true }).extend({
  discountAmount: z.coerce.number().min(0, "Discount amount must be positive")
});
export const insertPricelistSchema = createInsertSchema(pricelist).omit({ pricelistId: true });
export const insertLaporanPenjualanSchema = createInsertSchema(laporanPenjualan).omit({
  penjualanId: true, inventoryId: true, stockId: true,
});
export const insertBazarSchema = createInsertSchema(bazars).omit({ bazarId: true, createdAt: true, updatedAt: true });
export const insertSettlementSchema = createInsertSchema(settlements).omit({ settlementId: true });
export const insertTransferOrderSchema = createInsertSchema(transferOrders);
export const insertToItemListSchema = createInsertSchema(toItemList).omit({ toItemListId: true });
export const insertStockOpnameSchema = createInsertSchema(stockOpname).omit({ soId: true });
export const insertSoItemListSchema = createInsertSchema(soItemList).omit({ soItemListId: true });
export const insertEdcSchema = createInsertSchema(edc).omit({ edcId: true });
export const insertStoreEdcSchema = createInsertSchema(storeEdc).omit({ storeEdcId: true });
export const insertEdcSettlementSchema = createInsertSchema(edcSettlement).omit({ edcSettlementId: true });
export const insertStaffSchema = createInsertSchema(staff);
export const insertPositionSchema = createInsertSchema(positions).omit({ positionId: true });

// Stock table - replaces opening_stock with simplified schema
export const stock = pgTable("stock", {
  stockId: serial("stock_id").primaryKey(), // Using serial for auto-increment in PostgreSQL
  kodeGudang: varchar("kode_gudang", { length: 32 }).notNull().references(() => stores.kodeGudang),
  serialNumber: varchar("serial_number", { length: 128 }).notNull(),
  kodeItem: varchar("kode_item", { length: 128 }).notNull(),
  qty: integer("qty").notNull().default(1),
  tanggalIn: date("tanggal_in").notNull(),
  tanggalOut: date("tanggal_out"),
}, (table) => [
  index("idx_stock_serial_number").on(table.serialNumber),
  index("idx_stock_kodegudang_kodeitem").on(table.kodeGudang, table.kodeItem),
  index("idx_stock_tanggal_in").on(table.tanggalIn),
  index("idx_stock_tanggal_out").on(table.tanggalOut),
]);

export type InsertStock = typeof stock.$inferInsert;
export type Stock = typeof stock.$inferSelect;

export const insertStockSchema = createInsertSchema(stock).omit({ stockId: true });

// Virtual Store Inventory - tracks inventory per store with auto-updates from transfers and sales
export const virtualStoreInventory = pgTable("virtual_store_inventory", {
  inventoryId: serial("inventory_id").primaryKey(),
  kodeGudang: varchar("kode_gudang", { length: 50 }).notNull().references(() => stores.kodeGudang),
  sn: varchar("sn", { length: 100 }).notNull(),
  kodeItem: varchar("kode_item", { length: 50 }),
  sc: varchar("sc", { length: 100 }),
  namaBarang: varchar("nama_barang", { length: 255 }),
  qty: integer("qty").notNull().default(1),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_vsi_kode_gudang").on(table.kodeGudang),
  index("idx_vsi_sn").on(table.sn),
  index("idx_vsi_kode_item").on(table.kodeItem),
  index("idx_vsi_gudang_sn").on(table.kodeGudang, table.sn),
]);

export type InsertVirtualStoreInventory = typeof virtualStoreInventory.$inferInsert;
export type VirtualStoreInventory = typeof virtualStoreInventory.$inferSelect;

export const insertVirtualStoreInventorySchema = createInsertSchema(virtualStoreInventory).omit({ inventoryId: true, createdAt: true, updatedAt: true });

// Piutang (Receivable) Monthly Statements
export const piutangStatements = pgTable("piutang_statements", {
  statementId: serial("statement_id").primaryKey(),
  customerName: varchar("customer_name", { length: 255 }).notNull(),
  month: integer("month").notNull(),
  year: integer("year").notNull(),
  status: varchar("status", { length: 20 }).notNull().default("pending"),
  totalDebit: decimal("total_debit", { precision: 14, scale: 2 }).default("0"),
  totalCredit: decimal("total_credit", { precision: 14, scale: 2 }).default("0"),
  balance: decimal("balance", { precision: 14, scale: 2 }).default("0"),
  marginPercent: decimal("margin_percent", { precision: 5, scale: 2 }).default("0"),
  additionalFeePercent: decimal("additional_fee_percent", { precision: 5, scale: 2 }).default("0"),
  nettReceivable: decimal("nett_receivable", { precision: 14, scale: 2 }).default("0"),
  entriesSnapshot: text("entries_snapshot"),
  approvedBy: varchar("approved_by", { length: 255 }),
  approvedAt: timestamp("approved_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_piutang_customer_month").on(table.customerName, table.month, table.year),
  index("idx_piutang_status").on(table.status),
]);

export type InsertPiutangStatement = typeof piutangStatements.$inferInsert;
export type PiutangStatement = typeof piutangStatements.$inferSelect;
export const insertPiutangStatementSchema = createInsertSchema(piutangStatements).omit({ statementId: true, createdAt: true, updatedAt: true });

export const documentTemplates = pgTable("document_templates", {
  templateId: serial("template_id").primaryKey(),
  templateName: varchar("template_name", { length: 255 }).notNull(),
  templateType: varchar("template_type", { length: 50 }).notNull(),
  description: text("description"),
  headerHtml: text("header_html"),
  bodyHtml: text("body_html").notNull(),
  footerHtml: text("footer_html"),
  cssStyles: text("css_styles"),
  paperSize: varchar("paper_size", { length: 20 }).default("A4"),
  orientation: varchar("orientation", { length: 20 }).default("portrait"),
  marginTop: integer("margin_top").default(20),
  marginBottom: integer("margin_bottom").default(20),
  marginLeft: integer("margin_left").default(20),
  marginRight: integer("margin_right").default(20),
  isActive: boolean("is_active").default(true),
  createdBy: varchar("created_by", { length: 255 }),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_doc_template_type").on(table.templateType),
  index("idx_doc_template_active").on(table.isActive),
]);

export type InsertDocumentTemplate = typeof documentTemplates.$inferInsert;
export type DocumentTemplate = typeof documentTemplates.$inferSelect;
export const insertDocumentTemplateSchema = createInsertSchema(documentTemplates).omit({ templateId: true, createdAt: true, updatedAt: true });

// Return Orders (Surat Retur Toko)
export const returnOrders = pgTable("return_orders", {
  returnId: serial("return_id").primaryKey(),
  returnNumber: varchar("return_number", { length: 50 }).notNull().unique(),
  kodeGudang: varchar("kode_gudang", { length: 50 }).notNull().references(() => stores.kodeGudang),
  tanggal: date("tanggal").notNull(),
  reason: text("reason"),
  notes: text("notes"),
  status: varchar("status", { length: 20 }).notNull().default("draft"),
  createdBy: varchar("created_by", { length: 100 }),
  verifiedBy: varchar("verified_by", { length: 100 }),
  verifiedAt: timestamp("verified_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_return_kode_gudang").on(table.kodeGudang),
  index("idx_return_status").on(table.status),
  index("idx_return_tanggal").on(table.tanggal),
]);

// Return Order Items
export const returnItems = pgTable("return_items", {
  returnItemId: serial("return_item_id").primaryKey(),
  returnId: integer("return_id").notNull().references(() => returnOrders.returnId, { onDelete: "cascade" }),
  sn: varchar("sn", { length: 100 }),
  kodeItem: varchar("kode_item", { length: 50 }),
  namaItem: varchar("nama_item", { length: 255 }),
  qty: integer("qty").notNull().default(1),
  condition: varchar("condition", { length: 50 }).default("defective"),
  scanStatus: varchar("scan_status", { length: 20 }).default("pending"),
  scannedAt: timestamp("scanned_at"),
  scannedBy: varchar("scanned_by", { length: 100 }),
}, (table) => [
  index("idx_return_item_return_id").on(table.returnId),
  index("idx_return_item_sn").on(table.sn),
]);

export type InsertReturnOrder = typeof returnOrders.$inferInsert;
export type ReturnOrder = typeof returnOrders.$inferSelect;
export type InsertReturnItem = typeof returnItems.$inferInsert;
export type ReturnItem = typeof returnItems.$inferSelect;
export const insertReturnOrderSchema = createInsertSchema(returnOrders).omit({ returnId: true, createdAt: true, updatedAt: true });
export const insertReturnItemSchema = createInsertSchema(returnItems).omit({ returnItemId: true });

// Goods Receipt (Penerimaan Barang)
export const goodsReceipts = pgTable("goods_receipts", {
  receiptId: serial("receipt_id").primaryKey(),
  receiptNumber: varchar("receipt_number", { length: 50 }).notNull().unique(),
  kodeGudang: varchar("kode_gudang", { length: 50 }).notNull().references(() => stores.kodeGudang),
  sourceType: varchar("source_type", { length: 20 }).notNull().default("transfer"),
  sourceRef: varchar("source_ref", { length: 50 }),
  tanggal: date("tanggal").notNull(),
  notes: text("notes"),
  status: varchar("status", { length: 20 }).notNull().default("draft"),
  totalExpected: integer("total_expected").default(0),
  totalScanned: integer("total_scanned").default(0),
  totalMatched: integer("total_matched").default(0),
  totalDiscrepancy: integer("total_discrepancy").default(0),
  createdBy: varchar("created_by", { length: 100 }),
  verifiedBy: varchar("verified_by", { length: 100 }),
  verifiedAt: timestamp("verified_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_receipt_kode_gudang").on(table.kodeGudang),
  index("idx_receipt_status").on(table.status),
  index("idx_receipt_tanggal").on(table.tanggal),
  index("idx_receipt_source").on(table.sourceType, table.sourceRef),
]);

// Goods Receipt Items
export const receiptItems = pgTable("receipt_items", {
  receiptItemId: serial("receipt_item_id").primaryKey(),
  receiptId: integer("receipt_id").notNull().references(() => goodsReceipts.receiptId, { onDelete: "cascade" }),
  sn: varchar("sn", { length: 100 }),
  kodeItem: varchar("kode_item", { length: 50 }),
  namaItem: varchar("nama_item", { length: 255 }),
  expectedQty: integer("expected_qty").notNull().default(1),
  scannedQty: integer("scanned_qty").default(0),
  matchStatus: varchar("match_status", { length: 20 }).default("pending"),
  scannedAt: timestamp("scanned_at"),
  scannedBy: varchar("scanned_by", { length: 100 }),
}, (table) => [
  index("idx_receipt_item_receipt_id").on(table.receiptId),
  index("idx_receipt_item_sn").on(table.sn),
]);

export type InsertGoodsReceipt = typeof goodsReceipts.$inferInsert;
export type GoodsReceipt = typeof goodsReceipts.$inferSelect;
export type InsertReceiptItem = typeof receiptItems.$inferInsert;
export type ReceiptItem = typeof receiptItems.$inferSelect;
export const insertGoodsReceiptSchema = createInsertSchema(goodsReceipts).omit({ receiptId: true, createdAt: true, updatedAt: true });
export const insertReceiptItemSchema = createInsertSchema(receiptItems).omit({ receiptItemId: true });

// HR Letters (Surat)
export const hrLetters = pgTable("hr_letters", {
  letterId: serial("letter_id").primaryKey(),
  letterNumber: varchar("letter_number", { length: 100 }).notNull(),
  letterType: varchar("letter_type", { length: 50 }).notNull(),
  recipientNik: varchar("recipient_nik", { length: 50 }).references(() => staff.nik),
  recipientName: varchar("recipient_name", { length: 255 }).notNull(),
  recipientPosition: varchar("recipient_position", { length: 100 }),
  recipientCounter: varchar("recipient_counter", { length: 255 }),
  brand: varchar("brand", { length: 100 }).default("RISE BED ACCESSORIES"),
  subject: varchar("subject", { length: 255 }),
  body: text("body"),
  effectiveDate: date("effective_date"),
  endDate: date("end_date"),
  reason: text("reason"),
  metadata: jsonb("metadata"),
  status: varchar("status", { length: 20 }).default("draft").notNull(),
  issuedBy: varchar("issued_by", { length: 100 }),
  issuedByName: varchar("issued_by_name", { length: 255 }),
  issuedDate: date("issued_date"),
  acknowledgedAt: timestamp("acknowledged_at"),
  issuerSignature: text("issuer_signature"),
  recipientSignature: text("recipient_signature"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_hr_letter_type").on(table.letterType),
  index("idx_hr_letter_recipient").on(table.recipientNik),
  index("idx_hr_letter_status").on(table.status),
  index("idx_hr_letter_issued_date").on(table.issuedDate),
]);

export type InsertHrLetter = typeof hrLetters.$inferInsert;
export type HrLetter = typeof hrLetters.$inferSelect;
export const insertHrLetterSchema = createInsertSchema(hrLetters).omit({ letterId: true, createdAt: true, updatedAt: true, acknowledgedAt: true });

export const notifications = pgTable("notifications", {
  id: serial("id").primaryKey(),
  recipientNik: varchar("recipient_nik", { length: 50 }).notNull(),
  type: varchar("type", { length: 50 }).notNull(),
  title: varchar("title", { length: 500 }).notNull(),
  message: text("message"),
  referenceId: varchar("reference_id", { length: 100 }),
  referenceType: varchar("reference_type", { length: 50 }),
  isRead: boolean("is_read").default(false),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_notification_recipient").on(table.recipientNik),
  index("idx_notification_read").on(table.isRead),
]);

export type Notification = typeof notifications.$inferSelect;
export type InsertNotification = typeof notifications.$inferInsert;

export const companySigners = pgTable("company_signers", {
  id: serial("id").primaryKey(),
  nik: varchar("nik", { length: 50 }),
  positionName: varchar("position_name", { length: 100 }),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").defaultNow(),
});

export type CompanySigner = typeof companySigners.$inferSelect;
export type InsertCompanySigner = typeof companySigners.$inferInsert;
