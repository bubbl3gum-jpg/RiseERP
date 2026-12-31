import type {} from "express-session";
import express, { type Express } from "express";
import { createServer, type Server } from "http";
import { storage, SaleConflict } from "./storage";
import { authRouter } from "./authRoutes";
import { authenticate, authorize, requireAuth, requireStoreAuth, scopeToStore, getStoreScope, requireStoreOwnership, requireStockOpnameOwnership, callerCanAccessStore, requireBodyKodeGudangScope } from "./authMiddleware";
import crypto from 'crypto';
import { z } from "zod";
import { withCache, CACHE_KEYS, CACHE_TTL, invalidateCache, invalidateCachePattern } from "./cache";
import { cache } from "./cache";
import multer from "multer";
import * as XLSX from "xlsx";
import * as csv from "csv-parser";
import { parse as csvParse } from "csv-parse";
import { Readable } from "stream";
import { 
  insertLaporanPenjualanSchema, 
  insertSettlementSchema,
  insertTransferOrderSchema,
  insertStockOpnameSchema,
  insertSoItemListSchema,
  insertReferenceSheetSchema,
  insertPricelistSchema,
  insertDiscountTypeSchema,
  insertStoreSchema,
  insertStaffSchema,
  insertPositionSchema,
  insertToItemListSchema,
  insertBazarSchema,
  insertStoreTypeSchema,
  toItemList,
  hrLetters,
  type Pricelist 
} from "@shared/schema";
import { db } from "./db";
import { eq, sql } from "drizzle-orm";
import { insertVirtualStoreInventorySchema, virtualStoreInventory, laporanPenjualan } from "@shared/schema";
import { transferImportStorage, ObjectNotFoundError } from "./objectStorage";
import { ExcelProcessor } from "./excelProcessor";
import { validateImageDataUrl, stripFormulasInRow, hashId, safeHtml } from "./security";

// Progress tracking for imports
const importProgress = new Map<string, { current: number; total: number; status: string }>();

const LETTER_TYPE_MAP_SERVER: Record<string, string> = {
  surat_tugas_spg: "Surat Tugas SPG",
  surat_tugas_screening: "Surat Tugas Screening",
  surat_izin_cuti: "Surat Izin Cuti",
  surat_izin_terlambat: "Surat Izin Terlambat",
  surat_keterangan_karyawan: "Surat Keterangan Karyawan",
  surat_pembukaan_rekening: "Surat Pembukaan Rekening SPG",
  surat_pengajuan_seragam: "Surat Pengajuan Seragam",
  surat_tugas_spv: "Surat Tugas SPV",
  surat_vaklaring: "Surat Vaklaring",
  surat_matikan_nametag: "Surat Matikan Nametag",
  surat_phk: "Surat PHK",
  surat_peringatan_1: "Surat Peringatan (SP-1)",
  surat_peringatan_2: "Surat Peringatan (SP-2)",
  surat_peringatan_3: "Surat Peringatan (SP-3)",
  surat_tugas_perbantuan: "Surat Tugas Perbantuan",
  izin_bawa_hp: "Izin Bawa HP",
  retur_ke_supplier: "Retur ke Supplier",
};

// Price resolution function based on the business rules
function resolvePriceFromPricelist(
  pricelist: Pricelist[], 
  serialNumber?: string,
  kodeItem?: string, 
  kelompok?: string,
  family?: string,
  deskripsiMaterial?: string,
  kodeMotif?: string
): { price: string, source: string } {
  
  // Step 1: Serial number exact match
  if (serialNumber) {
    const snMatch = pricelist.find(p => p.sn === serialNumber);
    if (snMatch) {
      const price = snMatch.sp || snMatch.normalPrice || '0';
      return { price: price.toString(), source: 'serial' };
    }
  }

  // Step 2: Kode item exact match
  if (kodeItem) {
    const kiMatch = pricelist.find(p => p.kodeItem === kodeItem);
    if (kiMatch) {
      const price = kiMatch.sp || kiMatch.normalPrice || '0';
      return { price: price.toString(), source: 'item' };
    }
  }

  // Step 3: Generic match (family + deskripsi_material with empty kelompok and kode_motif)
  let genericPrice = '';
  if (family && deskripsiMaterial) {
    const genericMatch = pricelist.find(p => 
      p.family === family && 
      p.deskripsiMaterial === deskripsiMaterial &&
      (!p.kelompok || p.kelompok === '') &&
      (!p.kodeMotif || p.kodeMotif === '')
    );
    if (genericMatch) {
      genericPrice = (genericMatch.sp || genericMatch.normalPrice || '0').toString();
    }
  }

  // Step 4: Best match with scoring
  let bestPrice = '';
  if (family && deskripsiMaterial) {
    const rowsFE = pricelist.filter(p => p.family === family && p.deskripsiMaterial === deskripsiMaterial);
    
    if (rowsFE.length > 0) {
      let topScore = 0;
      let bestMatch: Pricelist | null = null;

      for (const row of rowsFE) {
        let score = 0;
        if (row.kelompok === kelompok) score += 1;
        if (row.kodeMotif === kodeMotif) score += 1;

        if (score > topScore) {
          topScore = score;
          bestMatch = row;
        }
      }

      if (topScore > 0 && (kelompok || kodeMotif) && bestMatch) {
        bestPrice = (bestMatch.sp || bestMatch.normalPrice || '0').toString();
      }
    }
  }

  // Step 5: Apply precedence
  if (bestPrice) {
    return { price: bestPrice, source: 'best' };
  } else {
    const hasRef = !!(serialNumber || kodeItem || kelompok || kodeMotif);
    if (hasRef && genericPrice) {
      return { price: genericPrice, source: 'generic' };
    }
  }

  return { price: 'TIDAK DITEMUKAN', source: 'not_found' };
}

// Proper role checking middleware
const checkRole = (allowedRoles: string[]) => {
  return async (req: any, res: any, next: any) => {
    // Check authentication first
    if (!req.auth?.email) {
      return res.status(401).json({ message: "User not authenticated" });
    }
    
    // Get user role from auth payload
    const userRole = req.auth.role || req.auth.jabatan;
    
    // Check if user's role is in the allowed roles
    if (!allowedRoles.includes(userRole)) {
      console.log(`Access denied: User role '${userRole}' not in allowed roles: [${allowedRoles.join(', ')}]`);
      return res.status(403).json({ 
        message: "Access denied: Insufficient role permissions",
        userRole: userRole,
        requiredRoles: allowedRoles
      });
    }
    
    console.log(`Access granted: User role '${userRole}' matches allowed roles`);
    next();
  };
};

// Configure multer for file uploads.
// Audit finding H-04: stricter filter — extension AND mime must align with the
// declared file class. Magic-byte verification happens on first parse for
// CSV/XLSX content (see assertSpreadsheetMagic below).
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB
    files: 1,
    fields: 50,
  },
  fileFilter: (req, file, cb) => {
    // IMP-5 (audit follow-up): the okMimes set below is a soft hint only.
    // 'application/octet-stream' is intentionally permitted because some
    // browsers/upload clients send that mime for .xlsx (and occasionally
    // .csv exported from spreadsheet apps), and gating purely on mime would
    // reject legitimate uploads. The canonical defense against renamed-PNG
    // /-fake-spreadsheet payloads is assertSpreadsheetMagic() below, which
    // runs after multer buffers the file and verifies the actual file bytes
    // (XLSX zip magic, XLS CFBF signature). This filter only prevents the
    // grossest abuses (e.g. text/html, application/javascript). Treat it
    // as a minor optimisation, not a security boundary — H-04 is closed
    // by the magic-byte check, not this set.
    const okMimes = new Set([
      'text/csv',
      'application/csv',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/octet-stream', // soft hint — see comment block above
    ]);
    const ext = (file.originalname.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
    const okExt = ext === 'csv' || ext === 'xlsx' || ext === 'xls';
    if (!okExt) {
      return cb(new Error('Invalid file extension. Only .csv, .xls, .xlsx are allowed.'));
    }
    if (!okMimes.has(file.mimetype)) {
      return cb(new Error(`Invalid mime type: ${file.mimetype}`));
    }
    cb(null, true);
  }
});

/**
 * Audit finding H-04: verify the actual file bytes match the claimed type.
 * Call after multer has buffered the file. Throws if magic bytes look wrong.
 */
function assertSpreadsheetMagic(buffer: Buffer, originalname: string) {
  const ext = (originalname.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
  if (buffer.length < 8) {
    throw new Error('File is too small to be a valid spreadsheet');
  }
  if (ext === 'xlsx') {
    // XLSX is a zip — first bytes 50 4B 03 04 (or 05 06 / 07 08 for empty/spanned).
    if (!(buffer[0] === 0x50 && buffer[1] === 0x4b)) {
      throw new Error('Uploaded .xlsx file is not a valid ZIP/XLSX');
    }
  } else if (ext === 'xls') {
    // CFBF signature D0 CF 11 E0 A1 B1 1A E1
    const sig = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
    for (let i = 0; i < sig.length; i++) {
      if (buffer[i] !== sig[i]) throw new Error('Uploaded .xls file is not a valid OLE/CFBF document');
    }
  } else if (ext === 'csv') {
    // CSV must be plain text (no NUL bytes in the first KB).
    const sliceLen = Math.min(buffer.length, 4096);
    for (let i = 0; i < sliceLen; i++) {
      if (buffer[i] === 0) throw new Error('Uploaded .csv contains NUL bytes — likely a binary file misnamed as CSV');
    }
  }
}

import { parseCSVContent } from './parseCSV';

// Helper function to parse CSV data for different table types
function parseCSV(buffer: Buffer, tableName?: string): Promise<any[]> {
  return new Promise((resolve, reject) => {
    try {
      const csvContent = buffer.toString('utf-8');
      
      // Use enhanced CSV parsing for staff, fallback for others
      if (tableName === 'staff') {
        const results = parseCSVContent(csvContent, tableName);
        resolve(results);
      } else {
        // Fallback parsing for other table types
        const results: any[] = [];
        const stream = Readable.from(csvContent);
        stream
          .pipe(csv.default())
          .on('data', (data: any) => results.push(data))
          .on('end', () => resolve(results))
          .on('error', reject);
      }
    } catch (error) {
      reject(error);
    }
  });
}

// Helper function to parse Excel data
function parseExcel(buffer: Buffer): any[] {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const sheetName = workbook.SheetNames[0];
  const worksheet = workbook.Sheets[sheetName];
  const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1 });
  
  // Find the header row that contains "Kode Gudang" or similar
  let headerRowIndex = -1;
  let headers: string[] = [];
  
  for (let i = 0; i < jsonData.length; i++) {
    const row = jsonData[i] as any[];
    const rowStr = row.join(' ').toLowerCase();
    if (rowStr.includes('kode gudang') || rowStr.includes('kode_gudang') || rowStr.includes('kodegudang')) {
      headerRowIndex = i;
      // Only take first 3 columns
      headers = row.slice(0, 3).map((h: any) => String(h || '').trim());
      break;
    }
  }
  
  if (headerRowIndex === -1) {
    // Fallback to old behavior
    return XLSX.utils.sheet_to_json(worksheet);
  }
  
  
  // Process data rows
  const results: any[] = [];
  for (let i = headerRowIndex + 1; i < jsonData.length; i++) {
    const row = jsonData[i] as any[];
    if (row && row[0]) { // Only include rows with data in first column
      const rowData: any = {};
      headers.forEach((header, index) => {
        if (header && row[index] !== undefined && row[index] !== null && row[index] !== '') {
          rowData[header] = String(row[index]).trim();
        }
      });
      if (Object.keys(rowData).length > 0) {
        results.push(rowData);
      }
    }
  }
  
  return results;
}

// Helper function to validate and transform import data
function validateImportData(data: any[], tableName: string, schema: any): { valid: any[], invalid: any[], errors: string[] } {
  const valid: any[] = [];
  const invalid: any[] = [];
  const errors: string[] = [];

  data.forEach((row, index) => {
    try {
      // Clean and normalize column names 
      const cleanedRow: any = {};
      Object.keys(row).forEach(key => {
        const trimmedKey = key.trim().toLowerCase();
        const cleanKey = trimmedKey.replace(/\s+/g, ''); // Remove spaces for fallback
        let mappedKey = cleanKey;
        
        // Map common column name variations (check with spaces first, then without)
        const columnMappings: { [key: string]: { [key: string]: string } } = {
          'reference-sheet': {
            'kode item': 'kodeItem',
            'kodeitem': 'kodeItem',
            'kode_item': 'kodeItem',
            'item code': 'kodeItem',
            'itemcode': 'kodeItem',
            'nama item': 'namaItem',
            'namaitem': 'namaItem',
            'nama_item': 'namaItem',
            'item name': 'namaItem',
            'itemname': 'namaItem',
            'kelompok': 'kelompok',
            'group': 'kelompok',
            'kategori': 'kelompok',
            'category': 'kelompok',
            'family': 'family',
            'keluarga': 'family',
            'original code': 'originalCode',
            'originalcode': 'originalCode',
            'original_code': 'originalCode',
            'kode asli': 'originalCode',
            'kodeasli': 'originalCode',
            'color': 'color',
            'warna': 'color',
            'colours': 'color',
            'kode material': 'kodeMaterial',
            'kodematerial': 'kodeMaterial',
            'kode_material': 'kodeMaterial',
            'material code': 'kodeMaterial',
            'materialcode': 'kodeMaterial',
            'deskripsi material': 'deskripsiMaterial',
            'deskripsimaterial': 'deskripsiMaterial',
            'deskripsi_material': 'deskripsiMaterial',
            'material description': 'deskripsiMaterial',
            'materialdescription': 'deskripsiMaterial',
            'kode motif': 'kodeMotif',
            'kodemotif': 'kodeMotif',
            'kode_motif': 'kodeMotif',
            'motif code': 'kodeMotif',
            'motifcode': 'kodeMotif',
            'pattern code': 'kodeMotif',
            'deskripsi motif': 'deskripsiMotif',
            'deskripsimotif': 'deskripsiMotif',
            'deskripsi_motif': 'deskripsiMotif',
            'motif description': 'deskripsiMotif',
            'motifdescription': 'deskripsiMotif',
            'pattern description': 'deskripsiMotif'
          },
          'pricelist': {
            'kodeitem': 'kodeItem',
            'normalprice': 'normalPrice',
            'deskripsimaterial': 'deskripsiMaterial',
            'kodemotif': 'kodeMotif'
          },
          'discounts': {
            'discountcode': 'discountCode',
            'discounttype': 'discountType',
            'discountvalue': 'discountValue',
            'isactive': 'isActive'
          },
          'stores': {
            'kodegudang': 'kodeGudang',
            'namagudang': 'namaGudang',
            'jenisgudang': 'jenisGudang',
            // Handle space-separated headers
            'kode gudang': 'kodeGudang',
            'nama gudang': 'namaGudang', 
            'jenis gudang': 'jenisGudang'
          },
          'staff': {
            'nama_lengkap': 'namaLengkap',
            'namalengkap': 'namaLengkap',
            'nama lengkap': 'namaLengkap',
            'full name': 'namaLengkap',
            'fullname': 'namaLengkap',
            'tanggal_lahir': 'tanggalLahir',
            'tanggallahir': 'tanggalLahir',
            'tanggal lahir': 'tanggalLahir',
            'date of birth': 'tanggalLahir',
            'dateofbirth': 'tanggalLahir',
            'tanggal_masuk': 'tanggalMasuk',
            'tanggalmasuk': 'tanggalMasuk',
            'tanggal masuk': 'tanggalMasuk',
            'date joined': 'tanggalMasuk',
            'datejoined': 'tanggalMasuk',
            'tempat_lahir': 'tempatLahir',
            'tempatlahir': 'tempatLahir',
            'tempat lahir': 'tempatLahir',
            'place of birth': 'tempatLahir',
            'placeofbirth': 'tempatLahir',
            'no_hp': 'noHp',
            'nohp': 'noHp',
            'no hp': 'noHp',
            'phone number': 'noHp',
            'phone': 'noHp',
            'phonenumber': 'noHp'
          },
          'stock-opname': {
            'kodegudang': 'kodeGudang'
          },
          'transfers': {
            'fromgudang': 'fromGudang',
            'togudang': 'toGudang',
            'kodeitem': 'kodeItem'
          }
        };
        
        // Check mappings - first with spaces, then without
        if (columnMappings[tableName]) {
          if (columnMappings[tableName][trimmedKey]) {
            mappedKey = columnMappings[tableName][trimmedKey];
          } else if (columnMappings[tableName][cleanKey]) {
            mappedKey = columnMappings[tableName][cleanKey];
          }
        }
        
        cleanedRow[mappedKey] = row[key];
      });
      
      // Special validation for stores - check for blank store code or name
      if (tableName === 'stores') {
        if (!cleanedRow.kodeGudang || cleanedRow.kodeGudang.toString().trim() === '') {
          invalid.push(row);
          errors.push(`Row ${index + 1}: Store code cannot be blank`);
          return;
        }
        if (!cleanedRow.namaGudang || cleanedRow.namaGudang.toString().trim() === '') {
          invalid.push(row);
          errors.push(`Row ${index + 1}: Store name cannot be blank`);
          return;
        }
      }
      
      // Special validation for reference sheet - check for blank item code or name
      if (tableName === 'reference-sheet') {
        if (!cleanedRow.kodeItem || cleanedRow.kodeItem.toString().trim() === '') {
          invalid.push(row);
          errors.push(`Row ${index + 1}: Item code cannot be blank`);
          return;
        }
        if (!cleanedRow.namaItem || cleanedRow.namaItem.toString().trim() === '') {
          invalid.push(row);
          errors.push(`Row ${index + 1}: Item name cannot be blank`);
          return;
        }
      }
      
      // Audit finding H-07: neutralise spreadsheet formula prefixes before persisting.
      const safeRow = stripFormulasInRow(cleanedRow);
      const validated = schema.parse(safeRow);
      valid.push(validated);
    } catch (error) {
      invalid.push(row);
      errors.push(`Row ${index + 1}: ${error instanceof Error ? error.message : 'Validation failed'}`);
    }
  });

  return { valid, invalid, errors };
}

export async function registerRoutes(app: Express): Promise<Server> {
  // Use new auth router
  app.use(authRouter);

  // Initialize simple import system
  console.log('🚀 Simple import system initialized');

  // Health check
  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // Database ping
  app.get('/api/db-ping', (req, res) => {
    res.json({ status: 'connected', timestamp: new Date().toISOString() });
  });


  // Progress tracking endpoints
  app.get('/api/import/progress/:importId', (req, res) => {
    const { importId } = req.params;
    const progress = importProgress.get(importId);
    if (!progress) {
      return res.status(404).json({ message: 'Import not found' });
    }
    res.json(progress);
  });

  // SSE stream of import progress. The import modal subscribes here as soon
  // as it gets a jobId from POST /api/import; this endpoint emits the
  // current state every 500ms until status === 'completed' or 'failed'.
  app.get('/api/import/progress/:importId/stream', (req, res) => {
    const { importId } = req.params;
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();

    let closed = false;
    req.on('close', () => { closed = true; });

    const tick = () => {
      if (closed) return;
      const p: any = importProgress.get(importId);
      if (!p) {
        res.write(`data: ${JSON.stringify({ status: 'failed', error: 'Import not found' })}\n\n`);
        res.end();
        return;
      }
      const event: any = {
        status: p.status,
        message: p.message || p.status,
        progress: { current: p.current, total: p.total, stage: p.stage || p.status },
      };
      if (p.status === 'completed' && p.result) event.result = p.result;
      if (p.status === 'failed') event.error = p.error || 'Import failed';
      res.write(`data: ${JSON.stringify(event)}\n\n`);
      if (p.status === 'completed' || p.status === 'failed') {
        res.end();
        return;
      }
      setTimeout(tick, 500);
    };
    tick();
  });

  // Search endpoints for admin settings
  app.get('/api/search/reference-sheet', authenticate, async (req, res) => {
    try {
      const { q } = req.query;
      if (!q || typeof q !== 'string') {
        return res.status(400).json({ message: 'Query parameter required' });
      }
      const results = await storage.searchReferenceSheet(q);
      res.json(results);
    } catch (error) {
      console.error('Search reference sheet error:', error);
      res.status(500).json({ message: 'Search failed' });
    }
  });

  app.get('/api/search/stores', authenticate, async (req, res) => {
    try {
      const { q } = req.query;
      if (!q || typeof q !== 'string') {
        return res.status(400).json({ message: 'Query parameter required' });
      }
      const results = await storage.searchStores(q);
      res.json(results);
    } catch (error) {
      console.error('Search stores error:', error);
      res.status(500).json({ message: 'Search failed' });
    }
  });

  app.get('/api/search/staff', authenticate, async (req, res) => {
    try {
      const { q } = req.query;
      if (!q || typeof q !== 'string') {
        return res.status(400).json({ message: 'Query parameter required' });
      }
      const results = await storage.searchStaff(q);
      res.json(results);
    } catch (error) {
      console.error('Search staff error:', error);
      res.status(500).json({ message: 'Search failed' });
    }
  });

  // Legacy auth route - now handled by authRouter

  // User permissions route
  app.get('/api/user/permissions', authenticate, async (req: any, res) => {
    try {
      const userEmail = req.auth.email;
      const cacheKey = `${CACHE_KEYS.USER_PERMISSIONS}_${userEmail}`;
      
      const permissions = await withCache(
        cacheKey,
        CACHE_TTL.USER_PERMISSIONS,
        () => storage.getUserPermissions(userEmail)
      );
      
      res.json(permissions);
    } catch (error) {
      console.error("Error fetching user permissions:", error);
      res.status(500).json({ message: "Failed to fetch user permissions" });
    }
  });

  // The current app authenticates via bearer tokens. The older session-only
  // endpoints are dormant unless a deployment mounts express-session.
  app.use(['/api/store', '/api/staff/auth', '/api/staff/current', '/api/staff/logout'], (req, res, next) => {
    if (req.session || (req.method === 'GET' && req.originalUrl.split('?')[0] === '/api/store/current')) return next();
    return res.status(410).json({ message: "Use the signed-in account and store selection under /api/auth." });
  });

  // Store authentication route
  app.post('/api/store/auth', authenticate, async (req, res) => {
    try {
      const { kodeGudang, username, password } = req.body;
      
      if (!kodeGudang || !username || !password) {
        return res.status(400).json({ message: "Store code, username and password are required" });
      }

      const store = await storage.getStoreByKode(kodeGudang);
      if (!store) {
        return res.status(404).json({ message: "Store not found" });
      }

      // Audit finding C-01: bcrypt-aware compare with legacy plaintext fallback.
      const stored = String(store.storePassword ?? "");
      let pwOk = false;
      if (stored.startsWith("$2a$") || stored.startsWith("$2b$") || stored.startsWith("$2y$")) {
        const bcrypt = await import("bcrypt");
        pwOk = await bcrypt.compare(password, stored);
      } else if (stored.length > 0) {
        const a = Buffer.from(stored);
        const b = Buffer.from(password);
        const { timingSafeEqual } = await import("crypto");
        pwOk = a.length === b.length && timingSafeEqual(a, b);
        if (pwOk) {
          try {
            const bcrypt = await import("bcrypt");
            const newHash = await bcrypt.hash(password, 10);
            await storage.updateStorePassword(store.kodeGudang, newHash);
          } catch (e) {
            console.error('Failed to rehash legacy store password:', e);
          }
        }
      }
      if (store.storeUsername !== username || !pwOk) {
        return res.status(401).json({ message: "Invalid store credentials" });
      }

      // Store the authenticated store and login type in session
      (req.session as any).authenticatedStore = kodeGudang;
      (req.session as any).storeLoginType = kodeGudang === 'ALL_STORE' ? 'all_store' : 'single_store';
      
      res.json({ 
        message: "Store authentication successful", 
        store: {
          kodeGudang: store.kodeGudang,
          namaGudang: store.namaGudang,
          jenisGudang: store.jenisGudang
        },
        loginType: kodeGudang === 'ALL_STORE' ? 'all_store' : 'single_store'
      });
    } catch (error) {
      console.error("Error authenticating store:", error);
      res.status(500).json({ message: "Failed to authenticate store" });
    }
  });

  // Get current authenticated store
  app.get('/api/store/current', authenticate, async (req, res) => {
    try {
      if (!req.session) {
        const code = req.auth?.store_id || req.auth?.storeId;
        const canSwitch = getStoreScope(req).allStores;
        return res.json({
          store: code && code !== 'ALL_STORE' ? { kodeGudang: code, namaGudang: req.auth?.store_name || code } : null,
          loginType: canSwitch ? 'all_store' : 'single_store', canSwitchStores: canSwitch
        });
      }
      const authenticatedStore = (req.session as any).authenticatedStore;
      const storeLoginType = (req.session as any).storeLoginType || 'single_store';
      
      if (!authenticatedStore) {
        return res.json({ store: null, loginType: null, canSwitchStores: false });
      }

      const store = await storage.getStoreByKode(authenticatedStore);
      if (!store) {
        // Clear invalid store from session
        delete (req.session as any).authenticatedStore;
        delete (req.session as any).storeLoginType;
        return res.json({ store: null, loginType: null, canSwitchStores: false });
      }

      res.json({ 
        store: {
          kodeGudang: store.kodeGudang,
          namaGudang: store.namaGudang,
          jenisGudang: store.jenisGudang
        },
        loginType: storeLoginType,
        canSwitchStores: storeLoginType === 'all_store'
      });
    } catch (error) {
      console.error("Error fetching current store:", error);
      res.status(500).json({ message: "Failed to fetch current store" });
    }
  });

  // Store switch route (for All Store users only)
  app.post('/api/store/switch', authenticate, async (req, res) => {
    try {
      const { kodeGudang } = req.body;
      const storeLoginType = (req.session as any).storeLoginType;
      
      // Only allow store switching for all_store users
      if (storeLoginType !== 'all_store') {
        return res.status(403).json({ message: "Store switching not allowed for single store users" });
      }
      
      if (!kodeGudang) {
        return res.status(400).json({ message: "Store code is required" });
      }

      const store = await storage.getStoreByKode(kodeGudang);
      if (!store) {
        return res.status(404).json({ message: "Store not found" });
      }

      // Update the current store in session
      (req.session as any).authenticatedStore = kodeGudang;
      
      res.json({ 
        message: "Store switched successfully", 
        store: {
          kodeGudang: store.kodeGudang,
          namaGudang: store.namaGudang,
          jenisGudang: store.jenisGudang
        }
      });
    } catch (error) {
      console.error("Error switching store:", error);
      res.status(500).json({ message: "Failed to switch store" });
    }
  });

  // Store logout route
  app.post('/api/store/logout', authenticate, async (req, res) => {
    try {
      delete (req.session as any).authenticatedStore;
      delete (req.session as any).storeLoginType;
      res.json({ message: "Store logout successful" });
    } catch (error) {
      console.error("Error logging out from store:", error);
      res.status(500).json({ message: "Failed to logout from store" });
    }
  });

  // Staff authentication route
  app.post('/api/staff/auth', async (req, res) => {
    try {
      const { email, password } = req.body;
      
      if (!email || !password) {
        return res.status(400).json({ message: "Email and password are required" });
      }

      const staff = await storage.getStaffByEmail(email);
      if (!staff || !staff.password || !(await (await import("./authService")).comparePasswords(password, staff.password))) {
        return res.status(401).json({ message: "Invalid email or password" });
      }

      // Store the authenticated staff in session
      (req.session as any).authenticatedStaff = {
        nik: staff.nik,
        email: staff.email,
        namaLengkap: staff.namaLengkap,
        jabatan: staff.jabatan
      };

      res.json({ 
        message: "Staff authentication successful", 
        staff: {
          nik: staff.nik,
          email: staff.email,
          namaLengkap: staff.namaLengkap,
          jabatan: staff.jabatan
        }
      });
    } catch (error) {
      console.error("Error authenticating staff:", error);
      res.status(500).json({ message: "Failed to authenticate staff" });
    }
  });

  // Get current authenticated staff
  app.get('/api/staff/current', async (req, res) => {
    try {
      const authenticatedStaff = (req.session as any).authenticatedStaff;
      res.json({ staff: authenticatedStaff || null });
    } catch (error) {
      console.error("Error fetching current staff:", error);
      res.status(500).json({ message: "Failed to fetch current staff" });
    }
  });

  // Staff logout route
  app.post('/api/staff/logout', async (req, res) => {
    try {
      delete (req.session as any).authenticatedStaff;
      res.json({ message: "Staff logout successful" });
    } catch (error) {
      console.error("Error logging out staff:", error);
      res.status(500).json({ message: "Failed to logout staff" });
    }
  });

  // Store dashboard with aggregated data from all stores
  app.get('/api/stores/dashboard', authenticate, async (req, res) => {
    try {
      const scope = getStoreScope(req);
      const allStores = await storage.getStores();
      const stores = scope.allStores
        ? allStores
        : allStores.filter(s => scope.storeIds.includes(s.kodeGudang));

      const today = new Date();
      const todayStr = today.toISOString().slice(0, 10);
      const day = today.getDay() || 7;
      const weekStart = new Date(today);
      weekStart.setDate(today.getDate() - (day - 1));
      const weekStartStr = weekStart.toISOString().slice(0, 10);
      const monthStartStr = new Date(today.getFullYear(), today.getMonth(), 1)
        .toISOString().slice(0, 10);

      const dashboardData = await Promise.all(stores.map(async (store) => {
        const [todayMetrics, weekMetrics, monthMetrics, recentSales] = await Promise.all([
          storage.getSalesAggregateByStore(store.kodeGudang, todayStr, todayStr),
          storage.getSalesAggregateByStore(store.kodeGudang, weekStartStr, todayStr),
          storage.getSalesAggregateByStore(store.kodeGudang, monthStartStr, todayStr),
          storage.getRecentSales(store.kodeGudang, 5),
        ]);

        return {
          store: {
            kodeGudang: store.kodeGudang,
            namaGudang: store.namaGudang,
            jenisGudang: store.jenisGudang,
          },
          metrics: {
            today: todayMetrics,
            week: weekMetrics,
            month: monthMetrics,
          },
          recentSales,
        };
      }));

      res.json(dashboardData);
    } catch (error) {
      console.error("Error fetching stores dashboard:", error);
      res.status(500).json({ message: "Failed to fetch stores dashboard" });
    }
  });

  // Price resolution endpoint
  app.get('/api/price/quote', authenticate, async (req, res) => {
    try {
      const {
        serial_number,
        kode_item,
        kelompok,
        family,
        deskripsi_material,
        kode_motif,
        discount_id,
        disc_by_amount
      } = req.query;

      // Get all pricelist items for resolution
      const pricelistItems = await storage.getPricelist();

      // Resolve base price
      const { price, source } = resolvePriceFromPricelist(
        pricelistItems,
        serial_number as string,
        kode_item as string,
        kelompok as string,
        family as string,
        deskripsi_material as string,
        kode_motif as string
      );

      // Parse price with robust error handling
      let unitPrice = 0;
      if (price && price !== 'TIDAK DITEMUKAN') {
        const parsedPrice = parseFloat(price);
        unitPrice = isNaN(parsedPrice) || parsedPrice < 0 ? 0 : parsedPrice;
      }
      let normalPrice = unitPrice;

      // Apply discount with error handling.
      // Manual-test bug #6: discountType is the *label* ('percentage', 'fixed',
      // 'override', …); the numeric magnitude lives in discountAmount. The old
      // implementation parsed discountType as a number, which silently zeroed
      // the discount for any label that wasn't itself digits — and could
      // collapse final_price under unexpected inputs. Dispatch on the label
      // and never zero the unit price unless the override discount explicitly
      // says so.
      let discountAmount = 0;
      let finalPrice = unitPrice;
      if (disc_by_amount) {
        const parsedDiscount = parseFloat(disc_by_amount as string);
        discountAmount = isNaN(parsedDiscount) || parsedDiscount < 0 ? 0 : parsedDiscount;
        discountAmount = Math.min(discountAmount, unitPrice);
        finalPrice = Math.max(0, unitPrice - discountAmount);
      } else if (discount_id) {
        const discounts = await storage.getDiscountTypes();
        const discount = discounts.find(d => d.discountId?.toString() === discount_id);
        if (discount) {
          const dt = String(discount.discountType || '').toLowerCase();
          const dv = parseFloat(String(discount.discountAmount ?? '0'));
          if (Number.isNaN(dv)) {
            // Unknown / non-numeric — preserve the unit price.
            finalPrice = unitPrice;
          } else if (dt === 'percentage' || dt === 'percent' || dt === '%') {
            const pct = Math.max(0, Math.min(100, dv));
            discountAmount = (unitPrice * pct) / 100;
            finalPrice = Math.max(0, unitPrice - discountAmount);
          } else if (dt === 'fixed' || dt === 'rupiah' || dt === 'idr') {
            discountAmount = Math.max(0, Math.min(unitPrice, dv));
            finalPrice = Math.max(0, unitPrice - discountAmount);
          } else if (dt === 'override' || dt === 'sp' || dt === 'pricelist_discount') {
            finalPrice = Math.max(0, dv);
            discountAmount = Math.max(0, unitPrice - finalPrice);
          } else {
            // Unrecognised label — fall through to the un-discounted price.
            finalPrice = unitPrice;
          }
        }
      }

      res.json({
        normal_price: normalPrice,
        unit_price: unitPrice,
        discount_amount: discountAmount,
        final_price: Math.max(0, finalPrice),
        source
      });

    } catch (error) {
      console.error('Price resolution error:', error);
      res.status(500).json({ message: 'Failed to resolve price' });
    }
  });


  // Import endpoint for bulk data upload with progress tracking
  // High-performance non-blocking import endpoint (sub-1s response time).
  // Audit finding H-10: gate behind admin/stockist roles. H-04: verify magic bytes.
  app.post('/api/import', authenticate, checkRole(['System Administrator', 'Stockist', 'Supervisor', 'Sales Administrator', 'HRD']), upload.single('file'), async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ message: 'No file uploaded' });
      }
      try {
        assertSpreadsheetMagic(req.file.buffer, req.file.originalname);
      } catch (e: any) {
        return res.status(400).json({ message: e.message || 'Invalid file' });
      }

      const { tableName, additionalData } = req.body;
      if (!tableName) {
        return res.status(400).json({ message: 'Table name is required' });
      }

      // Validate table name
      const validTables = ['reference-sheet', 'staff', 'stores', 'pricelist', 'discounts', 'edc', 'payment-methods', 'positions', 'stock-opname-items', 'transfer-items'];
      if (!validTables.includes(tableName)) {
        return res.status(400).json({ message: 'Invalid table name' });
      }

      console.log(`📂 Processing direct import: ${req.file.originalname} (${tableName})`);

      // Parse additional data if provided
      let parsedAdditionalData = null;
      if (additionalData) {
        try {
          parsedAdditionalData = JSON.parse(additionalData);
        } catch (error) {
          console.error('Failed to parse additional data:', error);
        }
      }

      // Process CSV directly for transfer-items
      if (tableName === 'transfer-items') {
        const csvContent = req.file.buffer.toString('utf-8');
        const { parse } = await import('csv-parse');
        
        const records = await new Promise<any[]>((resolve, reject) => {
          parse(csvContent, {
            columns: true,
            skip_empty_lines: true,
            trim: true
          }, (err, output) => {
            if (err) reject(err);
            else resolve(output);
          });
        });
        
        console.log(`📊 Parsed ${records.length} records from CSV`);
        
        const toNumber = parsedAdditionalData?.toNumber;
        if (!toNumber) {
          return res.status(400).json({ message: 'toNumber is required for transfer items' });
        }
        
        // Insert records directly
        const insertData = records.map(record => ({
          toNumber: toNumber,
          sn: record.sn || record.serial_number || record['Serial Number'] || '',
          kodeItem: record.kode_item || record.item_code || record['Item Code'] || '',
          namaItem: record.nama_item || record.item_name || record['Item Name'] || '',
          qty: parseInt(record.qty || record.quantity || '1') || 1
        })).filter(item => item.sn || item.kodeItem);
        
        if (insertData.length > 0) {
          await db.insert(toItemList).values(insertData);
          console.log(`✅ Inserted ${insertData.length} transfer items`);
        }
        
        return res.json({
          jobId: `direct-${Date.now()}`,
          message: 'Import completed successfully',
          status: 'completed',
          summary: {
            totalRecords: records.length,
            successfulRecords: insertData.length,
            failedRecords: records.length - insertData.length
          }
        });
      }

      // FIX: kicked the heavy work into the background. We respond with a
      // jobId immediately so the modal can stream progress; for a 16k-row
      // master that means the user sees a moving progress bar instead of
      // a 30-60s blocked dialog. The processing itself updates the
      // shared `importProgress` map; the SSE endpoint (above) reads it.
      const schemaByTable: Record<string, any> = {
        'reference-sheet': insertReferenceSheetSchema,
        'pricelist': insertPricelistSchema,
        'staff': insertStaffSchema,
        'stores': insertStoreSchema,
        'discounts': insertDiscountTypeSchema,
      };
      const schema = schemaByTable[tableName];
      if (!schema) {
        return res.status(400).json({ message: `Table type ${tableName} not yet supported in direct import` });
      }

      const importId = `imp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      importProgress.set(importId, { current: 0, total: 0, status: 'parsing', stage: 'Parsing file', message: 'Reading uploaded file', tableName } as any);

      // Respond immediately so the client can subscribe to progress.
      res.status(202).json({ jobId: importId, status: 'processing', message: 'Import started — track progress via SSE', tableName });

      // Background processing — fire-and-forget. Errors land in the progress map.
      const buf = req.file.buffer;
      const filename = req.file.originalname;
      const ext = (filename.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();

      void (async () => {
        try {
          let rows: any[] = [];
          try {
            rows = (ext === 'xlsx' || ext === 'xls')
              ? parseExcel(buf)
              : await parseCSV(buf, tableName);
          } catch (e: any) {
            importProgress.set(importId, { current: 0, total: 0, status: 'failed', error: `Failed to parse file: ${e?.message || e}` } as any);
            return;
          }

          importProgress.set(importId, { current: 0, total: rows.length, status: 'validating', stage: 'Validating rows', message: `Validating ${rows.length} rows`, tableName } as any);
          const { valid, invalid, errors } = validateImportData(rows, tableName, schema);

          let summary: any = {
            totalRecords: rows.length,
            validRecords: valid.length,
            invalidRecords: invalid.length,
          };
          let inserted = 0;

          importProgress.set(importId, { current: 0, total: valid.length || rows.length, status: 'inserting', stage: 'Writing to database', message: `Inserting ${valid.length} rows`, tableName } as any);

          if (tableName === 'reference-sheet') {
            const result = await storage.bulkInsertReferenceSheet(valid);
            inserted = result.success;
            summary = { ...summary, ...result.summary };
            importProgress.set(importId, { current: result.success, total: valid.length, status: 'inserting', stage: 'Writing to database', message: `Inserted ${result.success}/${valid.length}`, tableName } as any);
          } else if (tableName === 'pricelist') {
            for (let i = 0; i < valid.length; i++) {
              try { await storage.createPricelist(valid[i]); inserted++; }
              catch (e: any) { errors.push(`Pricelist row ${i + 1} failed: ${e?.message || e}`); }
              if (i % 25 === 0) importProgress.set(importId, { current: i + 1, total: valid.length, status: 'inserting', stage: 'Writing pricelist', message: `${i + 1}/${valid.length}`, tableName } as any);
            }
          } else if (tableName === 'staff') {
            await storage.bulkInsertStaff(valid);
            inserted = valid.length;
            importProgress.set(importId, { current: inserted, total: valid.length, status: 'inserting', stage: 'Writing staff', message: `Inserted ${inserted}`, tableName } as any);
          } else if (tableName === 'stores') {
            for (let i = 0; i < valid.length; i++) {
              try { await storage.createStore(valid[i]); inserted++; }
              catch (e: any) { errors.push(`Store row ${i + 1} failed: ${e?.message || e}`); }
              if (i % 5 === 0) importProgress.set(importId, { current: i + 1, total: valid.length, status: 'inserting', stage: 'Writing stores', message: `${i + 1}/${valid.length}`, tableName } as any);
            }
          } else if (tableName === 'discounts') {
            for (let i = 0; i < valid.length; i++) {
              try { await storage.createDiscountType(valid[i]); inserted++; }
              catch (e: any) { errors.push(`Discount row ${i + 1} failed: ${e?.message || e}`); }
              if (i % 5 === 0) importProgress.set(importId, { current: i + 1, total: valid.length, status: 'inserting', stage: 'Writing discounts', message: `${i + 1}/${valid.length}`, tableName } as any);
            }
          }

          try { invalidateCachePattern(tableName.replace(/-/g, '')); } catch {}

          importProgress.set(importId, {
            current: inserted,
            total: valid.length || rows.length,
            status: 'completed',
            stage: 'Done',
            message: `Imported ${inserted} of ${rows.length}`,
            tableName,
            result: {
              success: inserted,
              failed: invalid.length + Math.max(0, errors.length - invalid.length),
              errors: errors.slice(0, 50),
              summary,
            },
          } as any);

          // Reap completed jobs after 5 minutes so the map doesn't grow forever.
          setTimeout(() => importProgress.delete(importId), 5 * 60 * 1000);
        } catch (e: any) {
          console.error(`[import ${importId}] background error:`, e);
          importProgress.set(importId, { current: 0, total: 0, status: 'failed', error: e?.message || 'Import failed' } as any);
          setTimeout(() => importProgress.delete(importId), 5 * 60 * 1000);
        }
      })();
      return;

    } catch (error) {
      console.error('❌ Direct import error:', error);
      res.status(500).json({
        message: 'Import failed',
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });




  // Get all import jobs for monitoring (admin only) - optimized with caching
  app.get('/api/import/jobs', authenticate, (req, res) => {
    // Add cache headers to prevent excessive polling
    res.set('Cache-Control', 'public, max-age=30'); // Cache for 30 seconds
    res.set('ETag', '"empty-jobs"');
    
    // Return 304 Not Modified if client has cached version
    if (req.headers['if-none-match'] === '"empty-jobs"') {
      return res.status(304).send();
    }
    
    res.json([]); // No jobs in direct import mode
  });


  // Production-ready transfer import system
  const { transferImportStorage } = await import('./objectStorage');
  const { transferImportProcessor } = await import('./transferImportProcessor');
  const { pricelistImportProcessor } = await import('./pricelistImportProcessor');
  
  // Initiate transfer import - returns presigned URL for direct S3 upload
  app.post('/api/transfer-imports/initiate', authenticate, async (req, res) => {
    try {
      const { fileName, contentType, expectedSchema } = req.body;
      
      if (!fileName || !contentType) {
        return res.status(400).json({ message: 'fileName and contentType are required' });
      }

      if (expectedSchema !== 'transfer-items') {
        return res.status(400).json({ message: 'Only transfer-items schema is supported' });
      }

      const result = await transferImportStorage.generatePresignedUploadUrl(fileName, contentType);
      
      res.json({
        uploadId: result.uploadId,
        presignedUrl: result.presignedUrl,
        fileKey: result.fileKey,
        expiresInSeconds: result.expiresInSeconds,
        idempotencyKey: `idem_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
      });

    } catch (error) {
      console.error('❌ Transfer import initiate error:', error);
      res.status(500).json({ 
        message: 'Failed to initiate import',
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });

  // Complete transfer import - starts background processing
  app.post('/api/transfer-imports/complete', authenticate, async (req, res) => {
    try {
      const { uploadId, fileKey, fileSize, fileSha256, idempotencyKey, toNumber } = req.body;
      
      if (!uploadId || !fileKey || !fileSize || !fileSha256 || !idempotencyKey || !toNumber) {
        return res.status(400).json({ 
          message: 'uploadId, fileKey, fileSize, fileSha256, idempotencyKey, and toNumber are required' 
        });
      }

      // Extract filename from fileKey
      const fileName = fileKey.split('/').pop() || 'unknown.csv';

      const job = transferImportProcessor.createJob({
        uploadId,
        fileKey,
        fileName,
        fileSize: parseInt(fileSize),
        fileSha256,
        toNumber: toNumber,
        idempotencyKey
      });

      res.json({
        jobId: uploadId,
        status: job.status
      });

    } catch (error) {
      console.error('❌ Transfer import complete error:', error);
      res.status(500).json({
        message: 'Failed to complete import',
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });

  // Get transfer import status
  app.get('/api/transfer-imports/:uploadId/status', authenticate, (req, res) => {
    try {
      const { uploadId } = req.params;
      const job = transferImportProcessor.getJob(uploadId);
      
      if (!job) {
        return res.status(404).json({ message: 'Import job not found' });
      }

      res.json({
        phase: job.progress.phase,
        rowsTotal: job.progress.rowsTotal,
        rowsParsed: job.progress.rowsParsed,
        rowsValid: job.progress.rowsValid,
        rowsWritten: job.progress.rowsWritten,
        rowsFailed: job.progress.rowsFailed,
        duplicatesSkipped: job.progress.duplicatesSkipped,
        throughputRps: job.progress.throughputRps,
        etaSeconds: job.progress.etaSeconds,
        startedAt: job.progress.startedAt,
        updatedAt: job.progress.updatedAt,
        status: job.status
      });

    } catch (error) {
      console.error('❌ Transfer import status error:', error);
      res.status(500).json({
        message: 'Failed to get import status',
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });

  // Server-sent events for real-time progress updates
  // SSE endpoint - uses uploadId as security token (no auth header due to EventSource API limitations)
  app.get('/api/transfer-imports/:uploadId/events', (req, res) => {
    const { uploadId } = req.params;
    const job = transferImportProcessor.getJob(uploadId);
    
    if (!job) {
      return res.status(404).json({ message: 'Import job not found' });
    }

    // Set up SSE
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Cache-Control'
    });

    // Send initial status
    res.write(`data: ${JSON.stringify({
      phase: job.progress.phase,
      rowsTotal: job.progress.rowsTotal,
      rowsParsed: job.progress.rowsParsed,
      rowsValid: job.progress.rowsValid,
      rowsWritten: job.progress.rowsWritten,
      rowsFailed: job.progress.rowsFailed,
      throughputRps: job.progress.throughputRps,
      etaSeconds: job.progress.etaSeconds,
      status: job.status
    })}\n\n`);

    // Subscribe to progress updates
    transferImportProcessor.subscribeToProgress(uploadId, (progress) => {
      res.write(`data: ${JSON.stringify({
        phase: progress.phase,
        rowsTotal: progress.rowsTotal,
        rowsParsed: progress.rowsParsed,
        rowsValid: progress.rowsValid,
        rowsWritten: progress.rowsWritten,
        rowsFailed: progress.rowsFailed,
        throughputRps: progress.throughputRps,
        etaSeconds: progress.etaSeconds,
        status: job.status
      })}\n\n`);
    });

    // Clean up on client disconnect
    req.on('close', () => {
      transferImportProcessor.unsubscribeFromProgress(uploadId);
    });
  });

  // Simple direct import system (keep as fallback)

  // Retry single failed import record
  // Chunk-9b: gate retry behind the same role list as POST /api/import. Inline
  // scope checks per tableName run further down, after schema validation.
  app.post('/api/import/retry', authenticate, checkRole(['System Administrator', 'Stockist', 'Supervisor', 'Sales Administrator', 'HRD']), async (req, res) => {
    try {
      const { tableName, record } = req.body;

      if (!tableName || !record) {
        return res.status(400).json({ message: 'Table name and record data required' });
      }

      // Validate data based on table type
      let schema;
      let storageMethod: string;
      
      switch (tableName) {
        case 'reference-sheet':
          schema = insertReferenceSheetSchema;
          storageMethod = 'createReferenceSheet';
          break;
        case 'pricelist':
          schema = insertPricelistSchema;
          storageMethod = 'createPricelist';
          break;
        case 'discounts':
          schema = insertDiscountTypeSchema;
          storageMethod = 'createDiscountType';
          break;
        case 'stores':
          schema = insertStoreSchema;
          storageMethod = 'createStore';
          break;
        case 'staff':
          schema = insertStaffSchema;
          storageMethod = 'createStaff';
          break;
        case 'stock-opname':
          schema = insertStockOpnameSchema;
          storageMethod = 'createStockOpname';
          break;
        case 'stock-opname-items':
          schema = insertSoItemListSchema;
          storageMethod = 'createSoItemList';
          break;
        case 'transfers':
          schema = insertTransferOrderSchema;
          storageMethod = 'createTransferOrder';
          break;
        case 'transfer-items':
          schema = insertToItemListSchema;
          storageMethod = 'createToItemList';
          break;
        default:
          return res.status(400).json({ message: 'Invalid table name' });
      }

      // Validate the record
      const validatedRecord = schema.parse(record);

      // Chunk-9b/9c: inline header-ownership scans, one per IDOR-shaped tableName.
      // Reads keys from record.* (nested), which differs from the canonical
      // create paths' req.body.* — surface diff is the route shape, not the threat.
      if (tableName === 'stock-opname-items') {
        const rawSoId = (validatedRecord as any).soId ?? (record as any).soId;
        const soId = Number(rawSoId);
        if (!Number.isInteger(soId) || soId <= 0) {
          return res.status(400).json({ success: false, message: 'Invalid or missing soId on record' });
        }
        const header = await storage.getStockOpnameById(soId);
        if (!header) {
          return res.status(404).json({ success: false, message: 'Stock opname not found' });
        }
        if (!callerCanAccessStore(req.auth!, header.kodeGudang || '', 'write')) {
          return res.status(403).json({
            success: false,
            message: "Access denied: this stock-opname belongs to a store you don't have access to",
          });
        }
      } else if (tableName === 'stock-opname') {
        // Chunk-9c: validate body kodeGudang against caller scope. Canonical path
        // (POST /api/stock-opname) uses scopeToStore (silent rewrite); the retry
        // path mirrors as validate-don't-rewrite, consistent with chunk 10's
        // settlements stance. Null kodeGudang passes through (handler decides).
        const target = (validatedRecord as any).kodeGudang ?? (record as any).kodeGudang;
        if (target && !callerCanAccessStore(req.auth!, String(target), 'write')) {
          return res.status(403).json({
            success: false,
            message: "Access denied: this stock-opname belongs to a store you don't have access to",
          });
        }
      } else if (tableName === 'transfers') {
        // Chunk-9c: caller must be able to write to AT LEAST ONE of dariGudang
        // or keGudang. The canonical POST /api/transfers has NO scope check
        // today — the retry path applies the stricter defensive rule and
        // surfaces the canonical gap as a follow-up finding.
        const dari = (validatedRecord as any).dariGudang ?? (record as any).dariGudang;
        const ke = (validatedRecord as any).keGudang ?? (record as any).keGudang;
        const passes =
          (dari && callerCanAccessStore(req.auth!, String(dari), 'write')) ||
          (ke && callerCanAccessStore(req.auth!, String(ke), 'write'));
        if (!passes) {
          return res.status(403).json({
            success: false,
            message: "Access denied: this transfer involves stores you don't have access to",
          });
        }
      } else if (tableName === 'transfer-items') {
        // Chunk-9c: parent FK lookup. Row carries toNumber → transfer_order
        // header, whose dariGudang/keGudang determine ownership. Same "either
        // endpoint" semantic as the transfers header case above.
        const rawTo = (validatedRecord as any).toNumber ?? (record as any).toNumber;
        if (!rawTo || typeof rawTo !== 'string') {
          return res.status(400).json({ success: false, message: 'Invalid or missing toNumber on record' });
        }
        const transfer = await storage.getTransferOrderByToNumber(String(rawTo));
        if (!transfer) {
          return res.status(404).json({ success: false, message: 'Transfer not found' });
        }
        const passes =
          callerCanAccessStore(req.auth!, transfer.dariGudang || '', 'write') ||
          callerCanAccessStore(req.auth!, transfer.keGudang || '', 'write');
        if (!passes) {
          return res.status(403).json({
            success: false,
            message: "Access denied: this transfer involves stores you don't have access to",
          });
        }
      }

      // Insert the record
      if (typeof (storage as any)[storageMethod] === 'function') {
        const result = await (storage as any)[storageMethod](validatedRecord);
        res.json({ success: true, record: result });
      } else {
        throw new Error(`Method ${storageMethod} not implemented`);
      }

    } catch (error) {
      console.error('Retry import error:', error);
      res.status(400).json({
        success: false,
        message: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });

  // IMP-6 (audit follow-up): /api/uploads/* handlers.
  // objectStorage.ts emits "presigned" URLs of shape
  //   /api/uploads/<uploadId>?fileKey=<encoded fileKey>
  // for the import flow (see TransferImportModal, PricelistImportModal,
  // server-side fetch in /api/transfers/create-with-import). Until now there
  // was no handler — the URLs dangled and the import progress bar was wired
  // to a 404. We persist via transferImportStorage.saveFile() and read via
  // getImportFile()/getFileContent(), both of which call resolvePath()
  // internally — that's the H-08 path-traversal guard, so callers cannot
  // reach files outside UPLOAD_DIR via fileKey manipulation.
  app.put('/api/uploads/:uploadId',
    authenticate,
    checkRole(['System Administrator', 'Stockist', 'Supervisor', 'Sales Administrator', 'HRD']),
    express.raw({ type: '*/*', limit: '10mb' }),
    async (req, res) => {
      const { uploadId } = req.params;
      const fileKey = typeof req.query.fileKey === 'string' ? req.query.fileKey : '';
      if (!fileKey) {
        return res.status(400).json({ message: 'Missing fileKey query parameter' });
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({ message: 'Empty request body' });
      }
      try {
        transferImportStorage.saveFile(fileKey, req.body);
        return res.status(200).json({ uploadId, fileKey });
      } catch (e: any) {
        const msg = String(e?.message || '');
        if (msg.startsWith('Path traversal blocked') || msg.startsWith('Absolute fileKey') || msg.startsWith('Null byte') || msg.startsWith('Invalid fileKey')) {
          return res.status(403).json({ message: 'Path traversal rejected' });
        }
        console.error('Upload failed:', e);
        return res.status(500).json({ message: 'Upload failed' });
      }
    }
  );

  app.get('/api/uploads/:uploadId', authenticate, async (req, res) => {
    const fileKey = typeof req.query.fileKey === 'string' ? req.query.fileKey : '';
    if (!fileKey) {
      return res.status(400).json({ message: 'Missing fileKey query parameter' });
    }
    try {
      // getImportFile preserves error types (ObjectNotFoundError vs traversal),
      // unlike getFileContent which wraps everything as "Failed to read file content".
      const file = await transferImportStorage.getImportFile(fileKey);
      const stream = file.createReadStream();
      stream.on('error', (err) => {
        console.error('Stream error reading uploaded file:', err);
        if (!res.headersSent) res.status(500).json({ message: 'Read failed' });
      });
      stream.pipe(res);
      return;
    } catch (e: any) {
      const msg = String(e?.message || '');
      if (msg.startsWith('Path traversal blocked') || msg.startsWith('Absolute fileKey') || msg.startsWith('Null byte') || msg.startsWith('Invalid fileKey')) {
        return res.status(403).json({ message: 'Path traversal rejected' });
      }
      if (e instanceof ObjectNotFoundError) {
        return res.status(404).json({ message: 'Not found' });
      }
      console.error('Read failed:', e);
      return res.status(500).json({ message: 'Read failed' });
    }
  });

  // Store monetary totals as decimals. The UI's finalPrice is a line total.
  const money = z.union([z.number(), z.string().trim().min(1)])
    .transform(Number).pipe(z.number().finite().min(0).max(9999999999.99))
    .transform(value => value.toFixed(2));
  const saleFields = insertLaporanPenjualanSchema.extend({
    kodeGudang: z.string().min(1).max(50).refine(value => value !== 'ALL_STORE'),
    kodeItem: z.string().min(1).max(50),
    sn: z.string().min(1).max(100),
    tanggal: z.string().date(),
    quantity: z.number().int().positive().max(2147483647),
    normalPrice: money.optional(),
    discByAmount: money,
    preOrder: z.literal(false).optional(),
  });

  const saleInput = (body: express.Request['body']) => ({
    ...body,
    ...(body.serialNumber !== undefined ? { sn: body.serialNumber } : {}),
    ...(body.finalPrice !== undefined ? { discByAmount: body.finalPrice } : {}),
  });

  function saleError(res: express.Response, error: unknown) {
    if (error instanceof SaleConflict) return res.status(409).json({ message: error.message });
    if (error instanceof z.ZodError) {
      return res.status(400).json({ message: 'Invalid sale details', errors: error.flatten().fieldErrors });
    }
    if (error instanceof Error && error.message === 'Sale not found') {
      return res.status(404).json({ message: error.message });
    }
    console.error("Sale operation failed:", error);
    return res.status(500).json({ message: 'Sale operation failed' });
  }

  const ownedSale = requireStoreOwnership(async req => {
    const sale = await storage.getSaleById(Number(req.params.id));
    return sale ? { kodeGudang: sale.kodeGudang, resource: sale } : null;
  });

  const saleResponse = (sale: import('@shared/schema').LaporanPenjualan) => ({
    penjualanId: sale.penjualanId,
    kodeGudang: sale.kodeGudang,
    tanggal: sale.tanggal,
    serialNumber: sale.sn,
    kodeItem: sale.kodeItem,
    quantity: sale.quantity,
    normalPrice: sale.normalPrice === null ? null : Number(sale.normalPrice),
    discByAmount: sale.discByAmount,
    notes: sale.notes,
    preOrder: sale.preOrder,
    itemId: sale.itemId,
    discountType: sale.discountType,
    paymentMethod: sale.paymentMethod,
    finalPrice: Number(sale.discByAmount || 0),
  });

  const salesEditors = checkRole(['SPG', 'Supervisor', 'Sales Administrator', 'System Administrator']);

  app.post('/api/sales', authenticate, salesEditors, async (req, res) => {
    try {
      const data = saleFields.parse({ quantity: 1, ...saleInput(req.body) });
      if (!data.paymentMethod?.trim() || !data.normalPrice || Number(data.normalPrice) <= 0) {
        return res.status(400).json({ message: 'Enter a payment method and positive unit price.' });
      }
      if (!callerCanAccessStore(req.auth!, data.kodeGudang, 'write')) {
        return res.status(403).json({ message: 'Cannot record sales for this store.' });
      }
      res.json(await storage.createSale(data));
    } catch (error) {
      saleError(res, error);
    }
  });

  app.get(['/api/sales', '/api/sales/:store/:date'], authenticate, authorize('sales:read'), async (req, res) => {
    try {
      const store = req.params.store ?? req.query.kode_gudang;
      const date = req.params.date ?? req.query.tanggal;
      if ((store && typeof store !== 'string') || (date && typeof date !== 'string')) {
        return res.status(400).json({ message: 'Invalid store or date.' });
      }
      const sales = await storage.getSales(store === 'ALL_STORE' ? undefined : store, date);
      res.json(sales.filter(sale => callerCanAccessStore(req.auth!, sale.kodeGudang ?? '', 'read')).map(saleResponse));
    } catch (error) {
      saleError(res, error);
    }
  });

  app.get('/api/sales/:id(\\d+)', authenticate, authorize('sales:read'), ownedSale, (req, res) => {
    res.json(saleResponse((req as any).resource));
  });

  app.put('/api/sales/:id(\\d+)', authenticate, salesEditors, ownedSale, async (req, res) => {
    try {
      const data = saleFields.partial().parse(saleInput(req.body));
      res.json(await storage.updateSale(Number(req.params.id), data));
    } catch (error) {
      saleError(res, error);
    }
  });

  app.delete('/api/sales/:id(\\d+)', authenticate, checkRole(['Supervisor', 'Sales Administrator', 'System Administrator']), ownedSale, async (req, res) => {
    try {
      await storage.deleteSale(Number(req.params.id));
      res.json({ message: 'Sale deleted successfully' });
    } catch (error) {
      saleError(res, error);
    }
  });

  // Settlement creation - Supervisors and above
  app.post('/api/settlements', authenticate, checkRole(['Supervisor', 'Sales Administrator', 'Finance', 'System Administrator']), requireBodyKodeGudangScope(), async (req, res) => {
    try {
      const { edcEntries, ...settlementData } = req.body;
      const validatedData = insertSettlementSchema.parse(settlementData);

      // Check if settlement already exists for this store/bazar + date
      if (validatedData.bazarId && !validatedData.kodeGudang) {
        const existing = await storage.getSettlementByBazarAndDate(
          validatedData.bazarId,
          validatedData.tanggal!
        );
        if (existing) {
          return res.status(400).json({ message: 'Settlement already exists for this bazar and date' });
        }
      } else if (validatedData.kodeGudang) {
        const existing = await storage.getSettlementByStoreAndDate(
          validatedData.kodeGudang,
          validatedData.tanggal!
        );
        if (existing) {
          return res.status(400).json({ message: 'Settlement already exists for this store and date' });
        }
      }

      const settlement = await storage.createSettlement(validatedData);

      // Create EDC settlement entries if provided
      if (edcEntries && Array.isArray(edcEntries) && edcEntries.length > 0) {
        for (const entry of edcEntries) {
          await storage.createEdcSettlement({
            settlementId: settlement.settlementId,
            tanggal: validatedData.tanggal!,
            settlementValue: entry.amount,
            storeEdcId: entry.edcId,
          });
        }
      }

      res.json(settlement);
    } catch (error) {
      console.error('Settlement creation error:', error);
      res.status(400).json({ message: 'Failed to create settlement' });
    }
  });

  // Settlement update - Supervisors and above
  // Audit finding H-03: enforce store-scope on settlement mutations.
  app.patch('/api/settlements/:id', authenticate, checkRole(['Supervisor', 'Sales Administrator', 'Finance', 'System Administrator']), requireStoreOwnership(async (req) => {
    const id = parseInt(req.params.id);
    const rows = await db.execute(sql`SELECT settlement_id, kode_gudang FROM settlement WHERE settlement_id = ${id} LIMIT 1`);
    if (rows.rows.length === 0) return null;
    const row = rows.rows[0] as any;
    return { kodeGudang: row.kode_gudang, resource: { settlementId: row.settlement_id } };
  }), requireBodyKodeGudangScope(), async (req, res) => {
    try {
      const { id } = req.params;
      const { edcEntries, ...settlementData } = req.body;
      const validatedData = insertSettlementSchema.partial().parse(settlementData);

      const settlement = await storage.updateSettlement(parseInt(id), validatedData);

      // Update EDC settlement entries if provided
      if (edcEntries && Array.isArray(edcEntries)) {
        // Delete existing EDC entries for this settlement
        await storage.deleteEdcSettlementsBySettlementId(parseInt(id));
        
        // Create new ones
        for (const entry of edcEntries) {
          await storage.createEdcSettlement({
            settlementId: settlement.settlementId,
            tanggal: settlement.tanggal!,
            settlementValue: entry.amount,
            storeEdcId: entry.edcId,
          });
        }
      }

      res.json(settlement);
    } catch (error) {
      console.error('Settlement update error:', error);
      res.status(400).json({ message: 'Failed to update settlement' });
    }
  });

  // Settlement deletion - Supervisors and above
  // Audit finding H-03: enforce store-scope on settlement mutations.
  app.delete('/api/settlements/:id', authenticate, checkRole(['Supervisor', 'Sales Administrator', 'Finance', 'System Administrator']), requireStoreOwnership(async (req) => {
    const id = parseInt(req.params.id);
    const rows = await db.execute(sql`SELECT settlement_id, kode_gudang FROM settlement WHERE settlement_id = ${id} LIMIT 1`);
    if (rows.rows.length === 0) return null;
    const row = rows.rows[0] as any;
    return { kodeGudang: row.kode_gudang, resource: { settlementId: row.settlement_id } };
  }), async (req, res) => {
    try {
      const { id } = req.params;
      const settlementId = parseInt(id);
      
      // Delete EDC settlement entries first (foreign key)
      await storage.deleteEdcSettlementsBySettlementId(settlementId);
      
      // Delete the settlement
      await storage.deleteSettlement(settlementId);
      
      res.json({ message: 'Settlement deleted successfully' });
    } catch (error) {
      console.error('Settlement deletion error:', error);
      res.status(400).json({ message: 'Failed to delete settlement' });
    }
  });

  // Get settlements
  app.get('/api/settlements', authenticate, async (req, res) => {
    try {
      const { kode_gudang, tanggal } = req.query;
      const settlements = await storage.getSettlements(kode_gudang as string, tanggal as string);
      const scope = getStoreScope(req);
      let results = settlements;
      if (!scope.allStores) {
        results = settlements.filter((s: any) => scope.storeIds.includes(s.kodeGudang));
      }
      res.json(results);
    } catch (error) {
      console.error('Get settlements error:', error);
      res.status(500).json({ message: 'Failed to get settlements' });
    }
  });

  // Get EDC settlements for multiple settlement IDs
  app.get('/api/edc-settlements', authenticate, async (req, res) => {
    try {
      const { settlement_ids } = req.query;
      if (!settlement_ids) {
        return res.json([]);
      }
      const ids = (settlement_ids as string).split(',').map(id => parseInt(id.trim())).filter(id => !isNaN(id));
      const edcSettlements = await storage.getEdcSettlementsBySettlementIds(ids);
      res.json(edcSettlements);
    } catch (error) {
      console.error('Get EDC settlements error:', error);
      res.status(500).json({ message: 'Failed to get EDC settlements' });
    }
  });

  // Reconciliation endpoint
  app.get('/api/settlements/reconcile', authenticate, async (req, res) => {
    try {
      const { kode_gudang, tanggal } = req.query;
      
      if (!kode_gudang || !tanggal) {
        return res.status(400).json({ message: 'kode_gudang and tanggal are required' });
      }

      // Get settlement for the store/date
      const settlement = await storage.getSettlementByStoreAndDate(
        kode_gudang as string,
        tanggal as string
      );

      if (!settlement) {
        return res.json({ status: 'FAIL', message: 'No settlement found' });
      }

      // Get sales for the day
      const sales = await storage.getSales(kode_gudang as string, tanggal as string);
      const totalSalesAmount = sales.reduce((sum, sale) => 
        sum + parseFloat(sale.discByAmount?.toString() || '0'), 0
      );

      // Simple reconciliation logic
      const expectedCash = parseFloat(settlement.cashAwal?.toString() || '0') + totalSalesAmount;
      const actualCash = parseFloat(settlement.cashAkhir?.toString() || '0');
      const variance = actualCash - expectedCash;

      let status = 'OK';
      if (Math.abs(variance) > 1000) { // Rp 1,000 tolerance
        status = variance > 0 ? 'WARN' : 'FAIL';
      }

      res.json({
        status,
        settlement,
        totalSalesAmount,
        expectedCash,
        actualCash,
        variance
      });

    } catch (error) {
      console.error('Reconciliation error:', error);
      res.status(500).json({ message: 'Failed to perform reconciliation' });
    }
  });

  // Transfer orders - Supervisors, Stockists, SPG, Store Supervisors
  app.post('/api/transfers', authenticate, checkRole(['Supervisor', 'Store Supervisor', 'Stockist', 'SPG', 'System Administrator']), async (req, res) => {
    try {
      const { transferType, returnReason, notes, creatorSignature, ...rest } = req.body;
      const validTransferTypes = ['transfer_order', 'transfer', 'return'];
      const effectiveType = transferType && validTransferTypes.includes(transferType) ? transferType : 'transfer_order';
      const userNik = (req as any).auth?.sub;

      // Chunk-9d: caller must be able to write to AT LEAST ONE of dariGudang
      // or keGudang. Mirrors the chunk-9c retry-path semantic.
      {
        const dari = (rest as any).dariGudang;
        const ke = (rest as any).keGudang;
        const passes =
          (dari && callerCanAccessStore((req as any).auth!, String(dari), 'write')) ||
          (ke && callerCanAccessStore((req as any).auth!, String(ke), 'write'));
        if (!passes) {
          return res.status(403).json({
            message: "Access denied: this transfer involves stores you don't have access to",
          });
        }
      }

      const validatedData = insertTransferOrderSchema.parse({
        ...rest,
        transferType: effectiveType,
        ...(effectiveType === 'return' && returnReason ? { returnReason } : {}),
        ...(notes ? { notes } : {}),
      });
      const transfer = await storage.createTransferOrder(validatedData);

      const fromStore = rest.dariGudang || validatedData.dariGudang;
      const toStore = rest.keGudang || validatedData.keGudang;
      let supervisorNik: string | null = null;
      const supervisorLookupStore = effectiveType === 'transfer_order' ? toStore : fromStore;
      if (supervisorLookupStore) {
        const supervisor = await storage.findSupervisorForStore(supervisorLookupStore);
        if (supervisor) supervisorNik = supervisor.nik;
      }
      const userRole = (req as any).auth?.role;
      const creatorIsSPG = userRole === 'SPG';
      let spgNikResolved: string | null = creatorIsSPG ? (userNik || null) : null;

      if (!creatorIsSPG) {
        const spgLookupStore = effectiveType === 'transfer_order' ? toStore : fromStore;
        if (spgLookupStore) {
          const spgResult = await db.execute(sql`
            SELECT s.nik FROM staff_stores ss
            INNER JOIN staff s ON ss.nik = s.nik
            WHERE ss.kode_gudang = ${spgLookupStore} AND s.jabatan = 'SPG' AND s.is_active = true
            LIMIT 1
          `);
          if (spgResult.rows.length > 0) {
            spgNikResolved = (spgResult.rows[0] as any).nik;
          }
        }
      }

      await db.execute(sql`
        UPDATE transfer_order SET
          creator_nik = ${userNik || null},
          spg_nik = ${spgNikResolved},
          supervisor_nik = ${supervisorNik}
        WHERE to_number = ${transfer.toNumber}
      `);

      const notifs: any[] = [];
      if (!creatorIsSPG && spgNikResolved && spgNikResolved !== userNik) {
        notifs.push({
          recipientNik: spgNikResolved,
          type: 'transfer_spg_sign',
          title: `Transfer ${transfer.toNumber} needs your signature`,
          message: `${validatedData.dariGudang} → ${validatedData.keGudang}. Please sign as SPG.`,
          referenceId: transfer.toNumber,
          referenceType: 'transfer',
        });
      }
      if (supervisorNik && supervisorNik !== userNik) {
        notifs.push({
          recipientNik: supervisorNik,
          type: 'transfer_confirm',
          title: `Transfer ${transfer.toNumber} needs your confirmation`,
          message: `${validatedData.dariGudang} → ${validatedData.keGudang}. Please review and sign.`,
          referenceId: transfer.toNumber,
          referenceType: 'transfer',
        });
      }
      try {
        const companySignerNiks = await storage.getEligibleCompanySignerNiks();
        for (const sNik of companySignerNiks) {
          if (sNik !== userNik) {
            notifs.push({
              recipientNik: sNik,
              type: 'transfer_company_sign',
              title: `Transfer ${transfer.toNumber} needs company signature`,
              message: `${validatedData.dariGudang} → ${validatedData.keGudang}. Sign on behalf of PT. Rancang Indah Sentosa.`,
              referenceId: transfer.toNumber,
              referenceType: 'transfer',
            });
          }
        }
        if (notifs.length > 0) await storage.createNotifications(notifs);
      } catch (notifErr) {
        console.error('Failed to create transfer notifications:', notifErr);
      }

      res.json(transfer);
    } catch (error) {
      console.error('Transfer creation error:', error);
      res.status(400).json({ message: 'Failed to create transfer order' });
    }
  });

  // Create transfer with immediate file import (REQUIRED FILE)
  // Audit finding H-10: gate behind transfer-creating roles.
  app.post('/api/transfers/create-with-import', authenticate, checkRole(['Supervisor', 'Store Supervisor', 'Stockist', 'SPG', 'System Administrator']), upload.single('file'), async (req, res) => {
    try {
      const { dariGudang, keGudang, tanggal, transferType, returnReason, notes } = req.body;
      const file = req.file;
      const userNik = (req as any).auth?.sub;

      // Chunk-9d: caller must be able to write to AT LEAST ONE of dariGudang
      // or keGudang. Body fields come straight from the multipart form here
      // (not nested under additionalData), so the check runs at top-of-handler
      // before any DB write or file processing.
      {
        const passes =
          (dariGudang && callerCanAccessStore((req as any).auth!, String(dariGudang), 'write')) ||
          (keGudang && callerCanAccessStore((req as any).auth!, String(keGudang), 'write'));
        if (!passes) {
          return res.status(403).json({
            message: "Access denied: this transfer involves stores you don't have access to",
          });
        }
      }

      if (file) {
        try {
          assertSpreadsheetMagic(file.buffer, file.originalname);
        } catch (e: any) {
          return res.status(400).json({ message: e.message || 'Invalid file' });
        }
      }

      const validTransferTypes = ['transfer_order', 'transfer', 'return'];
      const effectiveType = transferType && validTransferTypes.includes(transferType) ? transferType : 'transfer_order';

      if (!dariGudang || !keGudang || !file) {
        return res.status(400).json({ 
          message: 'Source store, destination store, and file are required' 
        });
      }

      // Validate stores are different
      if (dariGudang === keGudang) {
        return res.status(400).json({ 
          message: 'Source and destination stores must be different' 
        });
      }

      // Step 1: Parse file to extract TO number
      const fileName = file.originalname;
      const isExcel = fileName.toLowerCase().endsWith('.xlsx') || fileName.toLowerCase().endsWith('.xls');
      let records: any[] = [];
      
      if (isExcel) {
        const workbook = XLSX.read(file.buffer, { type: 'buffer' });
        const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
        records = XLSX.utils.sheet_to_json(firstSheet, { defval: '' });
      } else {
        // Parse CSV
        const csvContent = file.buffer.toString('utf-8');
        records = await new Promise((resolve, reject) => {
          const results: any[] = [];
          const parser = csvParse(csvContent, {
            columns: true,
            skip_empty_lines: true,
            trim: true,
          });
          parser.on('data', (data) => results.push(data));
          parser.on('end', () => resolve(results));
          parser.on('error', reject);
        });
      }

      // Extract TO number from file - if not found, auto-generate one
      let toNumber = transferImportProcessor.extractToNumber(records, fileName);
      if (!toNumber) {
        // Auto-generate TO number: YYMM-NNN format (e.g., 2601-001)
        const now = new Date();
        const yearMonth = `${now.getFullYear().toString().slice(-2)}${(now.getMonth() + 1).toString().padStart(2, '0')}`;
        
        // Get existing transfer orders to determine next sequence number
        const existingTransfers = await storage.getTransferOrders();
        const sameMonthTransfers = existingTransfers.filter((t: any) => 
          t.toNumber && t.toNumber.startsWith(yearMonth + '-')
        );
        
        // Find the highest sequence number for this month
        let maxSeq = 0;
        for (const t of sameMonthTransfers) {
          const seqMatch = t.toNumber.match(/-(\d+)$/);
          if (seqMatch) {
            const seq = parseInt(seqMatch[1]);
            if (seq > maxSeq) maxSeq = seq;
          }
        }
        
        toNumber = `${yearMonth}-${(maxSeq + 1).toString().padStart(3, '0')}`;
        console.log(`📋 Auto-generated TO number: ${toNumber}`);
      }

      // Step 2: Create transfer order with extracted/generated TO number
      const transferOrder = await storage.createTransferOrder({
        toNumber,
        transferType: effectiveType,
        dariGudang,
        keGudang,
        tanggal: tanggal || new Date().toISOString().split('T')[0],
        ...(effectiveType === 'return' && returnReason ? { returnReason } : {}),
        ...(notes ? { notes } : {}),
      });

      let supervisorNik: string | null = null;
      const supervisorStore = effectiveType === 'transfer_order' ? keGudang : dariGudang;
      if (supervisorStore) {
        const supervisor = await storage.findSupervisorForStore(supervisorStore);
        if (supervisor) supervisorNik = supervisor.nik;
      }
      const userRole2 = (req as any).auth?.role;
      const creatorIsSPG2 = userRole2 === 'SPG';
      let spgNikResolved2: string | null = creatorIsSPG2 ? (userNik || null) : null;

      if (!creatorIsSPG2) {
        const spgStore2 = effectiveType === 'transfer_order' ? keGudang : dariGudang;
        if (spgStore2) {
          const spgResult2 = await db.execute(sql`
            SELECT s.nik FROM staff_stores ss
            INNER JOIN staff s ON ss.nik = s.nik
            WHERE ss.kode_gudang = ${spgStore2} AND s.jabatan = 'SPG' AND s.is_active = true
            LIMIT 1
          `);
          if (spgResult2.rows.length > 0) {
            spgNikResolved2 = (spgResult2.rows[0] as any).nik;
          }
        }
      }

      await db.execute(sql`
        UPDATE transfer_order SET
          creator_nik = ${userNik || null},
          spg_nik = ${spgNikResolved2},
          supervisor_nik = ${supervisorNik}
        WHERE to_number = ${transferOrder.toNumber}
      `);

      const notifs2: any[] = [];
      if (!creatorIsSPG2 && spgNikResolved2 && spgNikResolved2 !== userNik) {
        notifs2.push({
          recipientNik: spgNikResolved2,
          type: 'transfer_spg_sign',
          title: `Transfer ${transferOrder.toNumber} needs your signature`,
          message: `${dariGudang} → ${keGudang}. Please sign as SPG.`,
          referenceId: transferOrder.toNumber,
          referenceType: 'transfer',
        });
      }
      if (supervisorNik && supervisorNik !== userNik) {
        notifs2.push({
          recipientNik: supervisorNik,
          type: 'transfer_confirm',
          title: `Transfer ${transferOrder.toNumber} needs your confirmation`,
          message: `${dariGudang} → ${keGudang}. Please review and sign.`,
          referenceId: transferOrder.toNumber,
          referenceType: 'transfer',
        });
      }
      try {
        const companySignerNiks = await storage.getEligibleCompanySignerNiks();
        for (const sNik of companySignerNiks) {
          if (sNik !== userNik) {
            notifs2.push({
              recipientNik: sNik,
              type: 'transfer_company_sign',
              title: `Transfer ${transferOrder.toNumber} needs company signature`,
              message: `${dariGudang} → ${keGudang}. Sign on behalf of PT. Rancang Indah Sentosa.`,
              referenceId: transferOrder.toNumber,
              referenceType: 'transfer',
            });
          }
        }
        if (notifs2.length > 0) await storage.createNotifications(notifs2);
      } catch (notifErr) {
        console.error('Failed to create transfer notifications:', notifErr);
      }

      // Step 3: Upload file to object storage  
      const contentType = file.mimetype || 'text/csv';
      
      const uploadResult = await transferImportStorage.generatePresignedUploadUrl(fileName, contentType);
      
      // Upload file buffer to presigned URL
      const uploadResponse = await fetch(uploadResult.presignedUrl, {
        method: 'PUT',
        body: file.buffer,
        headers: {
          'Content-Type': contentType,
        },
      });

      if (!uploadResponse.ok) {
        throw new Error('Failed to upload file to storage');
      }

      // Step 4: Create import job using extracted TO number
      const fileSha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
      
      const job = transferImportProcessor.createJob({
        uploadId: uploadResult.uploadId,
        fileKey: uploadResult.fileKey,
        fileName: fileName,
        fileSize: file.size,
        fileSha256,
        toNumber: transferOrder.toNumber,
        idempotencyKey: `create_${toNumber}_${Date.now()}`
      });

      // Wait briefly for initial processing
      await new Promise(resolve => setTimeout(resolve, 1000));

      // Get job status
      const jobStatus = transferImportProcessor.getJob(uploadResult.uploadId);

      res.json({
        toNumber: transferOrder.toNumber,
        transferOrder,
        import: {
          uploadId: uploadResult.uploadId,
          status: jobStatus?.status,
          inserted: jobStatus?.progress.rowsWritten || 0,
          skipped: jobStatus?.progress.duplicatesSkipped || 0,
          errors: jobStatus?.progress.rowsFailed || 0,
        }
      });

    } catch (error) {
      console.error('Transfer creation with import error:', error);
      res.status(500).json({ 
        message: error instanceof Error ? error.message : 'Failed to create transfer with import' 
      });
    }
  });

  // Get transfer orders
  app.get('/api/transfers', authenticate, async (req, res) => {
    try {
      const transfers = await storage.getTransferOrders();
      const scope = getStoreScope(req);
      let results = transfers;
      if (!scope.allStores) {
        results = transfers.filter((t: any) => scope.storeIds.includes(t.dariGudang) || scope.storeIds.includes(t.keGudang));
      }
      const typeFilter = req.query.type as string;
      if (typeFilter && ['transfer_order', 'transfer', 'return'].includes(typeFilter)) {
        results = results.filter((t: any) => t.transferType === typeFilter);
      }
      res.json(results);
    } catch (error) {
      console.error('Get transfers error:', error);
      res.status(500).json({ message: 'Failed to get transfer orders' });
    }
  });

  // Barcode lookup for transfers (must be before :toNumber routes)
  app.get('/api/transfers/lookup-barcode', authenticate, async (req, res) => {
    try {
      const { sn, store } = req.query;
      if (!sn) {
        return res.status(400).json({ message: 'Serial number (sn) is required' });
      }
      const result = await storage.lookupItemByBarcode(sn as string, store as string | undefined);
      if (result) {
        res.json(result);
      } else {
        res.status(404).json({ message: 'Item not found' });
      }
    } catch (error) {
      console.error('Barcode lookup error:', error);
      res.status(500).json({ message: 'Failed to lookup barcode' });
    }
  });

  // Get transfer order items
  // Audit finding H-02: enforce store ownership before returning the items.
  app.get('/api/transfers/:toNumber/items', authenticate, requireStoreOwnership(async (req) => {
    const toNumber = req.params.toNumber;
    if (!toNumber) return null;
    const transferRows = await db.execute(sql`
      SELECT to_number, dari_gudang, ke_gudang FROM transfer_order WHERE to_number = ${toNumber} LIMIT 1
    `);
    if (transferRows.rows.length === 0) return null;
    const t = transferRows.rows[0] as any;
    return { kodeGudangs: [t.dari_gudang, t.ke_gudang], resource: { toNumber } };
  }), async (req, res) => {
    try {
      const toNumber = req.params.toNumber;
      const items = await storage.getToItemListByTransferOrderNumber(toNumber);
      console.log(`[transfer-items] Transfer ${toNumber}: found ${items.length} items`);

      const enrichedItems = await Promise.all(items.map(async (item) => {
        try {
          let kodeItem = item.kodeItem || '';
          let namaItem = item.namaItem || '';

          if ((!kodeItem || !namaItem) && item.sn) {
            const lookupResult = await storage.lookupItemByBarcode(item.sn);
            if (lookupResult) {
              kodeItem = kodeItem || lookupResult.kodeItem || '';
              namaItem = namaItem || lookupResult.namaItem || '';
            }
          }

          if (kodeItem && !namaItem) {
            const refItem = await storage.getReferenceSheetByKodeItem(kodeItem);
            if (refItem) {
              namaItem = refItem.namaItem || '';
            }
          }

          return { ...item, kodeItem, namaItem };
        } catch (enrichErr) {
          console.error(`[transfer-items] Enrichment error for item ${item.toItemListId}:`, enrichErr);
          return item;
        }
      }));

      res.json(enrichedItems);
    } catch (error) {
      console.error('Get transfer items error:', error);
      res.status(500).json({ message: 'Failed to get transfer items' });
    }
  });

  // Process transfer to stock movements
  app.post('/api/transfers/:toNumber/process-to-stock', authenticate, checkRole(['System Administrator', 'Supervisor']), async (req, res) => {
    try {
      const toNumber = req.params.toNumber;
      if (!toNumber) {
        return res.status(400).json({ message: 'Invalid transfer order number' });
      }

      // Chunk-9e: process-to-stock writes Stock OUT to dariGudang and Stock
      // IN to keGudang (storage.processTransferToStock). Either-endpoint
      // semantic — staff at either source or destination can confirm,
      // since both stores' ledgers are mutated together.
      {
        const transfer = await storage.getTransferOrderByToNumber(toNumber);
        if (!transfer) {
          return res.status(404).json({ message: 'Transfer not found' });
        }
        const passes =
          callerCanAccessStore((req as any).auth!, transfer.dariGudang || '', 'write') ||
          callerCanAccessStore((req as any).auth!, transfer.keGudang || '', 'write');
        if (!passes) {
          return res.status(403).json({
            message: "Access denied: this transfer involves stores you don't have access to",
          });
        }
      }

      console.log(`🔄 Processing transfer ${toNumber} to stock movements...`);
      const result = await storage.processTransferToStock(toNumber);
      
      res.json({
        toNumber,
        processed: result.processed,
        errors: result.errors,
        message: `Successfully processed ${result.processed} items to stock movements`
      });
    } catch (error) {
      console.error('Process transfer to stock error:', error);
      res.status(500).json({ 
        message: error instanceof Error ? error.message : 'Failed to process transfer to stock' 
      });
    }
  });

  // Batch process all unprocessed transfers to stock
  app.post('/api/transfers/batch-process-to-stock', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      console.log('🚀 Starting batch processing of all unprocessed transfers...');
      const result = await storage.batchProcessTransfersToStock();
      
      res.json({
        success: true,
        totalProcessed: result.totalProcessed,
        successfulTransfers: result.successfulTransfers,
        failedTransfers: result.failedTransfers,
        totalItems: result.totalItems,
        message: `Batch processing complete: ${result.totalProcessed} transfers processed, ${result.totalItems} items added to stock`
      });
    } catch (error) {
      console.error('Batch process transfers error:', error);
      res.status(500).json({
        success: false,
        message: error instanceof Error ? error.message : 'Failed to batch process transfers'
      });
    }
  });

  // Get items without proper pricing
  app.get('/api/items/missing-prices', authenticate, async (req, res) => {
    try {
      const result = await storage.getItemsWithMissingPrices();
      res.json(result);
    } catch (error) {
      console.error('❌ Failed to get missing price items:', error);
      res.status(500).json({ 
        error: error instanceof Error ? error.message : 'Unknown error' 
      });
    }
  });

  // Get unprocessed transfers
  app.get('/api/transfers/unprocessed', authenticate, checkRole(['System Administrator', 'Supervisor']), async (req, res) => {
    try {
      const unprocessedTransfers = await storage.getUnprocessedTransfers();
      res.json({
        count: unprocessedTransfers.length,
        transfers: unprocessedTransfers
      });
    } catch (error) {
      console.error('Get unprocessed transfers error:', error);
      res.status(500).json({
        message: error instanceof Error ? error.message : 'Failed to get unprocessed transfers'
      });
    }
  });

  // Delete transfer item
  app.delete('/api/transfers/:toNumber/items/:toItemListId', authenticate, checkRole(['Supervisor', 'Stockist', 'System Administrator']), async (req, res) => {
    try {
      const toNumber = req.params.toNumber;
      const toItemListId = parseInt(req.params.toItemListId);

      if (!toNumber || isNaN(toItemListId)) {
        return res.status(400).json({ message: 'Invalid transfer number or item ID' });
      }

      // Chunk-9e revisit: resolve item by id; URL :toNumber is routing-only.
      // The chunk-9d patch trusted URL :toNumber for the parent lookup, which
      // was safe-by-accident only because storage.deleteTransferItem WHEREs on
      // (toItemListId, toNumber). Now we resolve the parent canonically and
      // pass item.toNumber to the storage call (belt-and-suspenders).
      const item = await storage.getToItemListById(toItemListId);
      if (!item) {
        return res.status(404).json({ message: 'Transfer item not found' });
      }
      const transfer = await storage.getTransferOrderByToNumber(item.toNumber || '');
      if (!transfer) {
        return res.status(404).json({ message: 'Parent transfer not found' });
      }
      {
        const passes =
          callerCanAccessStore((req as any).auth!, transfer.dariGudang || '', 'write') ||
          callerCanAccessStore((req as any).auth!, transfer.keGudang || '', 'write');
        if (!passes) {
          return res.status(403).json({
            message: "Access denied: this transfer involves stores you don't have access to",
          });
        }
      }

      await storage.deleteTransferItem(toItemListId, item.toNumber || '');
      res.status(204).send();
    } catch (error) {
      console.error('Delete transfer item error:', error);
      res.status(500).json({ message: 'Failed to delete transfer item' });
    }
  });

  // Update transfer order basic info
  app.put('/api/transfers/:toNumber', authenticate, checkRole(['Supervisor', 'Stockist', 'System Administrator']), async (req, res) => {
    try {
      const toNumber = req.params.toNumber;
      const { dariGudang, keGudang, tanggal, status, transferType, returnReason, notes } = req.body;

      if (!toNumber) {
        return res.status(400).json({ message: 'Invalid transfer number' });
      }

      // Chunk-9d two-part fix:
      //  (a) Resource-scope check: caller must own at least one endpoint of the
      //      *existing* transfer. Mirrors requireStoreOwnership.
      //  (b) LOUD reject of body.dariGudang / body.keGudang for non-admin
      //      callers — the pre-fix probe confirmed mutation worked. Loud
      //      rather than silent strip so the spoof attempt surfaces.
      {
        const existing = await storage.getTransferOrderByToNumber(toNumber);
        if (!existing) {
          return res.status(404).json({ message: 'Transfer not found' });
        }
        const callerScope = (req as any).auth?.scopeType
          || ((req as any).auth?.can_access_all_stores ? 'all' : 'own');
        const isAdminScope = callerScope === 'all';
        const ownsResource =
          callerCanAccessStore((req as any).auth!, existing.dariGudang || '', 'write') ||
          callerCanAccessStore((req as any).auth!, existing.keGudang || '', 'write');
        if (!ownsResource) {
          return res.status(403).json({
            message: "Access denied: this transfer involves stores you don't have access to",
          });
        }
        if (!isAdminScope && (dariGudang !== undefined || keGudang !== undefined)) {
          return res.status(403).json({
            message: "Access denied: dariGudang and keGudang cannot be changed via this endpoint",
          });
        }
      }

      // Validate status if provided
      const validStatuses = ['pending', 'shipping', 'complete'];
      if (status && !validStatuses.includes(status)) {
        return res.status(400).json({ message: 'Invalid status. Must be pending, shipping, or complete' });
      }

      const validTransferTypes = ['transfer_order', 'transfer', 'return'];
      if (transferType && !validTransferTypes.includes(transferType)) {
        return res.status(400).json({ message: 'Invalid transfer type' });
      }

      const currentTransfers = await storage.getTransferOrders();
      const currentTransfer = currentTransfers.find(t => t.toNumber === toNumber);
      const wasComplete = currentTransfer?.status === 'complete';
      const willBeComplete = status === 'complete';

      if (willBeComplete && !wasComplete) {
        const sigResult = await db.execute(sql`
          SELECT creator_signature, supervisor_signature, admin_signature 
          FROM transfer_order WHERE to_number = ${toNumber}
        `);
        if (sigResult.rows.length > 0) {
          const sigs = sigResult.rows[0] as any;
          const missing: string[] = [];
          if (!sigs.creator_signature) missing.push('SPG');
          if (!sigs.supervisor_signature) missing.push('Supervisor');
          if (!sigs.admin_signature) missing.push('PT. Rancang Indah Sentosa');
          if (missing.length > 0) {
            return res.status(400).json({ 
              message: `Cannot mark as complete. Missing signatures: ${missing.join(', ')}` 
            });
          }
        }
      }

      const updatedTransfer = await storage.updateTransferOrder(toNumber, {
        dariGudang,
        keGudang,
        tanggal,
        ...(status && { status }),
        ...(transferType && { transferType }),
        ...(returnReason !== undefined ? { returnReason } : {}),
        ...(notes !== undefined ? { notes } : {}),
      });

      // If status changed to complete, update virtual store inventory
      // Note: Items are ADDED to destination store only (not deducted from source)
      // This is intentional as transfers may come from external warehouses not tracked in virtual inventory
      if (!wasComplete && willBeComplete && currentTransfer) {
        console.log(`📦 Transfer ${toNumber} completed. Adding items to destination virtual inventory...`);
        
        const inventoryResults = {
          added: 0,
          skippedNoSN: 0,
          errors: [] as string[]
        };
        
        try {
          const transferItems = await storage.getToItemListByTransferOrderNumber(toNumber);
          const toStore = keGudang || currentTransfer.keGudang;
          
          if (toStore) {
            for (const item of transferItems) {
              if (item.sn && item.sn.trim() !== '') {
                try {
                  // ADD items to destination store's virtual inventory (not replace)
                  await storage.addToVirtualInventory(toStore, {
                    sn: item.sn,
                    kodeItem: item.kodeItem,
                    namaBarang: item.namaItem,
                    qty: item.qty || 1
                  });
                  inventoryResults.added++;
                  console.log(`✅ Added SN ${item.sn} (qty: ${item.qty || 1}) to ${toStore} virtual inventory`);
                } catch (itemError: any) {
                  inventoryResults.errors.push(`SN ${item.sn}: ${itemError.message}`);
                  console.error(`❌ Failed to add SN ${item.sn}:`, itemError.message);
                }
              } else {
                inventoryResults.skippedNoSN++;
                console.warn(`⚠️ Skipping item without SN: ${item.namaItem || item.kodeItem || 'unknown'} (line ${item.lineNo || 'unknown'})`);
              }
            }
          }
          
          console.log(`📊 Transfer ${toNumber} inventory update: ${inventoryResults.added} added, ${inventoryResults.skippedNoSN} skipped (no SN), ${inventoryResults.errors.length} errors`);
        } catch (inventoryError) {
          console.error('Virtual inventory update error:', inventoryError);
        }
      }
      
      res.json(updatedTransfer);
    } catch (error) {
      console.error('Update transfer error:', error);
      res.status(500).json({ message: 'Failed to update transfer order' });
    }
  });

  // Update transfer item
  app.put('/api/transfers/:toNumber/items/:toItemListId', authenticate, checkRole(['Supervisor', 'Stockist', 'System Administrator']), async (req, res) => {
    try {
      const toItemListId = parseInt(req.params.toItemListId);
      const { kodeItem, namaItem, sn, qty } = req.body;

      if (isNaN(toItemListId)) {
        return res.status(400).json({ message: 'Invalid item ID' });
      }

      // Chunk-9e (revised): resolve item by id first; the URL :toNumber is
      // routing-only and not safe to use as the scope-check anchor. The
      // canonical parent comes from the item itself.
      const item = await storage.getToItemListById(toItemListId);
      if (!item) {
        return res.status(404).json({ message: 'Transfer item not found' });
      }
      const transfer = await storage.getTransferOrderByToNumber(item.toNumber || '');
      if (!transfer) {
        return res.status(404).json({ message: 'Parent transfer not found' });
      }
      {
        const passes =
          callerCanAccessStore((req as any).auth!, transfer.dariGudang || '', 'write') ||
          callerCanAccessStore((req as any).auth!, transfer.keGudang || '', 'write');
        if (!passes) {
          return res.status(403).json({
            message: "Access denied: this transfer involves stores you don't have access to",
          });
        }
      }

      const updatedItem = await storage.updateTransferItem(toItemListId, {
        kodeItem,
        namaItem,
        sn,
        qty
      });
      
      res.json(updatedItem);
    } catch (error) {
      console.error('Update transfer item error:', error);
      res.status(500).json({ message: 'Failed to update transfer item' });
    }
  });

  // Add new transfer item
  app.post('/api/transfers/:toNumber/items', authenticate, checkRole(['Supervisor', 'Stockist', 'System Administrator']), async (req, res) => {
    try {
      const toNumber = req.params.toNumber;
      const { kodeItem, namaItem, sn, qty } = req.body;

      if (!toNumber) {
        return res.status(400).json({ message: 'Invalid transfer number' });
      }

      // Chunk-9e: parent FK lookup. Caller must be able to write to either
      // dariGudang or keGudang of the parent transfer.
      {
        const transfer = await storage.getTransferOrderByToNumber(toNumber);
        if (!transfer) {
          return res.status(404).json({ message: 'Transfer not found' });
        }
        const passes =
          callerCanAccessStore((req as any).auth!, transfer.dariGudang || '', 'write') ||
          callerCanAccessStore((req as any).auth!, transfer.keGudang || '', 'write');
        if (!passes) {
          return res.status(403).json({
            message: "Access denied: this transfer involves stores you don't have access to",
          });
        }
      }

      const newItem = await storage.createToItemList({
        toNumber,
        kodeItem,
        namaItem,
        sn,
        qty: parseInt(qty) || 1
      });
      
      res.json(newItem);
    } catch (error) {
      console.error('Create transfer item error:', error);
      res.status(500).json({ message: 'Failed to create transfer item' });
    }
  });

  // Delete entire transfer order
  app.delete('/api/transfers/:toNumber', authenticate, checkRole(['Supervisor', 'Stockist', 'System Administrator']), async (req, res) => {
    try {
      const toNumber = req.params.toNumber;

      if (!toNumber) {
        return res.status(400).json({ message: 'Invalid transfer number' });
      }

      // Chunk-9e: caller must be able to write to either dariGudang or
      // keGudang of the transfer being deleted.
      {
        const transfer = await storage.getTransferOrderByToNumber(toNumber);
        if (!transfer) {
          return res.status(404).json({ message: 'Transfer not found' });
        }
        const passes =
          callerCanAccessStore((req as any).auth!, transfer.dariGudang || '', 'write') ||
          callerCanAccessStore((req as any).auth!, transfer.keGudang || '', 'write');
        if (!passes) {
          return res.status(403).json({
            message: "Access denied: this transfer involves stores you don't have access to",
          });
        }
      }

      // First delete all items
      await storage.deleteAllTransferItems(toNumber);
      // Then delete the transfer order
      await storage.deleteTransferOrder(toNumber);
      
      res.status(204).send();
    } catch (error) {
      console.error('Delete transfer error:', error);
      res.status(500).json({ message: 'Failed to delete transfer order' });
    }
  });

  // Get transfer signature status
  app.get('/api/transfers/:toNumber/signatures', authenticate, async (req, res) => {
    try {
      const { toNumber } = req.params;
      const result = await db.execute(sql`
        SELECT creator_nik, creator_signature, supervisor_nik, supervisor_signature, 
               admin_signature, confirmed_at, confirmed_by
        FROM transfer_order WHERE to_number = ${toNumber}
      `);
      if (result.rows.length === 0) {
        return res.status(404).json({ message: 'Transfer not found' });
      }
      const t = result.rows[0] as any;
      let spgName: string | null = null;
      let creatorRole: string | null = null;
      let supervisorName: string | null = null;
      let confirmerName: string | null = null;

      const transferFull = await db.execute(sql`
        SELECT transfer_type, dari_gudang, ke_gudang, spg_nik FROM transfer_order WHERE to_number = ${toNumber}
      `);
      if (transferFull.rows.length > 0) {
        const tf = transferFull.rows[0] as any;
        if (tf.spg_nik) {
          const spgStaff = await storage.getStaffByNik(tf.spg_nik);
          spgName = spgStaff?.namaLengkap || tf.spg_nik;
        }
      }

      if (t.creator_nik) {
        const creator = await storage.getStaffByNik(t.creator_nik);
        creatorRole = creator?.jabatan || null;
        if (!spgName && creator?.jabatan === 'SPG') {
          spgName = creator.namaLengkap || t.creator_nik;
        }
      }
      if (t.supervisor_nik) {
        const supervisor = await storage.getStaffByNik(t.supervisor_nik);
        supervisorName = supervisor?.namaLengkap || t.supervisor_nik;
      }
      if (t.confirmed_by) {
        const confirmer = await storage.getStaffByNik(t.confirmed_by);
        confirmerName = confirmer?.namaLengkap || t.confirmed_by;
      }
      let currentStep = 'spg';
      if (t.creator_signature) currentStep = 'supervisor';
      if (t.supervisor_signature) currentStep = 'company';
      if (t.admin_signature) currentStep = 'complete';

      res.json({
        creatorNik: t.creator_nik,
        creatorName: spgName,
        creatorRole,
        creatorSignature: t.creator_signature ? true : false,
        supervisorNik: t.supervisor_nik,
        supervisorName,
        supervisorSignature: t.supervisor_signature ? true : false,
        adminSignature: t.admin_signature ? true : false,
        confirmedAt: t.confirmed_at,
        confirmedBy: t.confirmed_by,
        confirmerName,
        currentStep,
      });
    } catch (error) {
      console.error('Get transfer signatures error:', error);
      res.status(500).json({ message: 'Failed to get signature status' });
    }
  });

  // SPG sign transfer (Step 1 of 3)
  app.post('/api/transfers/:toNumber/spg-sign', authenticate, async (req: any, res) => {
    try {
      const { toNumber } = req.params;
      const { signature } = req.body;
      const userNik = req.auth?.sub;
      const userRole = req.auth?.role;

      // Audit finding C-06: validate that the signature is a real image data URL.
      const sigCheck = validateImageDataUrl(signature, 1 * 1024 * 1024);
      if (!sigCheck.ok) {
        return res.status(400).json({ message: `Signature is required as a data:image/(png|jpeg|webp);base64 URL. ${sigCheck.reason || ''}`.trim() });
      }

      const result = await db.execute(sql`
        SELECT * FROM transfer_order WHERE to_number = ${toNumber}
      `);
      if (result.rows.length === 0) {
        return res.status(404).json({ message: 'Transfer not found' });
      }
      const transfer = result.rows[0] as any;

      if (transfer.creator_signature) {
        return res.status(400).json({ message: 'SPG has already signed this transfer' });
      }

      if (userRole !== 'SPG' && userRole !== 'System Administrator') {
        return res.status(403).json({ message: 'Only SPG or System Administrator can sign as SPG' });
      }

      if (userRole === 'SPG') {
        // Audit finding C-04: removed the `!transfer.spg_nik` escape hatch that
        // previously let any SPG claim an unsigned transfer. Signing now strictly
        // requires either pre-assigned spg_nik match or staff_stores membership
        // for the transfer's relevant store.
        const relevantStore = transfer.transfer_type === 'transfer_order' ? transfer.ke_gudang : transfer.dari_gudang;
        let allowed = false;
        if (transfer.spg_nik && transfer.spg_nik === userNik) {
          allowed = true;
        }
        if (!allowed && relevantStore) {
          const storeCheck = await db.execute(sql`
            SELECT 1 FROM staff_stores WHERE nik = ${userNik} AND kode_gudang = ${relevantStore} LIMIT 1
          `);
          if (storeCheck.rows.length > 0) {
            allowed = true;
          }
        }
        if (!allowed) {
          return res.status(403).json({ message: 'You are not assigned to the relevant store for this transfer' });
        }
      }

      // Atomic check-and-set: a concurrent SPG cannot win the race because
      // the WHERE clause requires creator_signature IS NULL. If another
      // request signed first, rowCount === 0 and we 409 instead of silently
      // overwriting their signature. (CH-3)
      const updated = await db.execute(sql`
        UPDATE transfer_order
        SET creator_signature = ${signature},
            spg_nik = COALESCE(spg_nik, ${userNik})
        WHERE to_number = ${toNumber}
          AND creator_signature IS NULL
      `);
      if ((updated.rowCount ?? 0) === 0) {
        return res.status(409).json({ message: 'Transfer was signed by another SPG concurrently' });
      }

      res.json({ message: 'SPG signature applied successfully' });
    } catch (error) {
      console.error('SPG sign error:', error);
      res.status(500).json({ message: 'Failed to apply SPG signature' });
    }
  });

  // Supervisor confirm/sign transfer (Step 2 of 3)
  app.post('/api/transfers/:toNumber/confirm', authenticate, checkRole(['Supervisor', 'Store Supervisor', 'System Administrator']), async (req, res) => {
    try {
      const { toNumber } = req.params;
      const { signature } = req.body;
      const userNik = (req as any).auth?.sub;
      const userRole = (req as any).auth?.role;

      // Audit finding C-06: validate signature image format.
      const sigCheck = validateImageDataUrl(signature, 1 * 1024 * 1024);
      if (!sigCheck.ok) {
        return res.status(400).json({ message: `Signature is required as a data:image/(png|jpeg|webp);base64 URL. ${sigCheck.reason || ''}`.trim() });
      }

      const result = await db.execute(sql`
        SELECT * FROM transfer_order WHERE to_number = ${toNumber}
      `);
      if (result.rows.length === 0) {
        return res.status(404).json({ message: 'Transfer not found' });
      }
      const transfer = result.rows[0] as any;

      if (!transfer.creator_signature) {
        return res.status(400).json({ message: 'SPG must sign first before supervisor can confirm' });
      }

      if (transfer.supervisor_signature) {
        return res.status(400).json({ message: 'Transfer already confirmed by supervisor' });
      }

      if (userRole !== 'System Administrator') {
        if (!transfer.supervisor_nik) {
          return res.status(403).json({ message: 'No supervisor assigned to this transfer. Only System Administrator can confirm.' });
        }
        if (transfer.supervisor_nik !== userNik) {
          return res.status(403).json({ message: 'Only the assigned supervisor can confirm this transfer' });
        }
      }

      // Atomic check-and-set: same race-prevention pattern as spg-sign.
      // (CH-3) Two supervisors cannot both confirm — second sees 409.
      const updated = await db.execute(sql`
        UPDATE transfer_order
        SET supervisor_signature = ${signature},
            confirmed_at = NOW(),
            confirmed_by = ${userNik}
        WHERE to_number = ${toNumber}
          AND supervisor_signature IS NULL
      `);
      if ((updated.rowCount ?? 0) === 0) {
        return res.status(409).json({ message: 'Transfer was confirmed by another supervisor concurrently' });
      }

      res.json({ message: 'Transfer confirmed successfully' });
    } catch (error) {
      console.error('Confirm transfer error:', error);
      res.status(500).json({ message: 'Failed to confirm transfer' });
    }
  });

  // Bulk stock upload endpoint
  app.post('/api/admin/bulk-stock-upload', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { stockData } = req.body;
      
      if (!stockData || !Array.isArray(stockData)) {
        return res.status(400).json({ message: 'Invalid stock data format' });
      }

      const results = {
        processed: 0,
        created: 0,
        errors: [] as any[]
      };

      // Ensure SYSTEM store exists for initial stock entries
      const systemStoreCode = 'SYSTEM';
      let systemStore;
      try {
        const stores = await storage.getStores();
        systemStore = stores.find(s => s.kodeGudang === systemStoreCode);
        
        if (!systemStore) {
          systemStore = await storage.createStore({
            kodeGudang: systemStoreCode,
            namaGudang: 'System Initial Stock',
            jenisGudang: 'SYSTEM',
            storePassword: null
          });
        }
      } catch (error) {
        console.error('Error ensuring system store:', error);
        return res.status(500).json({ message: 'Failed to setup system store' });
      }

      // Process each stock record
      for (const stockRecord of stockData) {
        try {
          results.processed++;
          
          const { kodeGudang, kodeItem, namaItem, sn, qty } = stockRecord;
          
          if (!kodeGudang || !kodeItem || !qty || qty <= 0) {
            results.errors.push({
              row: results.processed,
              error: 'Missing required fields (kodeGudang, kodeItem, qty > 0)'
            });
            continue;
          }

          // Generate transfer order number
          const timestamp = Date.now();
          const toNumber = `BULK-${timestamp}-${results.processed}`;

          // Create transfer order from SYSTEM to target store
          await storage.createTransferOrder({
            toNumber,
            dariGudang: systemStoreCode,
            keGudang: kodeGudang,
            tanggal: new Date().toISOString().split('T')[0]
          });

          // Create transfer item
          await storage.createToItemList({
            toNumber,
            kodeItem,
            namaItem: namaItem || kodeItem,
            sn: sn || null,
            qty: parseInt(qty)
          });

          results.created++;
        } catch (error) {
          console.error(`Error processing stock record ${results.processed}:`, error);
          results.errors.push({
            row: results.processed,
            error: error instanceof Error ? error.message : 'Unknown error'
          });
        }
      }

      res.json({
        message: `Bulk stock upload completed. Created ${results.created} transfer orders.`,
        results
      });
    } catch (error) {
      console.error('Bulk stock upload error:', error);
      res.status(500).json({ message: 'Failed to process bulk stock upload' });
    }
  });

  // Master data endpoints
  app.get('/api/stores', authenticate, async (req, res) => {
    try {
      // Clear cache first to ensure fresh data
      cache.del(CACHE_KEYS.STORES);
      
      const stores = await withCache(
        CACHE_KEYS.STORES,
        CACHE_TTL.STORES,
        () => storage.getStores()
      );
      res.json(stores);
    } catch (error) {
      console.error('Get stores error:', error);
      res.status(500).json({ message: 'Failed to get stores' });
    }
  });

  app.post('/api/stores', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const validatedData = insertStoreSchema.parse(req.body);
      const store = await storage.createStore(validatedData);
      
      // Clear cache after creating store
      cache.del(CACHE_KEYS.STORES);
      
      res.json(store);
    } catch (error) {
      console.error('Store creation error:', error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ message: 'Validation error', errors: error.errors });
      } else {
        res.status(500).json({ message: 'Failed to create store' });
      }
    }
  });

  app.put('/api/stores/:kodeGudang', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { kodeGudang } = req.params;
      const validatedData = insertStoreSchema.partial().parse(req.body);
      const store = await storage.updateStore(kodeGudang, validatedData);
      
      // Clear cache after updating store
      cache.del(CACHE_KEYS.STORES);
      
      res.json(store);
    } catch (error) {
      console.error('Store update error:', error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ message: 'Validation error', errors: error.errors });
      } else {
        res.status(500).json({ message: 'Failed to update store' });
      }
    }
  });

  app.delete('/api/stores/:kodeGudang', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { kodeGudang } = req.params;
      await storage.deleteStore(kodeGudang);
      
      // Clear cache after deleting store
      cache.del(CACHE_KEYS.STORES);
      
      res.json({ success: true });
    } catch (error) {
      console.error('Store deletion error:', error);
      res.status(500).json({ message: 'Failed to delete store' });
    }
  });

  app.get('/api/reference-sheets', authenticate, async (req, res) => {
    try {
      const { search } = req.query;
      const referenceSheets = await storage.getReferenceSheets();
      
      // If search parameter provided, filter results
      if (search && typeof search === 'string') {
        const searchTerm = search.toLowerCase();
        const filteredSheets = referenceSheets.filter(item => 
          item.kodeItem?.toLowerCase().includes(searchTerm) ||
          item.namaItem?.toLowerCase().includes(searchTerm) ||
          item.kelompok?.toLowerCase().includes(searchTerm) ||
          item.family?.toLowerCase().includes(searchTerm)
        );
        res.json(filteredSheets);
      } else {
        res.json(referenceSheets);
      }
    } catch (error) {
      res.status(500).json({ message: 'Failed to get reference sheets' });
    }
  });

  app.post('/api/reference-sheets', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const validatedData = insertReferenceSheetSchema.parse(req.body);
      const referenceSheet = await storage.createReferenceSheet(validatedData);
      res.json(referenceSheet);
    } catch (error) {
      console.error('Reference sheet creation error:', error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ message: 'Validation error', errors: error.errors });
      } else {
        res.status(500).json({ message: 'Failed to create reference sheet' });
      }
    }
  });

  app.put('/api/reference-sheets/:refId', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { refId } = req.params;
      const validatedData = insertReferenceSheetSchema.partial().parse(req.body);
      const referenceSheet = await storage.updateReferenceSheet(refId, validatedData);
      res.json(referenceSheet);
    } catch (error) {
      console.error('Reference sheet update error:', error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ message: 'Validation error', errors: error.errors });
      } else {
        res.status(500).json({ message: 'Failed to update reference sheet' });
      }
    }
  });

  app.delete('/api/reference-sheets/:refId', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { refId } = req.params;
      await storage.deleteReferenceSheet(refId);
      res.json({ success: true });
    } catch (error) {
      console.error('Reference sheet deletion error:', error);
      res.status(500).json({ message: 'Failed to delete reference sheet' });
    }
  });

  app.get('/api/discounts', authenticate, async (req, res) => {
    try {
      const discounts = await withCache(
        CACHE_KEYS.DISCOUNTS,
        CACHE_TTL.DISCOUNTS,
        () => storage.getDiscountTypes()
      );
      res.json(discounts);
    } catch (error) {
      res.status(500).json({ message: 'Failed to get discounts' });
    }
  });

  app.post('/api/discounts', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const validatedData = insertDiscountTypeSchema.parse(req.body);
      // Convert number to string for storage
      const storageData = {
        ...validatedData,
        discountAmount: validatedData.discountAmount.toString()
      };
      const discount = await storage.createDiscountType(storageData);
      
      // Clear cache after creating discount
      cache.del(CACHE_KEYS.DISCOUNTS);
      
      res.json(discount);
    } catch (error) {
      console.error('Discount creation error:', error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ message: 'Validation error', errors: error.errors });
      } else {
        res.status(500).json({ message: 'Failed to create discount' });
      }
    }
  });

  app.put('/api/discounts/:discountId', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { discountId } = req.params;
      const validatedData = insertDiscountTypeSchema.partial().parse(req.body);
      // Convert number to string for storage if discountAmount exists
      const { discountAmount, ...restData } = validatedData;
      const storageData = {
        ...restData,
        ...(discountAmount !== undefined && {
          discountAmount: String(discountAmount)
        })
      };
      const discount = await storage.updateDiscountType(parseInt(discountId), storageData);
      
      // Clear cache after updating discount
      cache.del(CACHE_KEYS.DISCOUNTS);
      
      res.json(discount);
    } catch (error) {
      console.error('Discount update error:', error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ message: 'Validation error', errors: error.errors });
      } else {
        res.status(500).json({ message: 'Failed to update discount' });
      }
    }
  });

  app.delete('/api/discounts/:discountId', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { discountId } = req.params;
      await storage.deleteDiscountType(parseInt(discountId));
      
      // Clear cache after deleting discount
      cache.del(CACHE_KEYS.DISCOUNTS);
      
      res.json({ success: true });
    } catch (error) {
      console.error('Discount deletion error:', error);
      res.status(500).json({ message: 'Failed to delete discount' });
    }
  });

  // Store Discount assignment endpoints
  // Store Configuration endpoints
  app.get('/api/store-config', authenticate, async (req, res) => {
    try {
      const allStores = await storage.getStores();
      const allStoreDiscounts = await storage.getStoreDiscounts();
      const allStoreEdcs = await storage.getStoreEdc();
      const allEdcs = await storage.getEdc();

      const edcMap = new Map(allEdcs.map(e => [e.edcId, e]));
      const isAdmin = (req as any).user?.role === 'System Administrator';

      const storeConfigs = allStores.map(store => {
        const discounts = allStoreDiscounts.filter(sd => sd.kodeGudang === store.kodeGudang);
        const edcs = allStoreEdcs.filter(se => se.kodeGudang === store.kodeGudang).map(se => {
          const masterEdc = se.edcId ? edcMap.get(se.edcId) : null;
          return {
            ...se,
            serviceType: masterEdc?.serviceType || null,
            accountName: masterEdc?.accountName || null,
            accountNumber: masterEdc?.accountNumber || null,
            bankName: masterEdc?.bankName || null,
            marginFee: masterEdc?.marginFee || null,
          };
        });
        // Audit finding C-01: never return the (now-hashed) store password
        // over the wire — even to admins. Surface a boolean instead so the
        // UI can show "configured / not configured".
        const { storePassword, ...storeWithoutPassword } = store as any;
        return {
          ...storeWithoutPassword,
          hasStorePassword: typeof storePassword === 'string' && storePassword.length > 0,
          discounts,
          edcs,
        };
      });

      res.json(storeConfigs);
    } catch (error) {
      console.error('Get store config error:', error);
      res.status(500).json({ message: 'Failed to get store configuration' });
    }
  });

  app.get('/api/store-config/:kodeGudang', authenticate, async (req, res) => {
    try {
      const { kodeGudang } = req.params;
      const store = await storage.getStoreByKode(kodeGudang);
      if (!store) {
        return res.status(404).json({ message: 'Store not found' });
      }
      const discounts = await storage.getDiscountsByStore(kodeGudang);
      const storeEdcs = await storage.getStoreEdcByStore(kodeGudang);
      const allEdcs = await storage.getEdc();
      const edcMap = new Map(allEdcs.map(e => [e.edcId, e]));
      const edcs = storeEdcs.map(se => {
        const masterEdc = se.edcId ? edcMap.get(se.edcId) : null;
        return {
          ...se,
          serviceType: masterEdc?.serviceType || null,
          accountName: masterEdc?.accountName || null,
          accountNumber: masterEdc?.accountNumber || null,
          bankName: masterEdc?.bankName || null,
          marginFee: masterEdc?.marginFee || null,
        };
      });
      res.json({ ...store, discounts, edcs });
    } catch (error) {
      console.error('Get store config detail error:', error);
      res.status(500).json({ message: 'Failed to get store configuration' });
    }
  });

  app.post('/api/store-config', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { kodeGudang, namaGudang, jenisGudang, storeType, storeCategory, margin, additionalFee } = req.body;
      if (!kodeGudang) {
        return res.status(400).json({ message: 'Store code (kodeGudang) is required' });
      }
      const existing = await storage.getStoreByKode(kodeGudang);
      if (existing) {
        return res.status(409).json({ message: 'A store with this code already exists' });
      }
      const store = await storage.createStore({
        kodeGudang,
        namaGudang: namaGudang || kodeGudang,
        jenisGudang: jenisGudang || null,
        storeType: storeType || 'independent',
        storeCategory: storeCategory || 'normal',
        margin: margin ? String(margin) : '0',
        additionalFee: additionalFee ? String(additionalFee) : '0',
      });
      res.status(201).json(store);
    } catch (error) {
      console.error('Create store error:', error);
      res.status(500).json({ message: 'Failed to create store' });
    }
  });

  app.delete('/api/store-config/:kodeGudang', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { kodeGudang } = req.params;
      await storage.deleteStore(kodeGudang);
      res.json({ message: 'Store deleted successfully' });
    } catch (error) {
      console.error('Delete store error:', error);
      res.status(500).json({ message: 'Failed to delete store' });
    }
  });

  app.patch('/api/store-config/:kodeGudang', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { kodeGudang } = req.params;
      const { storeType, storeCategory, margin, additionalFee, storeUsername, storePassword } = req.body;
      const updateData: any = {};
      if (storeType !== undefined) updateData.storeType = storeType;
      if (storeCategory !== undefined) updateData.storeCategory = storeCategory;
      if (margin !== undefined) updateData.margin = String(margin);
      if (additionalFee !== undefined) updateData.additionalFee = String(additionalFee);
      if (storeUsername !== undefined) updateData.storeUsername = storeUsername;
      if (storePassword !== undefined) updateData.storePassword = storePassword;
      const updated = await storage.updateStore(kodeGudang, updateData);
      res.json(updated);
    } catch (error) {
      console.error('Update store config error:', error);
      res.status(500).json({ message: 'Failed to update store configuration' });
    }
  });

  // Store EDC assignment endpoints
  app.get('/api/store-edc/:kodeGudang', authenticate, async (req, res) => {
    try {
      const { kodeGudang } = req.params;
      const edcs = await storage.getStoreEdcByStore(kodeGudang);
      res.json(edcs);
    } catch (error) {
      console.error('Get store EDC error:', error);
      res.status(500).json({ message: 'Failed to get store EDC' });
    }
  });

  app.post('/api/store-edc', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { kodeGudang, edcId, namaGudang, merchantName, edcType, adminFee, edcKey } = req.body;
      if (!kodeGudang || !edcId) {
        return res.status(400).json({ message: 'Store code and EDC ID are required' });
      }
      const result = await storage.createStoreEdc({ kodeGudang, edcId, namaGudang, merchantName, edcType, adminFee: adminFee ? String(adminFee) : null, edcKey: edcKey || null });
      res.json(result);
    } catch (error: any) {
      console.error('Assign EDC to store error:', error);
      if (error.code === '23505') {
        return res.status(409).json({ message: 'This EDC is already assigned to this store' });
      }
      res.status(500).json({ message: 'Failed to assign EDC to store' });
    }
  });

  app.delete('/api/store-edc/:id', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { id } = req.params;
      await storage.deleteStoreEdc(parseInt(id));
      res.json({ success: true });
    } catch (error) {
      console.error('Delete store EDC error:', error);
      res.status(500).json({ message: 'Failed to remove EDC from store' });
    }
  });

  app.get('/api/store-discounts', authenticate, async (req, res) => {
    try {
      const storeDiscountsList = await storage.getStoreDiscounts();
      res.json(storeDiscountsList);
    } catch (error) {
      console.error('Get store discounts error:', error);
      res.status(500).json({ message: 'Failed to get store discounts' });
    }
  });

  app.get('/api/store-discounts/:kodeGudang', authenticate, async (req, res) => {
    try {
      const { kodeGudang } = req.params;
      const discounts = await storage.getDiscountsByStore(kodeGudang);
      res.json(discounts);
    } catch (error) {
      console.error('Get discounts by store error:', error);
      res.status(500).json({ message: 'Failed to get store discounts' });
    }
  });

  app.post('/api/store-discounts', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { kodeGudang, discountId } = req.body;
      if (!kodeGudang || !discountId) {
        return res.status(400).json({ message: 'Store code and discount ID are required' });
      }
      const result = await storage.assignDiscountToStore(kodeGudang, parseInt(discountId));
      res.json(result);
    } catch (error: any) {
      console.error('Assign discount to store error:', error);
      if (error.code === '23505') {
        return res.status(409).json({ message: 'This discount is already assigned to this store' });
      }
      res.status(500).json({ message: 'Failed to assign discount to store' });
    }
  });

  app.delete('/api/store-discounts/:id', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { id } = req.params;
      await storage.removeDiscountFromStore(parseInt(id));
      res.json({ success: true });
    } catch (error) {
      console.error('Remove store discount error:', error);
      res.status(500).json({ message: 'Failed to remove discount from store' });
    }
  });

  // Pricelist endpoints
  app.get('/api/pricelist', authenticate, async (req, res) => {
    try {
      const { page = 1, limit = 50, search = '' } = req.query;
      const pageNum = Math.max(1, parseInt(page as string) || 1);
      const limitNum = Math.max(1, Math.min(100, parseInt(limit as string) || 50));
      const searchTerm = search as string;

      // Cached for CACHE_TTL.PRICELIST (30 min). Mutating endpoints
      // (POST/PUT/DELETE on /api/pricelist) call invalidateCache, so reads
      // do NOT need to clear the cache — doing so on every GET defeats the
      // TTL and forces a full table scan per request.
      const allPricelist = await withCache(
        CACHE_KEYS.PRICELIST,
        CACHE_TTL.PRICELIST,
        () => storage.getPricelist()
      );

      // Apply search filter
      let filteredPricelist = allPricelist;
      if (searchTerm) {
        const searchLower = searchTerm.toLowerCase();
        filteredPricelist = allPricelist.filter((item: any) => 
          item.kodeItem?.toLowerCase().includes(searchLower) ||
          item.sn?.toLowerCase().includes(searchLower) ||
          item.family?.toLowerCase().includes(searchLower) ||
          item.kelompok?.toLowerCase().includes(searchLower) ||
          item.deskripsiMaterial?.toLowerCase().includes(searchLower) ||
          item.namaMotif?.toLowerCase().includes(searchLower) ||
          item.kodeMotif?.toLowerCase().includes(searchLower)
        );
      }

      // Apply pagination
      const offset = (pageNum - 1) * limitNum;
      const paginatedData = filteredPricelist.slice(offset, offset + limitNum);

      res.json({
        data: paginatedData,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total: filteredPricelist.length,
          totalPages: Math.ceil(filteredPricelist.length / limitNum)
        }
      });
    } catch (error) {
      console.error('Get pricelist error:', error);
      res.status(500).json({ message: 'Failed to get pricelist' });
    }
  });

  app.post('/api/pricelist', authenticate, authorize('pricelist:update'), async (req, res) => {
    try {
      const validatedData = insertPricelistSchema.parse(req.body);
      const pricelistItem = await storage.createPricelist(validatedData);
      
      // Clear cache after creating pricelist item
      cache.del(CACHE_KEYS.PRICELIST);
      
      res.json(pricelistItem);
    } catch (error) {
      console.error('Pricelist creation error:', error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ message: 'Validation error', errors: error.errors });
      } else {
        res.status(500).json({ message: 'Failed to create pricelist item' });
      }
    }
  });

  app.put('/api/pricelist/:pricelistId', authenticate, authorize('pricelist:update'), async (req, res) => {
    try {
      const { pricelistId } = req.params;
      const validatedData = insertPricelistSchema.partial().parse(req.body);
      const pricelistItem = await storage.updatePricelist(parseInt(pricelistId), validatedData);
      
      // Clear cache after updating pricelist item
      cache.del(CACHE_KEYS.PRICELIST);
      
      res.json(pricelistItem);
    } catch (error) {
      console.error('Pricelist update error:', error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ message: 'Validation error', errors: error.errors });
      } else {
        res.status(500).json({ message: 'Failed to update pricelist item' });
      }
    }
  });

  app.delete('/api/pricelist/:pricelistId', authenticate, authorize('pricelist:update'), async (req, res) => {
    try {
      const { pricelistId } = req.params;
      await storage.deletePricelist(parseInt(pricelistId));
      
      // Clear cache after deleting pricelist item
      cache.del(CACHE_KEYS.PRICELIST);
      
      res.json({ success: true });
    } catch (error) {
      console.error('Pricelist deletion error:', error);
      res.status(500).json({ message: 'Failed to delete pricelist item' });
    }
  });

  // Pricelist import endpoints (following Transfer import pattern)
  app.post('/api/pricelist-imports/initiate', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { fileName, contentType, expectedSchema } = req.body;
      
      if (!fileName || !contentType) {
        return res.status(400).json({ message: 'fileName and contentType are required' });
      }

      if (expectedSchema !== 'pricelist') {
        return res.status(400).json({ message: 'Only pricelist schema is supported' });
      }

      const result = await transferImportStorage.generatePresignedUploadUrl(fileName, contentType);
      
      res.json({
        uploadId: result.uploadId,
        presignedUrl: result.presignedUrl,
        fileKey: result.fileKey,
        expiresInSeconds: result.expiresInSeconds,
        idempotencyKey: `idem_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
      });

    } catch (error) {
      console.error('❌ Pricelist import initiate error:', error);
      res.status(500).json({ 
        message: 'Failed to initiate pricelist import',
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });

  app.post('/api/pricelist-imports/complete', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { uploadId, fileKey, fileSize, fileSha256, idempotencyKey } = req.body;
      
      if (!uploadId || !fileKey || !fileSize || !fileSha256 || !idempotencyKey) {
        return res.status(400).json({ 
          message: 'uploadId, fileKey, fileSize, fileSha256, and idempotencyKey are required' 
        });
      }

      console.log('📦 Pricelist import complete request:', { uploadId, fileKey, fileSize });

      // Extract filename from fileKey
      const fileName = fileKey.split('/').pop() || 'unknown.csv';

      try {
        // The local storage adapter checks that the file exists when opening it.
        const objectFile = await transferImportStorage.getImportFile(fileKey);
        // Start processing in the background
        pricelistImportProcessor.startImport(uploadId, fileName, objectFile).catch(error => {
          console.error('❌ Background import error:', error);
        });
      } catch (fileError) {
        if (fileError instanceof ObjectNotFoundError) return res.status(404).json({ message: 'Upload not found' });
        console.error('❌ Error accessing object file:', fileError);
        return res.status(500).json({
          message: 'Failed to access uploaded file',
          error: fileError instanceof Error ? fileError.message : 'Unknown error'
        });
      }

      res.json({
        jobId: uploadId,
        status: 'processing'
      });

    } catch (error) {
      console.error('❌ Pricelist import complete error:', error);
      res.status(500).json({
        message: 'Failed to complete pricelist import',
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  });

  app.get('/api/pricelist-imports/:uploadId/status', authenticate, async (req, res) => {
    try {
      const { uploadId } = req.params;
      const job = pricelistImportProcessor.getJob(uploadId);
      
      if (!job) {
        return res.status(404).json({ message: 'Pricelist import job not found' });
      }

      res.json({
        status: job.status,
        progress: job.progress,
        errors: job.errors,
        startedAt: job.startedAt,
        updatedAt: job.updatedAt
      });
    } catch (error) {
      console.error('❌ Get pricelist import status error:', error);
      res.status(500).json({ message: 'Failed to get import status' });
    }
  });

  // Get all pricelist import jobs
  app.get('/api/pricelist-imports/jobs', authenticate, async (req, res) => {
    try {
      // Return empty array for now - this endpoint is used by the UI for job listings
      res.json([]);
    } catch (error) {
      console.error('❌ Get pricelist import jobs error:', error);
      res.status(500).json({ message: 'Failed to get import jobs' });
    }
  });

  app.get('/api/pricelist-imports/:uploadId/events', authenticate, (req, res) => {
    const { uploadId } = req.params;
    const job = pricelistImportProcessor.getJob(uploadId);
    
    if (!job) {
      return res.status(404).json({ message: 'Pricelist import job not found' });
    }

    // Set up SSE
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Cache-Control'
    });

    // Send initial status
    res.write(`data: ${JSON.stringify({
      phase: job.progress.phase,
      rowsParsed: job.progress.rowsParsed,
      rowsValid: job.progress.rowsValid,
      rowsWritten: job.progress.rowsWritten,
      rowsFailed: job.progress.rowsFailed,
      throughputRps: job.progress.throughputRps,
      eta: job.progress.eta,
      status: job.status
    })}\n\n`);

    // Subscribe to progress updates
    const progressListener = (jobUploadId: string, updatedJob: any) => {
      if (jobUploadId === uploadId) {
        res.write(`data: ${JSON.stringify({
          phase: updatedJob.progress.phase,
          rowsParsed: updatedJob.progress.rowsParsed,
          rowsValid: updatedJob.progress.rowsValid,
          rowsWritten: updatedJob.progress.rowsWritten,
          rowsFailed: updatedJob.progress.rowsFailed,
          throughputRps: updatedJob.progress.throughputRps,
          eta: updatedJob.progress.eta,
          status: updatedJob.status
        })}\n\n`);
      }
    };

    pricelistImportProcessor.on('progress', progressListener);

    // Clean up on client disconnect
    req.on('close', () => {
      pricelistImportProcessor.removeListener('progress', progressListener);
    });
  });



  app.get('/api/edc', authenticate, async (req, res) => {
    try {
      const edcList = await storage.getEdc();
      const transformedList = edcList.map(edc => ({
        edcId: edc.edcId,
        namaEdc: edc.merchantName || '',
        jenisEdc: edc.edcType || '',
        biayaAdmin: edc.adminFee ? Number(edc.adminFee) : 0,
        edcKey: edc.edcKey || '',
        serviceType: edc.serviceType || '',
        accountName: edc.accountName || '',
        accountNumber: edc.accountNumber || '',
        bankName: edc.bankName || '',
        marginFee: edc.marginFee ? Number(edc.marginFee) : 0
      }));
      res.json(transformedList);
    } catch (error) {
      res.status(500).json({ message: 'Failed to get EDC list' });
    }
  });

  app.post('/api/edc', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const validatedData = z.object({
        namaEdc: z.string(),
        jenisEdc: z.string().optional(),
        biayaAdmin: z.any().optional(),
        edcKey: z.string().optional(),
        serviceType: z.string().optional(),
        accountName: z.string().optional(),
        accountNumber: z.string().optional(),
        bankName: z.string().optional(),
        marginFee: z.any().optional()
      }).parse(req.body);
      
      const edcData = {
        merchantName: validatedData.namaEdc,
        edcType: validatedData.jenisEdc || null,
        adminFee: validatedData.biayaAdmin !== undefined ? String(validatedData.biayaAdmin) : null,
        edcKey: validatedData.edcKey || null,
        serviceType: validatedData.serviceType || null,
        accountName: validatedData.accountName || null,
        accountNumber: validatedData.accountNumber || null,
        bankName: validatedData.bankName || null,
        marginFee: validatedData.marginFee !== undefined ? String(validatedData.marginFee) : null
      };
      
      const edc = await storage.createEdc(edcData);
      
      res.json({
        edcId: edc.edcId,
        namaEdc: edc.merchantName,
        jenisEdc: edc.edcType,
        biayaAdmin: edc.adminFee ? Number(edc.adminFee) : 0,
        edcKey: edc.edcKey || '',
        serviceType: edc.serviceType || '',
        accountName: edc.accountName || '',
        accountNumber: edc.accountNumber || '',
        bankName: edc.bankName || '',
        marginFee: edc.marginFee ? Number(edc.marginFee) : 0
      });
    } catch (error) {
      console.error('EDC creation error:', error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ message: 'Validation error', errors: error.errors });
      } else {
        res.status(500).json({ message: 'Failed to create EDC' });
      }
    }
  });

  app.patch('/api/edc/:edcId', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { edcId } = req.params;
      const validatedData = z.object({
        namaEdc: z.string().optional(),
        jenisEdc: z.string().optional(),
        merchantName: z.string().optional(),
        edcType: z.string().optional(),
        biayaAdmin: z.any().optional(),
        edcKey: z.string().optional(),
        serviceType: z.string().optional(),
        accountName: z.string().optional(),
        accountNumber: z.string().optional(),
        bankName: z.string().optional(),
        marginFee: z.any().optional(),
      }).parse(req.body);
      
      const edcData: any = {};
      if (validatedData.namaEdc || validatedData.merchantName) {
        edcData.merchantName = validatedData.namaEdc || validatedData.merchantName;
      }
      if (validatedData.jenisEdc || validatedData.edcType) {
        edcData.edcType = validatedData.jenisEdc || validatedData.edcType;
      }
      if (validatedData.biayaAdmin !== undefined) {
        edcData.adminFee = String(validatedData.biayaAdmin);
      }
      if (validatedData.edcKey !== undefined) {
        edcData.edcKey = validatedData.edcKey;
      }
      if (validatedData.serviceType !== undefined) {
        edcData.serviceType = validatedData.serviceType;
      }
      if (validatedData.accountName !== undefined) {
        edcData.accountName = validatedData.accountName;
      }
      if (validatedData.accountNumber !== undefined) {
        edcData.accountNumber = validatedData.accountNumber;
      }
      if (validatedData.bankName !== undefined) {
        edcData.bankName = validatedData.bankName;
      }
      if (validatedData.marginFee !== undefined) {
        edcData.marginFee = String(validatedData.marginFee);
      }
      
      const edc = await storage.updateEdc(parseInt(edcId), edcData);
      res.json({
        edcId: edc.edcId,
        namaEdc: edc.merchantName,
        jenisEdc: edc.edcType,
        biayaAdmin: edc.adminFee ? Number(edc.adminFee) : 0,
        edcKey: edc.edcKey || '',
        serviceType: edc.serviceType || '',
        accountName: edc.accountName || '',
        accountNumber: edc.accountNumber || '',
        bankName: edc.bankName || '',
        marginFee: edc.marginFee ? Number(edc.marginFee) : 0
      });
    } catch (error) {
      console.error('EDC update error:', error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ message: 'Validation error', errors: error.errors });
      } else {
        res.status(500).json({ message: 'Failed to update EDC' });
      }
    }
  });

  app.delete('/api/edc/:edcId', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { edcId } = req.params;
      await storage.deleteEdc(parseInt(edcId));
      res.json({ success: true });
    } catch (error) {
      console.error('EDC deletion error:', error);
      res.status(500).json({ message: 'Failed to delete EDC' });
    }
  });

  app.get('/api/staff', authenticate, async (req, res) => {
    try {
      const staff = await storage.getStaff();
      res.json(staff);
    } catch (error) {
      res.status(500).json({ message: 'Failed to get staff list' });
    }
  });

  app.post('/api/staff', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const validatedData = insertStaffSchema.parse(req.body);
      const staff = await storage.createStaff(validatedData);
      res.json(staff);
    } catch (error) {
      console.error('Staff creation error:', error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ message: 'Validation error', errors: error.errors });
      } else {
        res.status(500).json({ message: 'Failed to create staff' });
      }
    }
  });

  app.put('/api/staff/:nik', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { nik } = req.params;
      const validatedData = insertStaffSchema.partial().parse(req.body);
      const staff = await storage.updateStaff(nik, validatedData);
      res.json(staff);
    } catch (error) {
      console.error('Staff update error:', error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ message: 'Validation error', errors: error.errors });
      } else {
        res.status(500).json({ message: 'Failed to update staff' });
      }
    }
  });

  app.delete('/api/staff/:nik', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { nik } = req.params;
      await storage.deleteStaff(nik);
      res.json({ success: true });
    } catch (error) {
      console.error('Staff deletion error:', error);
      res.status(500).json({ message: 'Failed to delete staff' });
    }
  });

  app.get('/api/staff/:nik/signature', authenticate, async (req: any, res) => {
    try {
      const { nik } = req.params;
      const userNik = req.auth?.sub;
      const role = req.auth?.role || req.auth?.jabatan;
      if (userNik !== nik && role !== 'System Administrator' && role !== 'HRD') {
        return res.status(403).json({ message: "You can only view your own signature" });
      }
      const result = await db.execute(sql`SELECT signature_image FROM staff WHERE nik = ${nik}`);
      const row = (result as any).rows?.[0];
      res.json({ signature: row?.signature_image || null });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.put('/api/staff/:nik/signature', authenticate, async (req: any, res) => {
    try {
      const { nik } = req.params;
      const userNik = req.auth?.sub;
      if (userNik !== nik) {
        return res.status(403).json({ message: "You can only update your own signature" });
      }
      const { signatureImage } = req.body;
      // Audit finding C-06: validate that the signature is a real image
      // data URL (PNG/JPEG/WebP). Reject SVG, foreign protocols, and any
      // payload whose magic bytes don't match its claimed MIME.
      const validation = validateImageDataUrl(signatureImage, 1 * 1024 * 1024);
      if (!validation.ok) {
        return res.status(400).json({ message: validation.reason || "Invalid signature image" });
      }
      await db.execute(sql`UPDATE staff SET signature_image = ${signatureImage} WHERE nik = ${nik}`);
      res.json({ message: "Signature saved successfully" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete('/api/staff/:nik/signature', authenticate, async (req: any, res) => {
    try {
      const { nik } = req.params;
      const userNik = req.auth?.sub;
      if (userNik !== nik) {
        return res.status(403).json({ message: "You can only delete your own signature" });
      }
      await db.execute(sql`UPDATE staff SET signature_image = NULL WHERE nik = ${nik}`);
      res.json({ message: "Signature deleted successfully" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // Staff-Store assignment endpoints
  // Audit finding M-10: only admins / 'all' scope users get the full list;
  // other roles see only their own assignments and the assignments of staff
  // in stores they have access to.
  app.get('/api/staff-stores', authenticate, async (req: any, res) => {
    try {
      const scope = getStoreScope(req);
      const allAssignments = await storage.getAllStaffStores();
      if (scope.allStores) return res.json(allAssignments);
      const visible = allAssignments.filter((a: any) => scope.storeIds.includes(a.kodeGudang));
      res.json(visible);
    } catch (error) {
      res.status(500).json({ message: 'Failed to get staff store assignments' });
    }
  });

  app.get('/api/staff-stores/:nik', authenticate, async (req, res) => {
    try {
      const { nik } = req.params;
      const assignments = await storage.getStaffStores(nik);
      res.json(assignments);
    } catch (error) {
      res.status(500).json({ message: 'Failed to get staff store assignments' });
    }
  });

  app.put('/api/staff-stores/:nik', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { nik } = req.params;
      const { storeCodes } = req.body;
      if (!Array.isArray(storeCodes)) {
        return res.status(400).json({ message: 'storeCodes must be an array' });
      }
      const assignments = await storage.setStaffStores(nik, storeCodes);
      res.json(assignments);
    } catch (error) {
      console.error('Staff store assignment error:', error);
      res.status(500).json({ message: 'Failed to update staff store assignments' });
    }
  });

  // Position endpoints
  app.get('/api/positions', authenticate, async (req, res) => {
    try {
      const positions = await storage.getPositions();
      res.json(positions);
    } catch (error) {
      res.status(500).json({ message: 'Failed to get positions' });
    }
  });

  app.post('/api/positions', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const validatedData = insertPositionSchema.parse(req.body);
      const position = await storage.createPosition(validatedData);
      res.json(position);
    } catch (error) {
      console.error('Position creation error:', error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ message: 'Validation error', errors: error.errors });
      } else {
        res.status(500).json({ message: 'Failed to create position' });
      }
    }
  });

  app.put('/api/positions/:positionId', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { positionId } = req.params;
      const validatedData = insertPositionSchema.partial().parse(req.body);
      const position = await storage.updatePosition(parseInt(positionId), validatedData);
      res.json(position);
    } catch (error) {
      console.error('Position update error:', error);
      if (error instanceof z.ZodError) {
        res.status(400).json({ message: 'Validation error', errors: error.errors });
      } else {
        res.status(500).json({ message: 'Failed to update position' });
      }
    }
  });

  app.delete('/api/positions/:positionId', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { positionId } = req.params;
      await storage.deletePosition(parseInt(positionId));
      res.json({ success: true });
    } catch (error) {
      console.error('Position deletion error:', error);
      res.status(500).json({ message: 'Failed to delete position' });
    }
  });

  // Bazar Management endpoints
  app.get('/api/bazars', authenticate, async (req, res) => {
    try {
      const bazars = await storage.getBazars();
      res.json(bazars);
    } catch (error) {
      console.error('Bazar fetch error:', error);
      res.status(500).json({ message: 'Failed to get bazars' });
    }
  });

  app.get('/api/bazars/active', authenticate, async (req, res) => {
    try {
      const bazars = await storage.getActiveBazars();
      res.json(bazars);
    } catch (error) {
      console.error('Active bazars fetch error:', error);
      res.status(500).json({ message: 'Failed to get active bazars' });
    }
  });

  app.get('/api/bazars/:bazarId', authenticate, async (req, res) => {
    try {
      const { bazarId } = req.params;
      const bazar = await storage.getBazarById(parseInt(bazarId));
      if (!bazar) {
        return res.status(404).json({ message: 'Bazar not found' });
      }
      res.json(bazar);
    } catch (error) {
      console.error('Bazar fetch error:', error);
      res.status(500).json({ message: 'Failed to get bazar' });
    }
  });

  app.post('/api/bazars', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const validatedData = insertBazarSchema.parse(req.body);
      const bazar = await storage.createBazar(validatedData);
      res.json(bazar);
    } catch (error) {
      console.error('Bazar creation error:', error);
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Validation error', errors: error.errors });
      }
      res.status(400).json({ message: 'Failed to create bazar' });
    }
  });

  app.put('/api/bazars/:bazarId', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { bazarId } = req.params;
      const validatedData = insertBazarSchema.partial().parse(req.body);
      const bazar = await storage.updateBazar(parseInt(bazarId), validatedData);
      res.json(bazar);
    } catch (error) {
      console.error('Bazar update error:', error);
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Validation error', errors: error.errors });
      }
      res.status(400).json({ message: 'Failed to update bazar' });
    }
  });

  app.delete('/api/bazars/:bazarId', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { bazarId } = req.params;
      await storage.deleteBazar(parseInt(bazarId));
      res.json({ success: true });
    } catch (error) {
      console.error('Bazar deletion error:', error);
      res.status(500).json({ message: 'Failed to delete bazar' });
    }
  });

  // Stock Opname endpoints
  app.get('/api/stock-opname', authenticate, async (req, res) => {
    try {
      const stockOpname = await storage.getStockOpname();
      const scope = getStoreScope(req);
      let results = stockOpname;
      if (!scope.allStores) {
        results = stockOpname.filter((s: any) => scope.storeIds.includes(s.kodeGudang));
      }
      res.json(results);
    } catch (error) {
      res.status(500).json({ message: 'Failed to get stock opname' });
    }
  });

  app.post('/api/stock-opname', authenticate, checkRole(['SPG', 'Stockist', 'Supervisor', 'System Administrator']), scopeToStore, async (req, res) => {
    try {
      const validatedData = insertStockOpnameSchema.parse(req.body);
      const stockOpname = await storage.createStockOpname(validatedData);
      res.json(stockOpname);
    } catch (error) {
      console.error('Stock opname creation error:', error);
      res.status(400).json({ message: 'Failed to create stock opname' });
    }
  });

  app.post('/api/stock-opname-items', authenticate, checkRole(['SPG', 'Stockist', 'Supervisor', 'System Administrator']), requireStockOpnameOwnership(storage), async (req, res) => {
    try {
      const validatedData = insertSoItemListSchema.parse(req.body);
      const soItem = await storage.createSoItemList(validatedData);
      res.json(soItem);
    } catch (error) {
      console.error('SO item creation error:', error);
      res.status(400).json({ message: 'Failed to create SO item' });
    }
  });

  // Virtual Store Inventory endpoints
  app.get('/api/virtual-inventory', authenticate, async (req, res) => {
    try {
      const code = req.query.store;
      if (code !== undefined && typeof code !== "string") return res.status(400).json({ message: "Invalid store" });
      const inventory = await storage.getVirtualStoreInventory(code === 'ALL_STORE' ? undefined : code);
      res.json(inventory.filter(item => callerCanAccessStore(req.auth!, item.kodeGudang, 'read')));
    } catch (error) {
      console.error('Virtual inventory fetch error:', error);
      res.status(500).json({ message: 'Failed to get virtual inventory' });
    }
  });

  // Store Types endpoints
  app.get('/api/store-types', authenticate, async (req, res) => {
    try {
      const types = await storage.getStoreTypes();
      res.json(types);
    } catch (error) {
      console.error('Store types fetch error:', error);
      res.status(500).json({ message: 'Failed to get store types' });
    }
  });

  app.post('/api/store-types', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const validatedData = insertStoreTypeSchema.parse(req.body);
      const type = await storage.createStoreType(validatedData);
      res.json(type);
    } catch (error) {
      console.error('Store type creation error:', error);
      res.status(400).json({ message: 'Failed to create store type' });
    }
  });

  app.patch('/api/store-types/:id', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ message: 'Invalid ID' });
      const type = await storage.updateStoreType(id, req.body);
      res.json(type);
    } catch (error) {
      console.error('Store type update error:', error);
      res.status(400).json({ message: 'Failed to update store type' });
    }
  });

  app.delete('/api/store-types/:id', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ message: 'Invalid ID' });
      await storage.deleteStoreType(id);
      res.json({ message: 'Store type deleted' });
    } catch (error) {
      console.error('Store type delete error:', error);
      res.status(500).json({ message: 'Failed to delete store type' });
    }
  });

  // ===== Company Signers CRUD =====
  app.get('/api/company-signers', authenticate, async (req, res) => {
    try {
      const signers = await storage.getAllCompanySigners();
      const enriched = await Promise.all(signers.map(async (s: any) => {
        let staffName = null;
        if (s.nik) {
          const staffMember = await storage.getStaffByNik(s.nik);
          staffName = staffMember?.namaLengkap || null;
        }
        return { ...s, staffName };
      }));
      res.json(enriched);
    } catch (error) {
      console.error('Company signers fetch error:', error);
      res.status(500).json({ message: 'Failed to get company signers' });
    }
  });

  app.post('/api/company-signers', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { nik, positionName } = req.body;
      if (!nik && !positionName) return res.status(400).json({ message: 'Either nik or positionName is required' });
      const signer = await storage.createCompanySigner({ nik: nik || null, positionName: positionName || null });
      res.json(signer);
    } catch (error) {
      console.error('Company signer create error:', error);
      res.status(500).json({ message: 'Failed to create company signer' });
    }
  });

  app.delete('/api/company-signers/:id', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ message: 'Invalid ID' });
      await storage.deleteCompanySigner(id);
      res.json({ message: 'Company signer removed' });
    } catch (error) {
      console.error('Company signer delete error:', error);
      res.status(500).json({ message: 'Failed to delete company signer' });
    }
  });

  app.get('/api/company-signers/eligible', authenticate, async (req: any, res) => {
    try {
      const niks = await storage.getEligibleCompanySignerNiks();
      res.json(niks);
    } catch (error: any) {
      console.error('Eligible signers fetch error:', error);
      res.status(500).json({ message: error.message });
    }
  });

  app.post('/api/transfers/:toNumber/company-sign', authenticate, async (req: any, res) => {
    try {
      const { toNumber } = req.params;
      const { signature } = req.body;
      const userNik = req.auth?.sub;
      if (!userNik) return res.status(401).json({ message: 'Not authenticated' });
      // Audit finding C-06: validate signature image format.
      const sigCheck = validateImageDataUrl(signature, 1 * 1024 * 1024);
      if (!sigCheck.ok) {
        return res.status(400).json({ message: `Signature is required as a data:image/(png|jpeg|webp);base64 URL. ${sigCheck.reason || ''}`.trim() });
      }

      const eligibleNiks = await storage.getEligibleCompanySignerNiks();
      if (!eligibleNiks.includes(userNik)) {
        return res.status(403).json({ message: 'You are not authorized to sign on behalf of the company' });
      }

      const existingResult = await db.execute(sql`
        SELECT to_number, admin_signature, creator_signature, supervisor_signature FROM transfer_order WHERE to_number = ${toNumber}
      `);
      if (!existingResult.rows.length) return res.status(404).json({ message: 'Transfer not found' });
      const existingTransfer = existingResult.rows[0] as any;
      if (!existingTransfer.creator_signature) return res.status(400).json({ message: 'SPG must sign first' });
      if (!existingTransfer.supervisor_signature) return res.status(400).json({ message: 'Supervisor must confirm before company can sign' });
      if (existingTransfer.admin_signature) return res.status(400).json({ message: 'Transfer already has a company signature' });

      // Atomic check-and-set (CH-3). Concurrent company signers cannot both
      // succeed — the second hits 409 instead of overwriting.
      const updated = await db.execute(sql`
        UPDATE transfer_order SET admin_signature = ${signature}
        WHERE to_number = ${toNumber}
          AND admin_signature IS NULL
      `);
      if ((updated.rowCount ?? 0) === 0) {
        return res.status(409).json({ message: 'Transfer already has a company signature' });
      }

      await storage.createNotification({
        recipientNik: userNik,
        type: 'company_signed',
        title: `You signed transfer ${toNumber} for PT. Rancang Indah Sentosa`,
        message: `Company signature applied to transfer ${toNumber}`,
        referenceId: toNumber,
        referenceType: 'transfer',
      });

      res.json({ success: true });
    } catch (error: any) {
      console.error('Company sign error:', error);
      res.status(500).json({ message: error.message });
    }
  });

  // ===== Bazar Types CRUD =====
  app.get('/api/bazar-types', authenticate, async (req, res) => {
    try {
      const types = await storage.getBazarTypes();
      res.json(types);
    } catch (error) {
      console.error('Bazar types fetch error:', error);
      res.status(500).json({ message: 'Failed to get bazar types' });
    }
  });

  app.post('/api/bazar-types', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { insertBazarTypeSchema } = await import("@shared/schema");
      const validatedData = insertBazarTypeSchema.parse(req.body);
      const type = await storage.createBazarType(validatedData);
      res.json(type);
    } catch (error) {
      console.error('Bazar type creation error:', error);
      res.status(400).json({ message: 'Failed to create bazar type' });
    }
  });

  app.patch('/api/bazar-types/:id', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ message: 'Invalid ID' });
      const type = await storage.updateBazarType(id, req.body);
      res.json(type);
    } catch (error) {
      console.error('Bazar type update error:', error);
      res.status(400).json({ message: 'Failed to update bazar type' });
    }
  });

  app.delete('/api/bazar-types/:id', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ message: 'Invalid ID' });
      await storage.deleteBazarType(id);
      res.json({ message: 'Bazar type deleted' });
    } catch (error) {
      console.error('Bazar type delete error:', error);
      res.status(500).json({ message: 'Failed to delete bazar type' });
    }
  });

  const inventoryEditors = checkRole(['Stockist', 'Supervisor', 'System Administrator']);
  const inventoryInput = insertVirtualStoreInventorySchema.extend({
    kodeGudang: z.string().trim().min(1).max(50),
    sn: z.string().trim().min(1).max(100),
    kodeItem: z.string().trim().min(1).max(50),
    qty: z.number().int().positive().max(2147483647).default(1)
  });
  app.post('/api/virtual-inventory', authenticate, inventoryEditors, async (req, res) => {
    const input = inventoryInput.safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: 'Enter an item code, serial and positive whole quantity.' });
    const item = input.data;
    if (!callerCanAccessStore(req.auth!, item.kodeGudang, 'write')) return res.status(403).json({ message: 'Store access denied' });
    try {
      if (await storage.getVirtualStoreInventoryBySn(item.kodeGudang, item.sn)) {
        return res.status(409).json({ message: 'This serial already exists at the selected store.' });
      }
      res.json(await storage.createVirtualStoreInventory(item));
    } catch {
      res.status(400).json({ message: 'Failed to create inventory item' });
    }
  });

  // A sale must remain reversible. Lock the original row before checking its
  // references to ensure a simultaneous checkout cannot be orphaned.
  const changeInventory: express.RequestHandler = async (req, res) => {
    const id = Number(req.params.inventoryId);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: 'Invalid inventory ID' });
    try {
      const result = await db.transaction(async tx => {
        const [row] = await tx.select().from(virtualStoreInventory)
          .where(eq(virtualStoreInventory.inventoryId, id)).for('update');
        if (!row) throw new SaleConflict("Inventory item no longer exists");
        if (!callerCanAccessStore(req.auth!, row.kodeGudang, 'write')) return null;
        const linked = await tx.select({ id: laporanPenjualan.penjualanId }).from(laporanPenjualan)
          .where(eq(laporanPenjualan.inventoryId, id)).limit(1);
        if (linked.length) throw new SaleConflict('This item has recorded sales. Keep its inventory record for reversals.');
        if (req.method === 'DELETE') {
          await tx.delete(virtualStoreInventory).where(eq(virtualStoreInventory.inventoryId, id));
          return { message: 'Inventory item deleted' };
        }
        const changes = inventoryInput.partial().parse(req.body);
        if (changes.kodeGudang && changes.kodeGudang !== row.kodeGudang) throw new SaleConflict("Use a transfer to change stores.");
        const [item] = await tx.update(virtualStoreInventory).set({ ...changes, updatedAt: new Date() })
          .where(eq(virtualStoreInventory.inventoryId, id)).returning();
        return item;
      });
      if (!result) return res.status(403).json({ message: 'Store access denied' });
      res.json(result);
    } catch (error) {
      if (error instanceof SaleConflict) return res.status(409).json({ message: error.message });
      res.status(400).json({ message: 'Inventory change failed' });
    }
  };
  app.put('/api/virtual-inventory/:inventoryId', authenticate, inventoryEditors, changeInventory);
  app.delete('/api/virtual-inventory/:inventoryId', authenticate, inventoryEditors, changeInventory);

  // Virtual inventory import endpoint with intelligent header scanning
  app.post('/api/virtual-inventory/import', authenticate, checkRole(['Stockist', 'Supervisor', 'System Administrator']), async (req, res) => {
    try {
      const { kodeGudang, items } = req.body;
      
      if (!kodeGudang) {
        return res.status(400).json({ message: 'Store code is required' });
      }
      
      if (!items || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ message: 'Items array is required' });
      }

      // Prepare items for bulk insert
      const inventoryItems = items.map((item: any) => ({
        kodeGudang,
        sn: item.sn || '',
        kodeItem: item.kodeItem || item.kode_item || null,
        sc: item.sc || item.serialCode || null,
        namaBarang: item.namaBarang || item.nama_barang || item.namaItem || null,
        qty: parseInt(item.qty) || 1
      })).filter((item: any) => item.sn); // Filter out items without SN

      const result = await storage.bulkCreateVirtualStoreInventory(inventoryItems);
      res.json({
        message: `Successfully imported ${result.success} items`,
        success: result.success,
        errors: result.errors
      });
    } catch (error) {
      console.error('Virtual inventory import error:', error);
      res.status(500).json({ message: 'Failed to import inventory' });
    }
  });

  // Virtual inventory file upload endpoint with intelligent header scanning
  app.post('/api/virtual-inventory/upload', authenticate, checkRole(['Stockist', 'Supervisor', 'System Administrator']), upload.single('file'), async (req, res) => {
    try {
      const { kodeGudang } = req.body;
      
      if (!kodeGudang) {
        return res.status(400).json({ message: 'Store code is required' });
      }
      
      if (!req.file) {
        return res.status(400).json({ message: 'File is required' });
      }

      const { parseInventoryFile } = await import('./inventoryImportProcessor');
      const buffer = req.file.buffer;
      const fileName = req.file.originalname;
      
      console.log(`📁 Processing inventory file: ${fileName} for store ${kodeGudang}`);
      
      const parseResult = await parseInventoryFile(buffer, fileName);
      
      if (!parseResult.success) {
        return res.status(400).json({ 
          message: 'File parsing failed', 
          errors: parseResult.errors 
        });
      }

      if (parseResult.items.length === 0) {
        return res.status(400).json({ message: 'No valid items found in file' });
      }

      // Prepare items for bulk insert
      const inventoryItems = parseResult.items.map(item => ({
        kodeGudang,
        sn: item.sn,
        kodeItem: item.kodeItem || null,
        sc: item.sc || null,
        namaBarang: item.namaBarang || null,
        qty: item.qty || 1
      }));

      const result = await storage.bulkCreateVirtualStoreInventory(inventoryItems);
      
      res.json({
        message: `Successfully imported ${result.success} items`,
        success: result.success,
        totalParsed: parseResult.items.length,
        headerRowIndex: parseResult.headerRowIndex,
        errors: result.errors
      });
    } catch (error: any) {
      console.error('Virtual inventory file upload error:', error);
      res.status(500).json({ message: error.message || 'Failed to process file' });
    }
  });

  // Store inventory endpoint - get inventory for a specific store
  // Audit finding H-02: enforce store ownership.
  app.get('/api/stores/:kodeGudang/inventory', authenticate, requireStoreOwnership(async (req) => {
    return { kodeGudang: req.params.kodeGudang, resource: { kodeGudang: req.params.kodeGudang } };
  }), async (req, res) => {
    try {
      const { kodeGudang } = req.params;
      
      if (!kodeGudang) {
        return res.status(400).json({ message: 'Store code is required' });
      }

      // Get all transfer orders to calculate inventory
      const transferOrders = await storage.getTransferOrders();
      const referenceSheets = await storage.getReferenceSheets();
      
      // Calculate inventory based on transfers
      const inventoryMap = new Map();
      
      for (const transfer of transferOrders) {
        const transferItems = await storage.getToItemListByTransferOrderNumber(transfer.toNumber);
        
        for (const item of transferItems) {
          if (transfer.keGudang === kodeGudang) {
            // Incoming transfer - add to inventory
            const key = `${item.kodeItem}-${item.sn || 'no-sn'}`;
            const current = inventoryMap.get(key) || { 
              kodeItem: item.kodeItem, 
              namaItem: item.namaItem, 
              sn: item.sn, 
              qty: 0 
            };
            current.qty += item.qty || 0;
            inventoryMap.set(key, current);
          } else if (transfer.dariGudang === kodeGudang) {
            // Outgoing transfer - subtract from inventory
            const key = `${item.kodeItem}-${item.sn || 'no-sn'}`;
            const current = inventoryMap.get(key) || { 
              kodeItem: item.kodeItem, 
              namaItem: item.namaItem, 
              sn: item.sn, 
              qty: 0 
            };
            current.qty -= item.qty || 0;
            inventoryMap.set(key, current);
          }
        }
      }
      
      // Convert to array and filter out items with 0 or negative quantities
      const inventory = Array.from(inventoryMap.values())
        .filter(item => item.qty > 0)
        .sort((a, b) => a.kodeItem.localeCompare(b.kodeItem));

      // Calculate summary metrics
      const summary = {
        totalItems: inventory.length,
        totalQuantity: inventory.reduce((sum, item) => sum + item.qty, 0),
        uniqueItemCodes: new Set(inventory.map(item => item.kodeItem)).size
      };

      res.json({
        storeCode: kodeGudang,
        summary,
        inventory
      });
    } catch (error) {
      console.error('Store inventory error:', error);
      res.status(500).json({ message: 'Failed to get store inventory' });
    }
  });

  // Object Storage routes
  // Audit finding H-10: gate behind transfer-creating roles.
  app.post('/api/objects/upload', authenticate, checkRole(['Supervisor', 'Store Supervisor', 'Stockist', 'SPG', 'System Administrator']), async (req, res) => {
    try {
      const uploadURL = await transferImportStorage.getObjectEntityUploadURL();
      res.json({ uploadURL });
    } catch (error) {
      console.error('Upload URL generation error:', error);
      res.status(500).json({ message: 'Failed to generate upload URL' });
    }
  });


  // Inventory search endpoint - searches actual store stock
  app.get('/api/inventory/search', authenticate, async (req, res) => {
    try {
      const { store, query, searchType = 'serial' } = req.query;
      
      if (!store || !query) {
        return res.status(400).json({ message: 'Store and query parameters are required' });
      }

      if (typeof store !== 'string' || !callerCanAccessStore(req.auth!, store, 'read')) {
        return res.status(403).json({ message: 'Store access denied' });
      }
      const storeCode = store as string;
      const searchQuery = query as string;
      const type = searchType as string;

      // Search in transfer order items (actual inventory)
      let inventoryItems;
      
      if (type === 'serial') {
        // Search by serial number in transfer orders
        inventoryItems = await storage.searchInventoryBySerial(storeCode, searchQuery);
      } else {
        // Search by item details (code, name, etc.) in transfer orders
        inventoryItems = await storage.searchInventoryByDetails(storeCode, searchQuery);
      }

      res.json(inventoryItems);
    } catch (error) {
      console.error('Inventory search error:', error);
      res.status(500).json({ message: 'Failed to search inventory' });
    }
  });

  // Dashboard metrics
  app.get('/api/dashboard/metrics', authenticate, async (req, res) => {
    try {
      const { kode_gudang } = req.query;
      
      if (!kode_gudang) {
        return res.status(400).json({ message: 'kode_gudang is required' });
      }

      const scope = getStoreScope(req);
      if (typeof kode_gudang !== 'string') return res.status(400).json({ message: 'Invalid store' });
      const storeFilter = kode_gudang === 'ALL_STORE' ? undefined : kode_gudang;
      if (storeFilter && !callerCanAccessStore(req.auth!, storeFilter, 'read')) {
        return res.status(403).json({ message: 'Store access denied' });
      }
      const day = z.string().date().optional().safeParse(req.query.day);
      if (!day.success) return res.status(400).json({ message: "Invalid date" });
      const allowed = scope.allStores ? undefined : scope.storeIds.filter(id => id && callerCanAccessStore(req.auth!, id, 'read'));
      const todaySales = await storage.getSalesToday(storeFilter ?? allowed, day.data);

      let settlements = await storage.getSettlements(storeFilter);
      if (!scope.allStores) {
        settlements = settlements.filter(s => scope.storeIds.includes(s.kodeGudang ?? ''));
      }
      const pendingSettlements = settlements.filter(s => !s.variance || s.variance === null).length;

      const lowStockItems = 0;

      res.json({
        todaySales: todaySales.totalSales,
        salesCount: Number(todaySales.count),
        pendingSettlements,
        lowStockItems,
        activeTransfers: 0
      });

    } catch (error) {
      console.error('Dashboard metrics error:', error);
      res.status(500).json({ message: 'Failed to get dashboard metrics' });
    }
  });

  // Stock overview endpoint - shows on-hand totals per store and top items for active store
  app.get('/api/stores/stock/overview', authenticate, async (req, res) => {
    try {
      const { store_id, limit_items = '10' } = req.query;
      const storeId = store_id as string | undefined;
      const limitItems = parseInt(limit_items as string) || 10;

      const overview = await storage.getStockOverview(storeId, limitItems);
      res.json(overview);
    } catch (error) {
      console.error('Stock overview error:', error);
      res.status(500).json({ message: 'Failed to get stock overview' });
    }
  });

  // Stock movements endpoint - shows IN/OUT activity by date range
  app.get('/api/stock/movements', authenticate, async (req, res) => {
    try {
      const { store_id, from, to } = req.query;
      const storeId = store_id as string | undefined;
      const fromDate = from as string | undefined;
      const toDate = to as string | undefined;

      const movements = await storage.getStockMovements(storeId, fromDate, toDate);
      res.json(movements);
    } catch (error) {
      console.error('Stock movements error:', error);
      res.status(500).json({ message: 'Failed to get stock movements' });
    }
  });

  // Stock on-hand endpoint - shows current available stock filtered by store
  app.get('/api/stock/onhand/:selectedStore', authenticate, async (req, res) => {
    try {
      const selectedStore = req.params.selectedStore as string;
      
      if (selectedStore === 'ALL_STORE' ? !getStoreScope(req).allStores
          : !callerCanAccessStore(req.auth!, selectedStore, 'read')) {
        return res.status(403).json({ message: 'Store access denied' });
      }
      
      // Get stock data filtered by store
      const stockData = await storage.getStockOnHand(selectedStore);
      
      res.json(stockData);
    } catch (error) {
      console.error('Stock onhand error:', error);
      res.status(500).json({ message: 'Failed to get stock data' });
    }
  });

  // Stock without pricing endpoint
  app.get('/api/stock/without-pricing/:selectedStore', authenticate, async (req, res) => {
    try {
      const selectedStore = req.params.selectedStore as string;
      
      if (selectedStore === 'ALL_STORE' ? !getStoreScope(req).allStores
          : !callerCanAccessStore(req.auth!, selectedStore, 'read')) {
        return res.status(403).json({ message: 'Store access denied' });
      }
      
      const stockData = await storage.getStockWithoutPricing(selectedStore);
      res.json(stockData);
    } catch (error) {
      console.error('Stock without pricing error:', error);
      res.status(500).json({ message: 'Failed to get stock without pricing' });
    }
  });

  // Stock sold today endpoint
  app.get('/api/stock/sold-today/:selectedStore', authenticate, async (req, res) => {
    try {
      const selectedStore = req.params.selectedStore as string;
      
      if (selectedStore === 'ALL_STORE' ? !getStoreScope(req).allStores
          : !callerCanAccessStore(req.auth!, selectedStore, 'read')) {
        return res.status(403).json({ message: 'Store access denied' });
      }
      
      const soldItems = await storage.getStockSoldToday(selectedStore);
      res.json(soldItems);
    } catch (error) {
      console.error('Stock sold today error:', error);
      res.status(500).json({ message: 'Failed to get sold items' });
    }
  });

  // Low stock items endpoint
  app.get('/api/stock/low-stock/:selectedStore', authenticate, async (req, res) => {
    try {
      const selectedStore = req.params.selectedStore as string;
      
      if (selectedStore === 'ALL_STORE' ? !getStoreScope(req).allStores
          : !callerCanAccessStore(req.auth!, selectedStore, 'read')) {
        return res.status(403).json({ message: 'Store access denied' });
      }
      
      const lowStockItems = await storage.getLowStockItems(selectedStore);
      res.json(lowStockItems);
    } catch (error) {
      console.error('Low stock error:', error);
      res.status(500).json({ message: 'Failed to get low stock items' });
    }
  });

  // Inbound stock endpoint
  app.get('/api/stock/inbound/:selectedStore', authenticate, async (req, res) => {
    try {
      const selectedStore = req.params.selectedStore as string;
      
      if (selectedStore === 'ALL_STORE' ? !getStoreScope(req).allStores
          : !callerCanAccessStore(req.auth!, selectedStore, 'read')) {
        return res.status(403).json({ message: 'Store access denied' });
      }
      
      const inboundItems = await storage.getInboundStock(selectedStore);
      res.json(inboundItems);
    } catch (error) {
      console.error('Inbound stock error:', error);
      res.status(500).json({ message: 'Failed to get inbound items' });
    }
  });

  // ==================== ANALYTICS ENDPOINTS ====================

  function pgArray(arr: string[]): string {
    return '{' + arr.map(s => '"' + s.replace(/"/g, '\\"') + '"').join(',') + '}';
  }

  function scopeFilters(scope: { allStores: boolean; storeIds: string[] }) {
    const arr = pgArray(scope.storeIds);
    return {
      lp: !scope.allStores ? sql`AND lp.kode_gudang = ANY(${arr}::text[])` : sql``,
      noAlias: !scope.allStores ? sql`AND kode_gudang = ANY(${arr}::text[])` : sql``,
      noAliasWhere: !scope.allStores ? sql`WHERE kode_gudang = ANY(${arr}::text[])` : sql``,
      lpWhere: !scope.allStores ? sql`WHERE lp.kode_gudang = ANY(${arr}::text[])` : sql``,
      v: !scope.allStores ? sql`AND v.kode_gudang = ANY(${arr}::text[])` : sql``,
      vsi: !scope.allStores ? sql`WHERE vsi.kode_gudang = ANY(${arr}::text[])` : sql``,
      st: !scope.allStores ? sql`AND st.kode_gudang = ANY(${arr}::text[])` : sql``,
      inventoryWhere: !scope.allStores ? sql`WHERE kode_gudang = ANY(${arr}::text[])` : sql``,
    };
  }

  app.get('/api/analytics/summary', authenticate, async (req, res) => {
    try {
      const scope = getStoreScope(req);
      const sf = scopeFilters(scope);

      const period = (req.query.period as string) || 'thisMonth';
      let periodFilter: ReturnType<typeof sql>;
      let periodFilterLp: ReturnType<typeof sql>;
      switch (period) {
        case 'today':
          periodFilter = sql`AND tanggal = CURRENT_DATE`;
          periodFilterLp = sql`AND lp.tanggal = CURRENT_DATE`;
          break;
        case 'thisWeek':
          periodFilter = sql`AND tanggal >= CURRENT_DATE - INTERVAL '7 days'`;
          periodFilterLp = sql`AND lp.tanggal >= CURRENT_DATE - INTERVAL '7 days'`;
          break;
        case 'lastMonth':
          periodFilter = sql`AND date_trunc('month', tanggal::timestamp) = date_trunc('month', (CURRENT_DATE - INTERVAL '1 month')::timestamp)`;
          periodFilterLp = sql`AND date_trunc('month', lp.tanggal::timestamp) = date_trunc('month', (CURRENT_DATE - INTERVAL '1 month')::timestamp)`;
          break;
        case 'thisMonth':
        default:
          periodFilter = sql`AND date_trunc('month', tanggal::timestamp) = date_trunc('month', CURRENT_DATE::timestamp)`;
          periodFilterLp = sql`AND date_trunc('month', lp.tanggal::timestamp) = date_trunc('month', CURRENT_DATE::timestamp)`;
          break;
      }

      const [revenueResult, salesCountResult, topProductsResult, salesByStoreResult, recentSalesResult, netRevenueResult] = await Promise.all([
        db.execute(sql`
          SELECT
            COALESCE(SUM(CASE WHEN tanggal = CURRENT_DATE THEN disc_by_amount ELSE 0 END), 0) AS today,
            COALESCE(SUM(CASE WHEN tanggal >= CURRENT_DATE - INTERVAL '7 days' THEN disc_by_amount ELSE 0 END), 0) AS this_week,
            COALESCE(SUM(CASE WHEN date_trunc('month', tanggal::timestamp) = date_trunc('month', CURRENT_DATE::timestamp) THEN disc_by_amount ELSE 0 END), 0) AS this_month,
            COALESCE(SUM(CASE WHEN date_trunc('month', tanggal::timestamp) = date_trunc('month', (CURRENT_DATE - INTERVAL '1 month')::timestamp) THEN disc_by_amount ELSE 0 END), 0) AS last_month
          FROM laporan_penjualan
          ${sf.noAliasWhere}
        `),
        db.execute(sql`
          SELECT
            COUNT(CASE WHEN tanggal = CURRENT_DATE THEN 1 END) AS today,
            COUNT(CASE WHEN tanggal >= CURRENT_DATE - INTERVAL '7 days' THEN 1 END) AS this_week,
            COUNT(CASE WHEN date_trunc('month', tanggal::timestamp) = date_trunc('month', CURRENT_DATE::timestamp) THEN 1 END) AS this_month,
            COUNT(CASE WHEN date_trunc('month', tanggal::timestamp) = date_trunc('month', (CURRENT_DATE - INTERVAL '1 month')::timestamp) THEN 1 END) AS last_month
          FROM laporan_penjualan
          ${sf.noAliasWhere}
        `),
        db.execute(sql`
          SELECT
            lp.kode_item,
            rs.nama_item,
            COALESCE(SUM(lp.disc_by_amount), 0) AS total_revenue,
            COUNT(*) AS sales_count
          FROM laporan_penjualan lp
          LEFT JOIN reference_sheet rs ON lp.kode_item = rs.kode_item
          WHERE 1=1
          ${periodFilterLp}
          ${sf.lp}
          GROUP BY lp.kode_item, rs.nama_item
          ORDER BY total_revenue DESC
          LIMIT 10
        `),
        db.execute(sql`
          SELECT
            lp.kode_gudang,
            s.nama_gudang,
            COALESCE(SUM(lp.disc_by_amount), 0) AS total_revenue,
            COUNT(*) AS sales_count
          FROM laporan_penjualan lp
          LEFT JOIN store s ON lp.kode_gudang = s.kode_gudang
          WHERE 1=1
          ${periodFilterLp}
          ${sf.lp}
          GROUP BY lp.kode_gudang, s.nama_gudang
          ORDER BY total_revenue DESC
        `),
        db.execute(sql`
          SELECT
            lp.penjualan_id,
            lp.kode_gudang,
            s.nama_gudang,
            lp.kode_item,
            rs.nama_item,
            lp.sn,
            lp.tanggal,
            lp.disc_by_amount,
            lp.payment_method,
            lp.discount_type
          FROM laporan_penjualan lp
          LEFT JOIN store s ON lp.kode_gudang = s.kode_gudang
          LEFT JOIN reference_sheet rs ON lp.kode_item = rs.kode_item
          WHERE 1=1
          ${periodFilterLp}
          ${sf.lp}
          ORDER BY lp.penjualan_id DESC
          LIMIT 10
        `),
        db.execute(sql`
          SELECT
            COALESCE(SUM(CASE WHEN lp.tanggal = CURRENT_DATE THEN lp.disc_by_amount * (1 - COALESCE(st.margin, 0) / 100) ELSE 0 END), 0) AS today,
            COALESCE(SUM(CASE WHEN lp.tanggal >= CURRENT_DATE - INTERVAL '7 days' THEN lp.disc_by_amount * (1 - COALESCE(st.margin, 0) / 100) ELSE 0 END), 0) AS this_week,
            COALESCE(SUM(CASE WHEN date_trunc('month', lp.tanggal::timestamp) = date_trunc('month', CURRENT_DATE::timestamp) THEN lp.disc_by_amount * (1 - COALESCE(st.margin, 0) / 100) ELSE 0 END), 0) AS this_month,
            COALESCE(SUM(CASE WHEN date_trunc('month', lp.tanggal::timestamp) = date_trunc('month', (CURRENT_DATE - INTERVAL '1 month')::timestamp) THEN lp.disc_by_amount * (1 - COALESCE(st.margin, 0) / 100) ELSE 0 END), 0) AS last_month
          FROM laporan_penjualan lp
          LEFT JOIN store s ON lp.kode_gudang = s.kode_gudang
          LEFT JOIN store_types st ON s.store_type = st.type_name
          ${sf.lpWhere}
        `)
      ]);

      const revenue = revenueResult.rows[0] || { today: 0, this_week: 0, this_month: 0, last_month: 0 };
      const counts = salesCountResult.rows[0] || { today: 0, this_week: 0, this_month: 0, last_month: 0 };
      const netRev = netRevenueResult.rows[0] || { today: 0, this_week: 0, this_month: 0, last_month: 0 };

      res.json({
        revenue: {
          today: Number(revenue.today) || 0,
          thisWeek: Number(revenue.this_week) || 0,
          thisMonth: Number(revenue.this_month) || 0,
          lastMonth: Number(revenue.last_month) || 0,
        },
        netRevenue: {
          today: Math.round(Number(netRev.today) || 0),
          thisWeek: Math.round(Number(netRev.this_week) || 0),
          thisMonth: Math.round(Number(netRev.this_month) || 0),
          lastMonth: Math.round(Number(netRev.last_month) || 0),
        },
        salesCount: {
          today: Number(counts.today) || 0,
          thisWeek: Number(counts.this_week) || 0,
          thisMonth: Number(counts.this_month) || 0,
          lastMonth: Number(counts.last_month) || 0,
        },
        topProducts: (topProductsResult.rows || []).map((row: any) => ({
          kodeItem: row.kode_item,
          namaItem: row.nama_item,
          totalRevenue: Number(row.total_revenue) || 0,
          salesCount: Number(row.sales_count) || 0,
        })),
        salesByStore: (salesByStoreResult.rows || []).map((row: any) => ({
          kodeGudang: row.kode_gudang,
          namaGudang: row.nama_gudang,
          totalRevenue: Number(row.total_revenue) || 0,
          salesCount: Number(row.sales_count) || 0,
        })),
        recentSales: (recentSalesResult.rows || []).map((row: any) => ({
          penjualanId: row.penjualan_id,
          kodeGudang: row.kode_gudang,
          namaGudang: row.nama_gudang,
          kodeItem: row.kode_item,
          namaItem: row.nama_item,
          sn: row.sn,
          tanggal: row.tanggal,
          discByAmount: Number(row.disc_by_amount) || 0,
          paymentMethod: row.payment_method,
          discountType: row.discount_type,
        })),
      });
    } catch (error) {
      console.error('Analytics summary error:', error);
      res.status(500).json({ message: 'Failed to fetch analytics summary' });
    }
  });

  app.get('/api/analytics/sales-trends', authenticate, async (req, res) => {
    try {
      const scope = getStoreScope(req);
      const sf = scopeFilters(scope);
      const storeFilterNoAlias = sf.noAlias;

      const period = req.query.period === 'monthly' ? 'monthly' : 'daily';
      const months = Math.min(Math.max(parseInt(req.query.months as string) || 3, 1), 24);

      let trendsResult;
      if (period === 'daily') {
        trendsResult = await db.execute(sql`
          SELECT
            tanggal::text AS date,
            COALESCE(SUM(disc_by_amount), 0) AS revenue,
            COUNT(*) AS sales_count
          FROM laporan_penjualan
          WHERE tanggal >= CURRENT_DATE - (${months} || ' months')::INTERVAL
          ${storeFilterNoAlias}
          GROUP BY tanggal
          ORDER BY tanggal ASC
        `);
      } else {
        trendsResult = await db.execute(sql`
          SELECT
            to_char(date_trunc('month', tanggal::timestamp), 'YYYY-MM') AS date,
            COALESCE(SUM(disc_by_amount), 0) AS revenue,
            COUNT(*) AS sales_count
          FROM laporan_penjualan
          WHERE tanggal >= CURRENT_DATE - (${months} || ' months')::INTERVAL
          ${storeFilterNoAlias}
          GROUP BY date_trunc('month', tanggal::timestamp)
          ORDER BY date_trunc('month', tanggal::timestamp) ASC
        `);
      }

      res.json({
        period,
        months,
        trends: (trendsResult.rows || []).map((row: any) => ({
          date: row.date,
          revenue: Number(row.revenue) || 0,
          salesCount: Number(row.sales_count) || 0,
        })),
      });
    } catch (error) {
      console.error('Analytics sales trends error:', error);
      res.status(500).json({ message: 'Failed to fetch sales trends' });
    }
  });

  app.get('/api/analytics/inventory', authenticate, async (req, res) => {
    try {
      const scope = getStoreScope(req);
      const sf = scopeFilters(scope);
      const storeFilterV = sf.v;
      const storeFilterNoAlias = sf.noAlias;

      // FUNC-002: tag each sub-query so the failing one is named in logs.
      const tagged = <T,>(label: string, q: Promise<T>): Promise<T> =>
        q.catch((e: any) => {
          console.error(`[analytics/inventory] sub-query "${label}" failed:`, e?.message || e);
          throw e;
        });

      const [
        totalItemsResult,
        totalUnitsResult,
        lowStockResult,
        deadStockResult,
        inventoryByStoreResult,
        stockAgingResult
      ] = await Promise.all([
        tagged('totalItems', db.execute(sql`
          SELECT COUNT(DISTINCT kode_item) AS total_items
          FROM virtual_store_inventory
          WHERE qty > 0
          ${storeFilterNoAlias}
        `)),
        tagged('totalUnits', db.execute(sql`
          SELECT COALESCE(SUM(qty), 0) AS total_units
          FROM virtual_store_inventory
          WHERE qty > 0
          ${storeFilterNoAlias}
        `)),
        tagged('lowStock', db.execute(sql`
          SELECT
            v.kode_item,
            v.nama_barang,
            SUM(v.qty) AS total_qty,
            json_agg(json_build_object('kodeGudang', v.kode_gudang, 'qty', v.qty)) AS stores
          FROM virtual_store_inventory v
          WHERE v.qty > 0
          ${storeFilterV}
          GROUP BY v.kode_item, v.nama_barang
          HAVING SUM(v.qty) <= 5
          ORDER BY SUM(v.qty) ASC
        `)),
        tagged('deadStock', db.execute(sql`
          SELECT
            v.kode_item,
            v.nama_barang,
            SUM(v.qty) AS total_qty,
            COALESCE(
              (CURRENT_DATE - MAX(lp.tanggal)::date)::int,
              (CURRENT_DATE - MIN(v.created_at)::date)::int
            ) AS days_since_last_sale
          FROM virtual_store_inventory v
          LEFT JOIN laporan_penjualan lp ON v.kode_item = lp.kode_item
            AND lp.tanggal >= CURRENT_DATE - INTERVAL '90 days'
          WHERE v.qty > 0
          ${storeFilterV}
          GROUP BY v.kode_item, v.nama_barang
          HAVING MAX(lp.tanggal) IS NULL
          ORDER BY SUM(v.qty) DESC
        `)),
        tagged('inventoryByStore', db.execute(sql`
          SELECT
            v.kode_gudang,
            s.nama_gudang,
            COUNT(DISTINCT v.kode_item) AS total_items,
            COALESCE(SUM(v.qty), 0) AS total_units
          FROM virtual_store_inventory v
          LEFT JOIN store s ON v.kode_gudang = s.kode_gudang
          WHERE v.qty > 0
          ${storeFilterV}
          GROUP BY v.kode_gudang, s.nama_gudang
          ORDER BY total_units DESC
        `)),
        tagged('stockAging', db.execute(sql`
          SELECT
            CASE
              WHEN created_at >= CURRENT_DATE - INTERVAL '30 days' THEN '0-30 days'
              WHEN created_at >= CURRENT_DATE - INTERVAL '60 days' THEN '31-60 days'
              WHEN created_at >= CURRENT_DATE - INTERVAL '90 days' THEN '61-90 days'
              ELSE '90+ days'
            END AS age_group,
            COUNT(*) AS count,
            COALESCE(SUM(qty), 0) AS total_qty
          FROM virtual_store_inventory
          WHERE qty > 0
          ${storeFilterNoAlias}
          GROUP BY 1
          ORDER BY
            CASE
              WHEN created_at >= CURRENT_DATE - INTERVAL '30 days' THEN 1
              WHEN created_at >= CURRENT_DATE - INTERVAL '60 days' THEN 2
              WHEN created_at >= CURRENT_DATE - INTERVAL '90 days' THEN 3
              ELSE 4
            END
        `))
      ]);

      res.json({
        totalItems: Number((totalItemsResult.rows[0] as any)?.total_items) || 0,
        totalUnits: Number((totalUnitsResult.rows[0] as any)?.total_units) || 0,
        lowStockItems: (lowStockResult.rows || []).map((row: any) => ({
          kodeItem: row.kode_item,
          namaBarang: row.nama_barang,
          totalQty: Number(row.total_qty) || 0,
          stores: row.stores || [],
        })),
        deadStock: (deadStockResult.rows || []).map((row: any) => ({
          kodeItem: row.kode_item,
          namaBarang: row.nama_barang,
          totalQty: Number(row.total_qty) || 0,
          daysSinceLastSale: Number(row.days_since_last_sale) || 0,
        })),
        inventoryByStore: (inventoryByStoreResult.rows || []).map((row: any) => ({
          kodeGudang: row.kode_gudang,
          namaGudang: row.nama_gudang,
          totalItems: Number(row.total_items) || 0,
          totalUnits: Number(row.total_units) || 0,
        })),
        stockAging: (stockAgingResult.rows || []).map((row: any) => ({
          ageGroup: row.age_group,
          count: Number(row.count) || 0,
          totalQty: Number(row.total_qty) || 0,
        })),
      });
    } catch (error) {
      console.error('Analytics inventory error:', error);
      res.status(500).json({ message: 'Failed to fetch inventory analytics' });
    }
  });

  app.get('/api/analytics/product-performance', authenticate, async (req, res) => {
    try {
      const scope = getStoreScope(req);
      const sf = scopeFilters(scope);

      // Audit finding C-05: replaced sql.raw + string interpolation with
      // parameterised drizzle sql template fragments. dateFilter is built from
      // a fixed set of fragments selected by an enum switch — no request data
      // crosses into the SQL string. storeFilter uses sql.join over parameterised
      // values from the auth scope.
      const period = (req.query.period as string) || 'thisMonth';
      let dateFilter = sql`AND tanggal >= date_trunc('month', CURRENT_DATE)`;
      switch (period) {
        case 'lastMonth':
          dateFilter = sql`AND tanggal >= date_trunc('month', CURRENT_DATE - interval '1 month') AND tanggal < date_trunc('month', CURRENT_DATE)`;
          break;
        case 'last3Months':
          dateFilter = sql`AND tanggal >= date_trunc('month', CURRENT_DATE - interval '3 months')`;
          break;
        case 'last6Months':
          dateFilter = sql`AND tanggal >= date_trunc('month', CURRENT_DATE - interval '6 months')`;
          break;
        case 'thisMonth':
        default:
          dateFilter = sql`AND tanggal >= date_trunc('month', CURRENT_DATE)`;
          break;
      }

      const storeFilterLp = !scope.allStores && scope.storeIds.length > 0
        ? sql`AND lp.kode_gudang IN (${sql.join(scope.storeIds.map(s => sql`${s}`), sql`, `)})`
        : sql``;
      const storeFilterFlat = !scope.allStores && scope.storeIds.length > 0
        ? sql`AND kode_gudang IN (${sql.join(scope.storeIds.map(s => sql`${s}`), sql`, `)})`
        : sql``;

      const productQuery = db.execute(sql`
        SELECT
          lp.kode_item,
          COALESCE(rs.nama_item, lp.kode_item) as nama_item,
          COALESCE(SUM(CAST(lp.disc_by_amount AS numeric)), 0) as total_revenue,
          COUNT(*) as sales_count,
          ROUND(COALESCE(AVG(CAST(lp.disc_by_amount AS numeric)), 0), 1) as avg_price
        FROM laporan_penjualan lp
        LEFT JOIN reference_sheet rs ON lp.kode_item = rs.kode_item
        WHERE 1=1 ${dateFilter} ${storeFilterLp}
        GROUP BY lp.kode_item, rs.nama_item
        HAVING COUNT(*) >= 1
        ORDER BY total_revenue DESC
      `);

      const totalRevenueQuery = db.execute(sql`
        SELECT COALESCE(SUM(CAST(disc_by_amount AS numeric)), 0) as total
        FROM laporan_penjualan
        WHERE 1=1 ${dateFilter} ${storeFilterFlat}
      `);

      const [productResult, totalResult] = await Promise.all([productQuery, totalRevenueQuery]);

      const products = productResult.rows as any[];
      const totalRevenue = Number((totalResult.rows as any[])[0]?.total) || 0;

      const productDetails = products.map((row: any) => ({
        kodeItem: row.kode_item,
        namaItem: row.nama_item,
        totalRevenue: Number(row.total_revenue) || 0,
        salesCount: Number(row.sales_count) || 0,
        avgPrice: Number(row.avg_price) || 0,
        revenueShare: totalRevenue > 0 ? Math.round(((Number(row.total_revenue) || 0) / totalRevenue * 100) * 10) / 10 : 0,
      }));

      const bestProducts = productDetails.slice(0, 10);
      const worstProducts = productDetails.slice(-10).reverse();

      res.json({ bestProducts, worstProducts, productDetails });
    } catch (error) {
      console.error('Analytics product-performance error:', error);
      res.status(500).json({ message: 'Failed to fetch product performance analytics' });
    }
  });

  app.get('/api/analytics/inventory-turnover', authenticate, async (req, res) => {
    try {
      const scope = getStoreScope(req);
      const sf = scopeFilters(scope);
      const storeFilter = sf.lp;
      const storeFilterInventoryWhere = sf.inventoryWhere;
      const storeFilterVsiWhere = sf.vsi;

      const [soldByProductResult, stockByProductResult, soldByStoreResult, stockByStoreResult] = await Promise.all([
        db.execute(sql`
          SELECT 
            lp.kode_item,
            COALESCE(rs.nama_item, lp.kode_item) as nama_item,
            SUM(lp.quantity) as sold_qty
          FROM laporan_penjualan lp
          LEFT JOIN reference_sheet rs ON lp.kode_item = rs.kode_item
          WHERE lp.tanggal >= CURRENT_DATE - interval '90 days'
          ${storeFilter}
          GROUP BY lp.kode_item, rs.nama_item
        `),
        db.execute(sql`
          SELECT 
            kode_item,
            SUM(qty) as current_stock
          FROM virtual_store_inventory
          ${storeFilterInventoryWhere}
          GROUP BY kode_item
        `),
        db.execute(sql`
          SELECT 
            lp.kode_gudang,
            COALESCE(s.nama_gudang, lp.kode_gudang) as nama_gudang,
            SUM(lp.quantity) as total_sold
          FROM laporan_penjualan lp
          LEFT JOIN store s ON lp.kode_gudang = s.kode_gudang
          WHERE lp.tanggal >= CURRENT_DATE - interval '90 days'
          ${storeFilter}
          GROUP BY lp.kode_gudang, s.nama_gudang
        `),
        db.execute(sql`
          SELECT 
            vsi.kode_gudang,
            COALESCE(s.nama_gudang, vsi.kode_gudang) as nama_gudang,
            SUM(vsi.qty) as total_stock
          FROM virtual_store_inventory vsi
          LEFT JOIN store s ON vsi.kode_gudang = s.kode_gudang
          ${storeFilterVsiWhere}
          GROUP BY vsi.kode_gudang, s.nama_gudang
        `),
      ]);

      const soldByProduct = soldByProductResult.rows as any[];
      const stockByProduct = stockByProductResult.rows as any[];
      const soldByStore = soldByStoreResult.rows as any[];
      const stockByStore = stockByStoreResult.rows as any[];

      const stockMap = new Map<string, number>();
      stockByProduct.forEach((row: any) => {
        stockMap.set(row.kode_item, Number(row.current_stock) || 0);
      });

      const byProduct = soldByProduct.map((row: any) => {
        const soldQty = Number(row.sold_qty) || 0;
        const currentStock = stockMap.get(row.kode_item) || 0;
        const turnoverRatio = currentStock > 0 ? Math.round((soldQty / currentStock) * 10) / 10 : 0;
        const daysOfInventory = turnoverRatio > 0 ? Math.round((90 / turnoverRatio) * 10) / 10 : 0;
        return {
          kodeItem: row.kode_item,
          namaItem: row.nama_item,
          soldQty,
          currentStock,
          turnoverRatio,
          daysOfInventory,
        };
      });

      const storeStockMap = new Map<string, { namaGudang: string; totalStock: number }>();
      stockByStore.forEach((row: any) => {
        storeStockMap.set(row.kode_gudang, {
          namaGudang: row.nama_gudang,
          totalStock: Number(row.total_stock) || 0,
        });
      });

      const byStore = soldByStore.map((row: any) => {
        const totalSold = Number(row.total_sold) || 0;
        const storeInfo = storeStockMap.get(row.kode_gudang);
        const totalStock = storeInfo?.totalStock || 0;
        const turnoverRatio = totalStock > 0 ? Math.round((totalSold / totalStock) * 10) / 10 : 0;
        return {
          kodeGudang: row.kode_gudang,
          namaGudang: row.nama_gudang,
          totalSold,
          totalStock,
          turnoverRatio,
        };
      });

      const totalSold = soldByProduct.reduce((sum: number, r: any) => sum + (Number(r.sold_qty) || 0), 0);
      const totalStock = stockByProduct.reduce((sum: number, r: any) => sum + (Number(r.current_stock) || 0), 0);
      const overallTurnover = totalStock > 0 ? Math.round((totalSold / totalStock) * 10) / 10 : 0;

      res.json({ overallTurnover, byProduct, byStore });
    } catch (error) {
      console.error('Analytics inventory-turnover error:', error);
      res.status(500).json({ message: 'Failed to fetch inventory turnover analytics' });
    }
  });

  app.get('/api/analytics/sales-growth', authenticate, async (req, res) => {
    try {
      const scope = getStoreScope(req);
      const sf = scopeFilters(scope);
      const storeFilterNoAlias = sf.noAlias;
      const storeFilterNoAliasWhere = sf.noAliasWhere;

      const [monthlyResult, paymentResult, dayOfWeekResult] = await Promise.all([
        db.execute(sql`
          SELECT 
            to_char(tanggal, 'YYYY-MM') as month,
            COALESCE(SUM(CAST(disc_by_amount AS numeric)), 0) as revenue,
            COUNT(*) as sales_count
          FROM laporan_penjualan
          WHERE tanggal >= date_trunc('month', CURRENT_DATE - interval '7 months')
          ${storeFilterNoAlias}
          GROUP BY to_char(tanggal, 'YYYY-MM')
          ORDER BY month ASC
        `),
        db.execute(sql`
          SELECT 
            COALESCE(payment_method, 'Unknown') as payment_method,
            COALESCE(SUM(CAST(disc_by_amount AS numeric)), 0) as total_revenue,
            COUNT(*) as sales_count
          FROM laporan_penjualan
          WHERE tanggal >= date_trunc('month', CURRENT_DATE)
          ${storeFilterNoAlias}
          GROUP BY payment_method
          ORDER BY total_revenue DESC
        `),
        db.execute(sql`
          SELECT 
            CAST(date_part('dow', tanggal) AS integer) as day_of_week,
            COUNT(*) as sales_count
          FROM laporan_penjualan
          ${storeFilterNoAliasWhere}
          GROUP BY date_part('dow', tanggal)
          ORDER BY day_of_week ASC
        `),
      ]);

      const monthlyRows = monthlyResult.rows as any[];
      const monthlyGrowth = monthlyRows.map((row: any, index: number) => {
        const prevRow = index > 0 ? monthlyRows[index - 1] : null;
        const revenue = Number(row.revenue) || 0;
        const salesCount = Number(row.sales_count) || 0;
        const prevRevenue = prevRow ? (Number(prevRow.revenue) || 0) : 0;
        const prevSalesCount = prevRow ? (Number(prevRow.sales_count) || 0) : 0;
        const revenueGrowth = prevRevenue > 0 ? Math.round(((revenue - prevRevenue) / prevRevenue * 100) * 10) / 10 : 0;
        const salesGrowth = prevSalesCount > 0 ? Math.round(((salesCount - prevSalesCount) / prevSalesCount * 100) * 10) / 10 : 0;
        return {
          month: row.month,
          revenue,
          salesCount,
          prevRevenue,
          prevSalesCount,
          revenueGrowth,
          salesGrowth,
        };
      }).slice(-6);

      const paymentRows = paymentResult.rows as any[];
      const totalPaymentRevenue = paymentRows.reduce((sum: number, r: any) => sum + (Number(r.total_revenue) || 0), 0);
      const paymentMethodBreakdown = paymentRows.map((row: any) => ({
        paymentMethod: row.payment_method,
        totalRevenue: Number(row.total_revenue) || 0,
        salesCount: Number(row.sales_count) || 0,
        percentage: totalPaymentRevenue > 0 ? Math.round(((Number(row.total_revenue) || 0) / totalPaymentRevenue * 100) * 10) / 10 : 0,
      }));

      const dayOfWeekRows = dayOfWeekResult.rows as any[];
      const hourlyPattern = dayOfWeekRows.map((row: any) => ({
        dayOfWeek: Number(row.day_of_week),
        salesCount: Number(row.sales_count) || 0,
      }));

      res.json({ monthlyGrowth, paymentMethodBreakdown, hourlyPattern });
    } catch (error) {
      console.error('Analytics sales-growth error:', error);
      res.status(500).json({ message: 'Failed to fetch sales growth analytics' });
    }
  });

  app.get('/api/analytics/forecast', authenticate, async (req, res) => {
    try {
      const scope = getStoreScope(req);
      const sf = scopeFilters(scope);
      const storeFilterNoAlias = sf.noAlias;

      // Get daily sales for last 90 days
      const dailySalesResult = await db.execute(sql`
        SELECT 
          tanggal::text as date,
          SUM(quantity) as units_sold,
          COALESCE(SUM(disc_by_amount), 0) as revenue
        FROM laporan_penjualan
        WHERE tanggal >= CURRENT_DATE - INTERVAL '90 days'
        ${storeFilterNoAlias}
        GROUP BY tanggal
        ORDER BY tanggal
      `);

      const dailySales = (dailySalesResult.rows as any[]).map((row: any) => ({
        date: row.date,
        unitsSold: Number(row.units_sold) || 0,
        revenue: Number(row.revenue) || 0,
      }));

      // Calculate 7-day and 30-day moving averages
      const last7Days = dailySales.slice(-7);
      const last30Days = dailySales.slice(-30);

      const avg7DayRevenue = last7Days.length > 0
        ? last7Days.reduce((sum, d) => sum + d.revenue, 0) / last7Days.length
        : 0;
      const avg30DayRevenue = last30Days.length > 0
        ? last30Days.reduce((sum, d) => sum + d.revenue, 0) / last30Days.length
        : 0;
      const avg7DayUnits = last7Days.length > 0
        ? last7Days.reduce((sum, d) => sum + d.unitsSold, 0) / last7Days.length
        : 0;
      const avg30DayUnits = last30Days.length > 0
        ? last30Days.reduce((sum, d) => sum + d.unitsSold, 0) / last30Days.length
        : 0;

      // Generate forecast for next 30 days using 7-day MA
      const forecast: Array<{ date: string; projectedRevenue: number; projectedUnits: number }> = [];
      const today = new Date();
      for (let i = 1; i <= 30; i++) {
        const forecastDate = new Date(today);
        forecastDate.setDate(today.getDate() + i);
        forecast.push({
          date: forecastDate.toISOString().split('T')[0],
          projectedRevenue: Math.round(avg7DayRevenue),
          projectedUnits: Math.round(avg7DayUnits),
        });
      }

      // Calculate trend (compare last 7 days avg to previous 7 days avg)
      const prev7Days = dailySales.slice(-14, -7);
      const prev7DayRevenue = prev7Days.length > 0
        ? prev7Days.reduce((sum, d) => sum + d.revenue, 0) / prev7Days.length
        : 0;
      const trendPercentage = prev7DayRevenue > 0
        ? Math.round(((avg7DayRevenue - prev7DayRevenue) / prev7DayRevenue) * 100 * 10) / 10
        : 0;

      // Monthly projections
      const projectedMonthlyRevenue = Math.round(avg7DayRevenue * 30);
      const projectedMonthlyUnits = Math.round(avg7DayUnits * 30);

      res.json({
        dailySales,
        movingAverages: {
          avg7DayRevenue: Math.round(avg7DayRevenue),
          avg30DayRevenue: Math.round(avg30DayRevenue),
          avg7DayUnits: Math.round(avg7DayUnits),
          avg30DayUnits: Math.round(avg30DayUnits),
        },
        forecast,
        trend: {
          percentage: trendPercentage,
          direction: trendPercentage >= 0 ? 'up' : 'down',
        },
        projections: {
          monthlyRevenue: projectedMonthlyRevenue,
          monthlyUnits: projectedMonthlyUnits,
        },
      });
    } catch (error) {
      console.error('Analytics forecast error:', error);
      res.status(500).json({ message: 'Failed to fetch forecast analytics' });
    }
  });

  app.get('/api/analytics/restock', authenticate, async (req, res) => {
    try {
      const scope = getStoreScope(req);
      const sf = scopeFilters(scope);
      const storeFilter = sf.lp;
      const storeFilterInventoryWhere = sf.inventoryWhere;

      const leadTimeDays = Number(req.query.leadTime) || 7;

      const [salesVelocityResult, currentStockResult] = await Promise.all([
        db.execute(sql`
          SELECT 
            lp.kode_item,
            COALESCE(rs.nama_item, lp.kode_item) as nama_item,
            rs.kelompok,
            SUM(lp.quantity) as total_sold,
            COUNT(DISTINCT lp.tanggal) as active_days,
            ROUND(SUM(lp.quantity)::numeric / GREATEST(COUNT(DISTINCT lp.tanggal), 1), 2) as daily_velocity
          FROM laporan_penjualan lp
          LEFT JOIN reference_sheet rs ON lp.kode_item = rs.kode_item
          WHERE lp.tanggal >= CURRENT_DATE - INTERVAL '30 days'
          ${storeFilter}
          GROUP BY lp.kode_item, rs.nama_item, rs.kelompok
        `),
        db.execute(sql`
          SELECT 
            kode_item,
            SUM(qty) as current_stock
          FROM virtual_store_inventory
          ${storeFilterInventoryWhere}
          GROUP BY kode_item
        `),
      ]);

      const salesVelocity = salesVelocityResult.rows as any[];
      const currentStock = currentStockResult.rows as any[];

      const stockMap = new Map<string, number>();
      currentStock.forEach((row: any) => {
        stockMap.set(row.kode_item, Number(row.current_stock) || 0);
      });

      const suggestions = salesVelocity.map((row: any) => {
        const velocity = Number(row.daily_velocity) || 0;
        const stock = stockMap.get(row.kode_item) || 0;
        const daysOfStock = velocity > 0 ? Math.round(stock / velocity) : stock > 0 ? 999 : 0;
        const restockQty = Math.max(0, Math.ceil(velocity * (leadTimeDays + 14) - stock));
        
        let urgency: 'critical' | 'warning' | 'normal' | 'overstocked';
        if (daysOfStock <= leadTimeDays) {
          urgency = 'critical';
        } else if (daysOfStock <= leadTimeDays * 2) {
          urgency = 'warning';
        } else if (daysOfStock > 90) {
          urgency = 'overstocked';
        } else {
          urgency = 'normal';
        }

        return {
          kodeItem: row.kode_item,
          namaItem: row.nama_item,
          kelompok: row.kelompok,
          totalSold30d: Number(row.total_sold) || 0,
          dailyVelocity: velocity,
          currentStock: stock,
          daysOfStock,
          restockQty,
          urgency,
        };
      }).sort((a, b) => a.daysOfStock - b.daysOfStock);

      const summary = {
        critical: suggestions.filter(s => s.urgency === 'critical').length,
        warning: suggestions.filter(s => s.urgency === 'warning').length,
        normal: suggestions.filter(s => s.urgency === 'normal').length,
        overstocked: suggestions.filter(s => s.urgency === 'overstocked').length,
        totalItems: suggestions.length,
      };

      res.json({ suggestions, summary, leadTimeDays });
    } catch (error) {
      console.error('Analytics restock error:', error);
      res.status(500).json({ message: 'Failed to fetch restock suggestions' });
    }
  });

  app.get('/api/analytics/abc', authenticate, async (req, res) => {
    try {
      const scope = getStoreScope(req);
      const sf = scopeFilters(scope);
      const storeFilter = sf.lp;
      const storeFilterWhere = sf.lpWhere;

      const period = (req.query.period as string) || '90d';
      const validPeriods: Record<string, number> = { '30d': 30, '90d': 90, '180d': 180 };
      const days = validPeriods[period] || 90;
      const isAll = period === 'all';

      const revenueResult = isAll
        ? await db.execute(sql`
            SELECT 
              lp.kode_item,
              COALESCE(rs.nama_item, lp.kode_item) as nama_item,
              rs.kelompok,
              COALESCE(SUM(lp.disc_by_amount), 0) as total_revenue,
              SUM(quantity) as units_sold
            FROM laporan_penjualan lp
            LEFT JOIN reference_sheet rs ON lp.kode_item = rs.kode_item
            ${storeFilterWhere}
            GROUP BY lp.kode_item, rs.nama_item, rs.kelompok
            ORDER BY total_revenue DESC
          `)
        : await db.execute(sql`
            SELECT 
              lp.kode_item,
              COALESCE(rs.nama_item, lp.kode_item) as nama_item,
              rs.kelompok,
              COALESCE(SUM(lp.disc_by_amount), 0) as total_revenue,
              SUM(quantity) as units_sold
            FROM laporan_penjualan lp
            LEFT JOIN reference_sheet rs ON lp.kode_item = rs.kode_item
            WHERE lp.tanggal >= CURRENT_DATE - (${days} || ' days')::interval
            ${storeFilter}
            GROUP BY lp.kode_item, rs.nama_item, rs.kelompok
            ORDER BY total_revenue DESC
          `);

      const items = (revenueResult.rows as any[]).map((row: any) => ({
        kodeItem: row.kode_item,
        namaItem: row.nama_item,
        kelompok: row.kelompok,
        totalRevenue: Number(row.total_revenue) || 0,
        unitsSold: Number(row.units_sold) || 0,
      }));

      const totalRevenue = items.reduce((sum, item) => sum + item.totalRevenue, 0);

      let cumulativeRevenue = 0;
      const classifiedItems = items.map(item => {
        cumulativeRevenue += item.totalRevenue;
        const cumulativePercentage = totalRevenue > 0 ? (cumulativeRevenue / totalRevenue) * 100 : 0;
        const revenueShare = totalRevenue > 0 ? (item.totalRevenue / totalRevenue) * 100 : 0;
        
        let classification: 'A' | 'B' | 'C';
        if (cumulativePercentage <= 80) {
          classification = 'A';
        } else if (cumulativePercentage <= 95) {
          classification = 'B';
        } else {
          classification = 'C';
        }

        return {
          ...item,
          revenueShare: Math.round(revenueShare * 100) / 100,
          cumulativePercentage: Math.round(cumulativePercentage * 100) / 100,
          classification,
        };
      });

      const distribution = {
        A: {
          count: classifiedItems.filter(i => i.classification === 'A').length,
          revenue: classifiedItems.filter(i => i.classification === 'A').reduce((s, i) => s + i.totalRevenue, 0),
          percentage: 0,
        },
        B: {
          count: classifiedItems.filter(i => i.classification === 'B').length,
          revenue: classifiedItems.filter(i => i.classification === 'B').reduce((s, i) => s + i.totalRevenue, 0),
          percentage: 0,
        },
        C: {
          count: classifiedItems.filter(i => i.classification === 'C').length,
          revenue: classifiedItems.filter(i => i.classification === 'C').reduce((s, i) => s + i.totalRevenue, 0),
          percentage: 0,
        },
      };

      distribution.A.percentage = totalRevenue > 0 ? Math.round((distribution.A.revenue / totalRevenue) * 100 * 10) / 10 : 0;
      distribution.B.percentage = totalRevenue > 0 ? Math.round((distribution.B.revenue / totalRevenue) * 100 * 10) / 10 : 0;
      distribution.C.percentage = totalRevenue > 0 ? Math.round((distribution.C.revenue / totalRevenue) * 100 * 10) / 10 : 0;

      res.json({
        items: classifiedItems,
        distribution,
        totalRevenue,
        totalItems: classifiedItems.length,
        period,
      });
    } catch (error) {
      console.error('Analytics ABC error:', error);
      res.status(500).json({ message: 'Failed to fetch ABC analysis' });
    }
  });

  // Financial Accountability analytics endpoint
  app.get('/api/analytics/financial', authenticate, async (req, res) => {
    try {
      const scope = getStoreScope(req);
      const sf = scopeFilters(scope);
      const storeFilter = sf.lp;
      const storeFilterSettlement = sf.st;

      const period = (req.query.period as string) || '30d';
      const days = period === '90d' ? 90 : period === '7d' ? 7 : 30;

      const grossSalesResult = await db.execute(sql`
        SELECT COALESCE(SUM(CAST(lp.disc_by_amount AS NUMERIC)), 0) as gross_sales,
               COUNT(DISTINCT lp.kode_gudang) as store_count,
               COUNT(*) as transaction_count
        FROM laporan_penjualan lp
        WHERE lp.tanggal >= CURRENT_DATE - (${days} || ' days')::interval
        ${storeFilter}
      `);

      const byCustomerResult = await db.execute(sql`
        SELECT COALESCE(s.store_type, 'Independent') as customer_name,
               COALESCE(s.margin, 0) as margin_percent,
               COALESCE(s.additional_fee, 0) as additional_fee_percent,
               COALESCE(SUM(CAST(lp.disc_by_amount AS NUMERIC)), 0) as gross_sales,
               COUNT(*) as transactions
        FROM laporan_penjualan lp
        INNER JOIN store s ON s.kode_gudang = lp.kode_gudang
        WHERE lp.tanggal >= CURRENT_DATE - (${days} || ' days')::interval
        ${storeFilter}
        GROUP BY s.store_type, s.margin, s.additional_fee
        ORDER BY gross_sales DESC
      `);

      const paymentsResult = await db.execute(sql`
        SELECT COALESCE(SUM(CAST(es.settlement_value AS NUMERIC)), 0) as total_payments
        FROM edc_settlement es
        INNER JOIN settlement st ON st.settlement_id = es.settlement_id
        WHERE es.tanggal >= CURRENT_DATE - (${days} || ' days')::interval
        ${storeFilterSettlement}
      `);

      const grossSales = Number((grossSalesResult.rows[0] as any).gross_sales) || 0;
      const totalPayments = Number((paymentsResult.rows[0] as any).total_payments) || 0;

      const customers = (byCustomerResult.rows as any[]).map(row => {
        const sales = Number(row.gross_sales) || 0;
        const marginPct = Number(row.margin_percent) || 0;
        const addFeePct = Number(row.additional_fee_percent) || 0;
        const marginAmount = sales * marginPct / 100;
        const afterMargin = sales - marginAmount;
        const additionalFeeAmount = afterMargin * addFeePct / 100;
        const nettReceivable = afterMargin - additionalFeeAmount;
        return {
          customerName: row.customer_name,
          grossSales: sales,
          marginPercent: marginPct,
          marginAmount,
          additionalFeePercent: addFeePct,
          additionalFeeAmount,
          nettReceivable,
          transactions: Number(row.transactions),
        };
      });

      const totalMargin = customers.reduce((s, c) => s + c.marginAmount, 0);
      const totalAdditionalFee = customers.reduce((s, c) => s + c.additionalFeeAmount, 0);
      const totalNettReceivable = customers.reduce((s, c) => s + c.nettReceivable, 0);
      const outstandingBalance = totalNettReceivable - totalPayments;

      res.json({
        period,
        grossSales,
        totalMargin,
        totalAdditionalFee,
        totalNettReceivable,
        totalPayments,
        outstandingBalance,
        storeCount: Number((grossSalesResult.rows[0] as any).store_count) || 0,
        transactionCount: Number((grossSalesResult.rows[0] as any).transaction_count) || 0,
        customers,
      });
    } catch (error) {
      console.error('Analytics financial error:', error);
      res.status(500).json({ message: 'Failed to fetch financial analytics' });
    }
  });

  // ===== RECEIVABLES MODULE =====

  // Monthly Summary: sales grouped by customer (store type) → store → month
  app.get('/api/receivables/summary', authenticate, async (req, res) => {
    try {
      const startDate = req.query.startDate as string || '';
      const endDate = req.query.endDate as string || '';

      const dateCondition = (startDate && endDate)
        ? sql`lp.tanggal >= ${startDate} AND lp.tanggal <= ${endDate}`
        : sql`lp.tanggal >= date_trunc('month', CURRENT_DATE - INTERVAL '5 months')::date`;

      const scope = getStoreScope(req);
      const storeFilter = !scope.allStores ? sql`AND lp.kode_gudang = ANY(${scope.storeIds}::text[])` : sql``;

      const result = await db.execute(sql`
        SELECT 
          COALESCE(s.store_type, 'Independent') as customer,
          COALESCE(s.margin, 0) as margin_percent,
          COALESCE(s.additional_fee, 0) as additional_fee_percent,
          lp.kode_gudang,
          COALESCE(s.nama_gudang, lp.kode_gudang) as nama_gudang,
          to_char(date_trunc('month', lp.tanggal::timestamp), 'YYYY-MM') as month,
          COUNT(*) as tx_count,
          COALESCE(SUM(lp.disc_by_amount::numeric), 0) as gross_sales
        FROM laporan_penjualan lp
        LEFT JOIN store s ON lp.kode_gudang = s.kode_gudang
        WHERE ${dateCondition} ${storeFilter}
        GROUP BY s.store_type, s.margin, s.additional_fee, lp.kode_gudang, s.nama_gudang, month
        ORDER BY customer, nama_gudang, month
      `);

      const months = new Set<string>();
      const customerMap = new Map<string, {
        customer: string;
        marginPercent: number;
        additionalFeePercent: number;
        stores: Map<string, { kodeGudang: string; namaGudang: string; months: Record<string, number>; total: number }>;
        total: number;
      }>();

      for (const row of result.rows as any[]) {
        const cust = row.customer as string;
        const month = row.month as string;
        const gross = Number(row.gross_sales) || 0;
        const marginPct = Number(row.margin_percent) || 0;
        const addFeePct = Number(row.additional_fee_percent) || 0;
        months.add(month);

        if (!customerMap.has(cust)) {
          customerMap.set(cust, { customer: cust, marginPercent: marginPct, additionalFeePercent: addFeePct, stores: new Map(), total: 0 });
        }
        const custGroup = customerMap.get(cust)!;
        custGroup.total += gross;

        const storeKey = row.kode_gudang as string;
        if (!custGroup.stores.has(storeKey)) {
          custGroup.stores.set(storeKey, { kodeGudang: storeKey, namaGudang: row.nama_gudang, months: {}, total: 0 });
        }
        const storeEntry = custGroup.stores.get(storeKey)!;
        storeEntry.months[month] = (storeEntry.months[month] || 0) + gross;
        storeEntry.total += gross;
      }

      const sortedMonths = Array.from(months).sort();
      const customers = Array.from(customerMap.values())
        .sort((a, b) => b.total - a.total)
        .map(c => {
          const marginAmount = Math.round(c.total * c.marginPercent / 100);
          const afterMargin = c.total - marginAmount;
          const additionalFeeAmount = Math.round(afterMargin * c.additionalFeePercent / 100);
          const nettSales = afterMargin - additionalFeeAmount;
          return {
            customer: c.customer,
            marginPercent: c.marginPercent,
            additionalFeePercent: c.additionalFeePercent,
            stores: Array.from(c.stores.values()).sort((a, b) => b.total - a.total),
            total: c.total,
            marginAmount,
            additionalFeeAmount,
            nettSales,
          };
        });

      const grandTotal = customers.reduce((s, c) => s + c.total, 0);
      const grandMargin = customers.reduce((s, c) => s + c.marginAmount, 0);
      const grandAdditionalFee = customers.reduce((s, c) => s + c.additionalFeeAmount, 0);

      res.json({
        customers,
        months: sortedMonths,
        grandTotals: { grossSales: grandTotal, totalMargin: grandMargin, totalAdditionalFee: grandAdditionalFee, nettSales: grandTotal - grandMargin - grandAdditionalFee },
      });
    } catch (error) {
      console.error('Receivables summary error:', error);
      res.status(500).json({ message: 'Failed to fetch receivables summary' });
    }
  });

  // Kartu Piutang (Ledger): transaction-level debit/credit with running balance per customer
  app.get('/api/receivables/ledger/:customer', authenticate, async (req, res) => {
    try {
      const { customer } = req.params;
      const startDate = req.query.startDate as string || '';
      const endDate = req.query.endDate as string || '';

      const isIndependent = customer === 'Independent';
      const storeCondition = isIndependent
        ? sql`(s.store_type IS NULL OR LOWER(s.store_type) = 'independent')`
        : sql`s.store_type = ${customer}`;

      const dateCondition = (startDate && endDate)
        ? sql`AND lp.tanggal >= ${startDate} AND lp.tanggal <= ${endDate}`
        : sql``;

      const dateConditionSettlement = (startDate && endDate)
        ? sql`AND se.tanggal >= ${startDate} AND se.tanggal <= ${endDate}`
        : sql``;

      // Get margin and additional fee for this customer from stores directly
      const marginResult = await db.execute(sql`
        SELECT COALESCE(s.margin, 0) as margin, COALESCE(s.additional_fee, 0) as additional_fee
        FROM store s
        WHERE ${isIndependent
          ? sql`(s.store_type IS NULL OR LOWER(s.store_type) = 'independent')`
          : sql`s.store_type = ${customer}`}
        LIMIT 1
      `);
      const marginPercent = marginResult.rows.length > 0 ? Number((marginResult.rows[0] as any).margin) || 0 : 0;
      const additionalFeePercent = marginResult.rows.length > 0 ? Number((marginResult.rows[0] as any).additional_fee) || 0 : 0;

      // Sales = DEBIT (money owed to us by department stores)
      const salesResult = await db.execute(sql`
        SELECT 
          lp.penjualan_id as ref_id,
          lp.tanggal as date,
          'Sale' as type,
          CONCAT('INV-', lp.penjualan_id) as invoice_no,
          lp.kode_gudang,
          COALESCE(s.nama_gudang, lp.kode_gudang) as nama_gudang,
          lp.kode_item,
          COALESCE(r.nama_item, '') as nama_item,
          COALESCE(lp.disc_by_amount::numeric, 0) as amount,
          COALESCE(lp.payment_method, '') as payment_method,
          CONCAT(COALESCE(r.nama_item, lp.kode_item), ' - ', COALESCE(s.nama_gudang, lp.kode_gudang)) as description
        FROM laporan_penjualan lp
        LEFT JOIN store s ON lp.kode_gudang = s.kode_gudang
        LEFT JOIN reference_sheet r ON lp.kode_item = r.kode_item
        WHERE ${storeCondition} ${dateCondition}
        ORDER BY lp.tanggal ASC, lp.penjualan_id ASC
      `);

      // Settlements = CREDIT (payments received from department stores)
      const settlementResult = await db.execute(sql`
        SELECT 
          se.settlement_id as ref_id,
          se.tanggal as date,
          'Payment' as type,
          CONCAT('RCV-', se.settlement_id) as invoice_no,
          se.kode_gudang,
          COALESCE(s.nama_gudang, se.kode_gudang) as nama_gudang,
          '' as kode_item,
          '' as nama_item,
          COALESCE(se.cash_akhir::numeric, 0) as amount,
          'Settlement' as payment_method,
          CONCAT('Settlement - ', COALESCE(s.nama_gudang, se.kode_gudang)) as description
        FROM settlement se
        LEFT JOIN store s ON se.kode_gudang = s.kode_gudang
        WHERE ${storeCondition} ${dateConditionSettlement}
        ORDER BY se.tanggal ASC, se.settlement_id ASC
      `);

      // EDC Settlements = also CREDIT
      const edcResult = await db.execute(sql`
        SELECT 
          es.edcsettlement_id as ref_id,
          es.tanggal as date,
          'EDC Payment' as type,
          CONCAT('EDC-', es.edcsettlement_id) as invoice_no,
          COALESCE(s.kode_gudang, '') as kode_gudang,
          COALESCE(es.nama_gudang, '') as nama_gudang,
          '' as kode_item,
          '' as nama_item,
          COALESCE(es.settlement_value::numeric, 0) as amount,
          COALESCE(es.merchant_name, 'EDC') as payment_method,
          CONCAT('EDC Payment - ', COALESCE(es.merchant_name, ''), ' - ', COALESCE(es.nama_gudang, '')) as description
        FROM edc_settlement es
        LEFT JOIN settlement se ON es.settlement_id = se.settlement_id
        LEFT JOIN store s ON se.kode_gudang = s.kode_gudang
        WHERE ${storeCondition} ${dateConditionSettlement}
        ORDER BY es.tanggal ASC, es.edcsettlement_id ASC
      `);

      // Merge all transactions chronologically
      interface LedgerEntry {
        date: string;
        type: string;
        invoiceNo: string;
        kodeGudang: string;
        namaGudang: string;
        kodeItem: string;
        namaItem: string;
        description: string;
        debit: number;
        credit: number;
        saldo: number;
        paymentMethod: string;
      }

      const entries: LedgerEntry[] = [];

      for (const row of salesResult.rows as any[]) {
        entries.push({
          date: row.date,
          type: row.type,
          invoiceNo: row.invoice_no,
          kodeGudang: row.kode_gudang,
          namaGudang: row.nama_gudang,
          kodeItem: row.kode_item || '',
          namaItem: row.nama_item || '',
          description: row.description || '',
          debit: Number(row.amount) || 0,
          credit: 0,
          saldo: 0,
          paymentMethod: row.payment_method || '',
        });
      }

      for (const row of settlementResult.rows as any[]) {
        entries.push({
          date: row.date,
          type: row.type,
          invoiceNo: row.invoice_no,
          kodeGudang: row.kode_gudang,
          namaGudang: row.nama_gudang,
          kodeItem: '',
          namaItem: '',
          description: row.description || '',
          debit: 0,
          credit: Number(row.amount) || 0,
          saldo: 0,
          paymentMethod: row.payment_method || '',
        });
      }

      for (const row of edcResult.rows as any[]) {
        entries.push({
          date: row.date,
          type: row.type,
          invoiceNo: row.invoice_no,
          kodeGudang: row.kode_gudang || '',
          namaGudang: row.nama_gudang || '',
          kodeItem: '',
          namaItem: '',
          description: row.description || '',
          debit: 0,
          credit: Number(row.amount) || 0,
          saldo: 0,
          paymentMethod: row.payment_method || '',
        });
      }

      // Sort chronologically
      entries.sort((a, b) => {
        const dateComp = (a.date || '').localeCompare(b.date || '');
        if (dateComp !== 0) return dateComp;
        if (a.type === 'Sale' && b.type !== 'Sale') return -1;
        if (a.type !== 'Sale' && b.type === 'Sale') return 1;
        return 0;
      });

      // Calculate running balance
      let runningBalance = 0;
      let totalDebit = 0;
      let totalCredit = 0;
      for (const entry of entries) {
        runningBalance += entry.debit - entry.credit;
        entry.saldo = runningBalance;
        totalDebit += entry.debit;
        totalCredit += entry.credit;
      }

      const marginAmount = Math.round(totalDebit * marginPercent / 100);
      const afterMargin = totalDebit - marginAmount;
      const additionalFeeAmount = Math.round(afterMargin * additionalFeePercent / 100);
      const nettReceivable = afterMargin - additionalFeeAmount - totalCredit;

      res.json({
        customer,
        marginPercent,
        additionalFeePercent,
        entries,
        totals: {
          totalDebit,
          totalCredit,
          endingBalance: runningBalance,
          marginAmount,
          additionalFeeAmount,
          nettReceivable,
        },
        startDate: startDate || null,
        endDate: endDate || null,
      });
    } catch (error) {
      console.error('Receivables ledger error:', error);
      res.status(500).json({ message: 'Failed to fetch receivable ledger' });
    }
  });

  // Get list of customers (store types) for dropdown
  app.get('/api/receivables/customers', authenticate, async (req, res) => {
    try {
      const result = await db.execute(sql`
        SELECT DISTINCT 
          COALESCE(s.store_type, 'Independent') as customer,
          COALESCE(s.margin, 0) as margin_percent,
          COALESCE(s.additional_fee, 0) as additional_fee_percent
        FROM store s
        ORDER BY customer
      `);
      const customers = (result.rows as any[]).map((r: any) => ({
        name: r.customer,
        marginPercent: Number(r.margin_percent) || 0,
        additionalFeePercent: Number(r.additional_fee_percent) || 0,
      }));
      res.json(customers);
    } catch (error) {
      console.error('Receivables customers error:', error);
      res.status(500).json({ message: 'Failed to fetch customers' });
    }
  });

  // Piutang Statements endpoints
  app.get('/api/piutang-statements', authenticate, async (req, res) => {
    try {
      const { year, month, status } = req.query;
      const reqYear = Number(year) || new Date().getFullYear();
      const reqMonth = Number(month) || (new Date().getMonth() + 1);
      
      // Audit finding L-02: compose with parameterised fragments instead of
      // nested sql template literals.
      const statusFilter = (status && status !== 'all')
        ? sql`AND status = ${String(status)}`
        : sql``;
      const result = await db.execute(sql`
        SELECT * FROM piutang_statements
        WHERE year = ${reqYear} AND month = ${reqMonth}
        ${statusFilter}
        ORDER BY customer_name ASC
      `);
      res.json(result.rows);
    } catch (error) {
      console.error('Piutang statements list error:', error);
      res.status(500).json({ message: 'Failed to fetch piutang statements' });
    }
  });

  app.get('/api/piutang-statements/:id', authenticate, async (req, res) => {
    try {
      const { id } = req.params;
      const result = await db.execute(sql`SELECT * FROM piutang_statements WHERE statement_id = ${Number(id)}`);
      if (result.rows.length === 0) return res.status(404).json({ message: 'Statement not found' });
      res.json(result.rows[0]);
    } catch (error) {
      console.error('Piutang statement detail error:', error);
      res.status(500).json({ message: 'Failed to fetch piutang statement' });
    }
  });

  app.post('/api/piutang-statements/generate', authenticate, checkRole(['System Administrator', 'Finance']), async (req, res) => {
    try {
      const { month, year, forceRegenerate } = req.body;
      if (!month || !year) return res.status(400).json({ message: 'Month and year are required' });

      const reqMonth = Number(month);
      const reqYear = Number(year);
      const monthStart = `${reqYear}-${String(reqMonth).padStart(2, '0')}-01`;
      const monthEnd = reqMonth === 12
        ? `${reqYear + 1}-01-01`
        : `${reqYear}-${String(reqMonth + 1).padStart(2, '0')}-01`;

      if (forceRegenerate) {
        await db.execute(sql`DELETE FROM piutang_statements WHERE month = ${reqMonth} AND year = ${reqYear}`);
      }

      const customersResult = await db.execute(sql`
        SELECT DISTINCT
          CASE WHEN s.store_type IS NULL OR TRIM(s.store_type) = '' THEN 'Independent' ELSE s.store_type END as customer_name,
          COALESCE(s.margin, 0) as margin_percent,
          COALESCE(s.additional_fee, 0) as additional_fee_percent
        FROM store s
        INNER JOIN laporan_penjualan lp ON s.kode_gudang = lp.kode_gudang
        WHERE lp.tanggal::date >= ${monthStart}::date AND lp.tanggal::date < ${monthEnd}::date
        ORDER BY customer_name
      `);
      
      const generated: string[] = [];
      for (const customer of customersResult.rows as any[]) {
        const custName = customer.customer_name;
        const existing = await db.execute(sql`
          SELECT statement_id FROM piutang_statements 
          WHERE customer_name = ${custName} AND month = ${reqMonth} AND year = ${reqYear}
        `);
        if (existing.rows.length > 0) continue;

        const isIndependent = custName === 'Independent';
        const storeCondition = isIndependent
          ? sql`(s.store_type IS NULL OR TRIM(s.store_type) = '' OR LOWER(s.store_type) = 'independent')`
          : sql`s.store_type = ${custName}`;

        const salesResult = await db.execute(sql`
          SELECT 
            lp.tanggal as date,
            CONCAT('INV-', lp.penjualan_id) as invoice_no,
            CONCAT(COALESCE(r.nama_item, lp.kode_item), ' - ', COALESCE(s.nama_gudang, lp.kode_gudang)) as description,
            COALESCE(lp.disc_by_amount::numeric, 0) as amount
          FROM laporan_penjualan lp
          LEFT JOIN store s ON lp.kode_gudang = s.kode_gudang
          LEFT JOIN reference_sheet r ON lp.kode_item = r.kode_item
          WHERE ${storeCondition}
            AND lp.tanggal::date >= ${monthStart}::date AND lp.tanggal::date < ${monthEnd}::date
          ORDER BY lp.tanggal ASC, lp.penjualan_id ASC
        `);

        const edcResult = await db.execute(sql`
          SELECT 
            es.tanggal as date,
            CONCAT('EDC-', es.edcsettlement_id) as invoice_no,
            CONCAT('EDC Payment - ', COALESCE(es.merchant_name, ''), ' - ', COALESCE(es.nama_gudang, '')) as description,
            COALESCE(es.settlement_value::numeric, 0) as amount
          FROM edc_settlement es
          LEFT JOIN settlement se ON es.settlement_id = se.settlement_id
          LEFT JOIN store s ON se.kode_gudang = s.kode_gudang
          WHERE ${storeCondition}
            AND es.tanggal::date >= ${monthStart}::date AND es.tanggal::date < ${monthEnd}::date
          ORDER BY es.tanggal ASC
        `);

        const entries: any[] = [];
        let runningBalance = 0;
        let totalDebit = 0;
        let totalCredit = 0;

        const allRows: any[] = [];
        for (const row of salesResult.rows as any[]) {
          allRows.push({ date: row.date, invoiceNo: row.invoice_no, description: row.description, debit: Number(row.amount) || 0, credit: 0, type: 'Sale' });
        }
        for (const row of edcResult.rows as any[]) {
          allRows.push({ date: row.date, invoiceNo: row.invoice_no, description: row.description, debit: 0, credit: Number(row.amount) || 0, type: 'Payment' });
        }
        allRows.sort((a, b) => (a.date || '').localeCompare(b.date || ''));

        for (const row of allRows) {
          runningBalance += row.debit - row.credit;
          totalDebit += row.debit;
          totalCredit += row.credit;
          const dateStr = row.date ? new Date(row.date).toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
          entries.push({
            date: dateStr,
            type: row.type,
            invoice_no: row.invoiceNo,
            description: row.description,
            debit: row.debit,
            credit: row.credit,
            balance: runningBalance,
          });
        }

        const balance = totalDebit - totalCredit;
        const marginPct = Number(customer.margin_percent) || 0;
        const addFeePct = Number(customer.additional_fee_percent) || 0;
        const marginAmount = totalDebit * (marginPct / 100);
        const afterMargin = totalDebit - marginAmount;
        const addFeeAmount = afterMargin * (addFeePct / 100);
        const nettReceivable = afterMargin - addFeeAmount - totalCredit;

        await db.execute(sql`
          INSERT INTO piutang_statements (customer_name, month, year, status, total_debit, total_credit, balance, margin_percent, additional_fee_percent, nett_receivable, entries_snapshot)
          VALUES (${custName}, ${reqMonth}, ${reqYear}, 'pending', ${totalDebit}, ${totalCredit}, ${balance}, ${marginPct}, ${addFeePct}, ${nettReceivable}, ${JSON.stringify(entries)})
        `);
        generated.push(custName);
      }
      
      res.json({ message: `Generated ${generated.length} statements`, customers: generated, count: generated.length });
    } catch (error) {
      console.error('Piutang statement generation error:', error);
      res.status(500).json({ message: 'Failed to generate piutang statements' });
    }
  });

  app.patch('/api/piutang-statements/:id/approve', authenticate, checkRole(['System Administrator', 'Finance']), async (req, res) => {
    try {
      const { id } = req.params;
      const user = (req as any).user;
      await db.execute(sql`
        UPDATE piutang_statements 
        SET status = 'approved', approved_by = ${user?.username || user?.name || 'System'}, approved_at = NOW(), updated_at = NOW()
        WHERE statement_id = ${Number(id)}
      `);
      const result = await db.execute(sql`SELECT * FROM piutang_statements WHERE statement_id = ${Number(id)}`);
      res.json(result.rows[0]);
    } catch (error) {
      console.error('Piutang statement approval error:', error);
      res.status(500).json({ message: 'Failed to approve piutang statement' });
    }
  });

  app.delete('/api/piutang-statements/:id', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { id } = req.params;
      await db.execute(sql`DELETE FROM piutang_statements WHERE statement_id = ${Number(id)}`);
      res.json({ success: true });
    } catch (error) {
      console.error('Piutang statement deletion error:', error);
      res.status(500).json({ message: 'Failed to delete piutang statement' });
    }
  });

  // ========================
  // HR Letters (Surat) CRUD
  // ========================

  app.get('/api/hr-letters', authenticate, async (req: any, res) => {
    try {
      const { type, status, recipientNik } = req.query;
      const userRole = req.auth?.role || req.auth?.jabatan;
      const userNik = req.auth?.sub;
      const userPerms = req.auth?.perms || [];
      const isAdmin = userPerms.includes('admin:all') || userPerms.includes('hr_letters:create');

      const filters: any = {};
      if (type) filters.letterType = type;
      if (status) filters.status = status;

      if (!isAdmin) {
        filters.recipientNik = userNik;
        filters.statusIn = ['issued', 'acknowledged'];
      } else if (recipientNik) {
        filters.recipientNik = recipientNik;
      }

      const letters = await storage.getHrLetters(filters);
      res.json(letters);
    } catch (error: any) {
      console.error("Error fetching HR letters:", error);
      res.status(500).json({ message: error.message });
    }
  });

  app.get('/api/hr-letters/unread-count', authenticate, async (req: any, res) => {
    try {
      const userNik = req.auth?.sub;
      if (!userNik) return res.json({ count: 0 });
      const letters = await storage.getHrLetters({ recipientNik: userNik, status: 'issued' });
      res.json({ count: letters.length });
    } catch (error: any) {
      res.json({ count: 0 });
    }
  });

  app.get('/api/notifications', authenticate, async (req: any, res) => {
    try {
      const userNik = req.auth?.sub;
      if (!userNik) return res.json({ notifications: [], unreadCount: 0 });

      const issuedLetters = await storage.getHrLetters({ recipientNik: userNik, status: 'issued' });
      const acknowledgedLetters = await storage.getHrLetters({ recipientNik: userNik, status: 'acknowledged' });
      const letterNotifs = [...issuedLetters, ...acknowledgedLetters].map((l: any) => ({
        id: `hr-${l.letterId}`,
        type: 'hr_letter',
        title: LETTER_TYPE_MAP_SERVER[l.letterType] || l.letterType,
        message: l.subject || `Letter from ${l.issuedByName || 'HRD'}`,
        isRead: l.status === 'acknowledged',
        date: l.issuedDate || l.createdAt,
        letterNumber: l.letterNumber,
        issuedBy: l.issuedByName || l.issuedBy,
        referenceId: null,
        referenceType: 'hr_letter',
      }));

      const systemNotifs = await storage.getNotificationsByUser(userNik);
      const sysNotifItems = systemNotifs.map((n: any) => ({
        id: `notif-${n.id}`,
        notifId: n.id,
        type: n.type,
        title: n.title,
        message: n.message,
        isRead: n.isRead,
        date: n.createdAt,
        referenceId: n.referenceId,
        referenceType: n.referenceType,
      }));

      const allNotifs = [...letterNotifs, ...sysNotifItems]
        .sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime())
        .slice(0, 50);

      const unreadCount = issuedLetters.length + systemNotifs.filter((n: any) => !n.isRead).length;
      res.json({ notifications: allNotifs, unreadCount });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.patch('/api/notifications/:id/read', authenticate, async (req: any, res) => {
    try {
      const userNik = req.auth?.sub;
      const id = parseInt(req.params.id);
      if (!userNik || isNaN(id)) return res.status(400).json({ message: 'Invalid request' });
      await storage.markNotificationRead(id, userNik);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.patch('/api/notifications/read-all', authenticate, async (req: any, res) => {
    try {
      const userNik = req.auth?.sub;
      if (!userNik) return res.status(400).json({ message: 'Invalid request' });
      await storage.markAllNotificationsRead(userNik);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get('/api/hr-letters/next-number', authenticate, async (req: any, res) => {
    try {
      const now = new Date();
      const number = await storage.getNextLetterNumber(now.getFullYear(), now.getMonth() + 1);
      res.json({ letterNumber: number });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get('/api/hr-letters/:id', authenticate, async (req: any, res) => {
    try {
      const letterId = parseInt(req.params.id);
      const letter = await storage.getHrLetterById(letterId);
      if (!letter) return res.status(404).json({ message: "Letter not found" });

      const userPerms = req.auth?.perms || [];
      const isAdmin = userPerms.includes('admin:all') || userPerms.includes('hr_letters:create');
      const userNik = req.auth?.sub;

      if (!isAdmin && letter.recipientNik !== userNik) {
        return res.status(403).json({ message: "Access denied" });
      }

      res.json(letter);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post('/api/hr-letters', authenticate, checkRole(['System Administrator', 'HRD']), async (req: any, res) => {
    try {
      const data = req.body;

      if (!data.letterType || !data.recipientName || !data.letterNumber) {
        return res.status(400).json({ message: "Letter type, recipient name, and letter number are required" });
      }

      // Manual-test bug #3 (CAUSE A): some UIs send only recipientName. Without
      // recipientNik on the row, the merged /api/notifications endpoint can't
      // count the letter for the recipient's bell. Resolve it server-side from
      // nama_lengkap when the client omitted it.
      if (!data.recipientNik && data.recipientName) {
        try {
          const lookup = await db.execute(
            sql`SELECT nik FROM staff WHERE nama_lengkap = ${data.recipientName} LIMIT 1`
          );
          if (lookup.rows.length > 0) {
            data.recipientNik = (lookup.rows[0] as any).nik;
          }
        } catch (e) {
          console.error('Failed to resolve recipientNik from recipientName:', e);
        }
      }

      data.issuedBy = req.auth?.sub;
      data.issuedByName = req.auth?.name || req.auth?.email;
      data.status = 'draft';

      const letter = await storage.createHrLetter(data);
      res.status(201).json(letter);
    } catch (error: any) {
      console.error("Error creating HR letter:", error);
      res.status(500).json({ message: error.message });
    }
  });

  app.post('/api/hr-letters/batch', authenticate, checkRole(['System Administrator', 'HRD']), async (req: any, res) => {
    try {
      const { recipients, letterType, brand, subject, body, effectiveDate, endDate, reason } = req.body;

      if (!letterType || !recipients || !Array.isArray(recipients) || recipients.length === 0) {
        return res.status(400).json({ message: "Letter type and at least one recipient are required" });
      }

      const now = new Date();
      const year = now.getFullYear();
      const month = now.getMonth() + 1;
      const monthRoman = ['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII'][month - 1];

      const [countResult] = await db.select({ count: sql<number>`count(*)` }).from(hrLetters)
        .where(sql`EXTRACT(YEAR FROM created_at) = ${year} AND EXTRACT(MONTH FROM created_at) = ${month}`);
      let nextNum = (Number(countResult?.count) || 0) + 1;

      const created: any[] = [];
      for (const recipient of recipients) {
        const letterNumber = `${String(nextNum).padStart(3, '0')}/HRD-EXT/${monthRoman}/${year}`;
        nextNum++;

        const letterData: any = {
          letterNumber,
          letterType,
          recipientNik: recipient.recipientNik,
          recipientName: recipient.recipientName,
          recipientPosition: recipient.recipientPosition || null,
          recipientCounter: recipient.recipientCounter || null,
          brand: brand || 'RISE BED ACCESSORIES',
          subject: subject || null,
          body: body || null,
          effectiveDate: effectiveDate || null,
          endDate: endDate || null,
          reason: reason || null,
          status: 'draft',
          issuedBy: req.auth?.sub,
          issuedByName: req.auth?.name || req.auth?.email,
        };

        const letter = await storage.createHrLetter(letterData);
        created.push(letter);
      }

      res.status(201).json({ created: created.length, letters: created });
    } catch (error: any) {
      console.error("Error batch creating HR letters:", error);
      res.status(500).json({ message: error.message });
    }
  });

  app.patch('/api/hr-letters/:id', authenticate, checkRole(['System Administrator', 'HRD']), async (req: any, res) => {
    try {
      const letterId = parseInt(req.params.id);
      const existing = await storage.getHrLetterById(letterId);
      if (!existing) return res.status(404).json({ message: "Letter not found" });

      if (existing.status !== 'draft') {
        return res.status(400).json({ message: "Only draft letters can be edited" });
      }

      const { status, issuedBy, issuedByName, ...updateData } = req.body;
      const letter = await storage.updateHrLetter(letterId, updateData);
      res.json(letter);
    } catch (error: any) {
      console.error("Error updating HR letter:", error);
      res.status(500).json({ message: error.message });
    }
  });

  app.patch('/api/hr-letters/:id/issue', authenticate, checkRole(['System Administrator', 'HRD']), async (req: any, res) => {
    try {
      const letterId = parseInt(req.params.id);
      const { issuerSignature } = req.body;
      // Audit finding C-06: validate signature image format.
      const issuerCheck = validateImageDataUrl(issuerSignature, 1 * 1024 * 1024);
      if (!issuerCheck.ok) {
        return res.status(400).json({ message: `Issuer signature is required as a data:image/(png|jpeg|webp);base64 URL. ${issuerCheck.reason || ''}`.trim() });
      }
      const existing = await storage.getHrLetterById(letterId);
      if (!existing) return res.status(404).json({ message: "Letter not found" });

      if (existing.status !== 'draft') {
        return res.status(400).json({ message: "Only draft letters can be issued" });
      }

      await db.execute(sql`UPDATE hr_letters SET issuer_signature = ${issuerSignature}, status = 'issued', issued_date = ${new Date().toISOString().split('T')[0]} WHERE letter_id = ${letterId}`);

      // Manual-test bug #3 (CAUSE B): mirror the transfer-creation flow and
      // notify the recipient that a new letter is awaiting acknowledgement.
      // Failures here must not block the issue itself — the letter row is the
      // source of truth, the bell is just convenience.
      if (existing.recipientNik) {
        try {
          await storage.createNotification({
            recipientNik: existing.recipientNik,
            type: 'hr_letter_issued',
            title: 'New HR letter: ' + (existing.letterNumber || ''),
            message: existing.subject || existing.body?.slice(0, 100) || 'You have a new HR letter',
            referenceId: String(letterId),
            referenceType: 'hr_letter',
          });
        } catch (e) {
          console.error('Failed to create HR-letter notification:', e);
        }
      }

      const updated = await storage.getHrLetterById(letterId);
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.patch('/api/hr-letters/:id/acknowledge', authenticate, async (req: any, res) => {
    try {
      const letterId = parseInt(req.params.id);
      const { recipientSignature } = req.body;
      // Audit finding C-06: validate signature image format.
      const recipientCheck = validateImageDataUrl(recipientSignature, 1 * 1024 * 1024);
      if (!recipientCheck.ok) {
        return res.status(400).json({ message: `Recipient signature is required as a data:image/(png|jpeg|webp);base64 URL. ${recipientCheck.reason || ''}`.trim() });
      }
      const existing = await storage.getHrLetterById(letterId);
      if (!existing) return res.status(404).json({ message: "Letter not found" });

      if (existing.status !== 'issued') {
        return res.status(400).json({ message: "Only issued letters can be acknowledged" });
      }

      const userNik = req.auth?.sub;
      if (existing.recipientNik !== userNik) {
        return res.status(403).json({ message: "Only the recipient can acknowledge this letter" });
      }

      await db.execute(sql`UPDATE hr_letters SET recipient_signature = ${recipientSignature}, status = 'acknowledged', acknowledged_at = NOW() WHERE letter_id = ${letterId}`);

      // Manual-test bug #3 verification step 4: notify the HRD who issued the
      // letter that the recipient has acknowledged it. Same fail-soft pattern
      // as the /issue handler — never block the acknowledgement on a
      // notification failure.
      if (existing.issuedBy) {
        try {
          await storage.createNotification({
            recipientNik: existing.issuedBy,
            type: 'hr_letter_acknowledged',
            title: 'HR letter acknowledged: ' + (existing.letterNumber || ''),
            message: `${existing.recipientName || 'The recipient'} has acknowledged the letter.`,
            referenceId: String(letterId),
            referenceType: 'hr_letter',
          });
        } catch (e) {
          console.error('Failed to create HR-letter ack notification:', e);
        }
      }

      const updated = await storage.getHrLetterById(letterId);
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete('/api/hr-letters/:id', authenticate, checkRole(['System Administrator', 'HRD']), async (req: any, res) => {
    try {
      const letterId = parseInt(req.params.id);
      const existing = await storage.getHrLetterById(letterId);
      if (!existing) return res.status(404).json({ message: "Letter not found" });

      if (existing.status === 'issued' || existing.status === 'acknowledged') {
        return res.status(400).json({ message: "Cannot delete issued or acknowledged letters" });
      }

      await storage.deleteHrLetter(letterId);
      res.json({ message: "Letter deleted" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get('/api/hr-letters-staff', authenticate, async (req: any, res) => {
    try {
      const staffList = await storage.getStaff();
      const activeStaff = staffList.filter((s: any) => s.isActive !== false);
      res.json(activeStaff.map((s: any) => ({
        nik: s.nik,
        namaLengkap: s.namaLengkap,
        jabatan: s.jabatan,
        kodeGudang: s.kodeGudang,
      })));
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // ========================
  // Document Templates CRUD
  // ========================

  app.get('/api/document-templates', authenticate, async (req, res) => {
    try {
      const { type } = req.query;
      let query = sql`SELECT * FROM document_templates WHERE is_active = true`;
      if (type) {
        query = sql`SELECT * FROM document_templates WHERE is_active = true AND template_type = ${String(type)}`;
      }
      const result = await db.execute(query);
      res.json(result.rows);
    } catch (error) {
      console.error('Error fetching document templates:', error);
      res.status(500).json({ message: 'Failed to fetch document templates' });
    }
  });

  app.get('/api/document-templates/:id', authenticate, async (req, res) => {
    try {
      const { id } = req.params;
      const result = await db.execute(sql`SELECT * FROM document_templates WHERE template_id = ${Number(id)}`);
      if (result.rows.length === 0) {
        return res.status(404).json({ message: 'Template not found' });
      }
      res.json(result.rows[0]);
    } catch (error) {
      console.error('Error fetching document template:', error);
      res.status(500).json({ message: 'Failed to fetch document template' });
    }
  });

  app.post('/api/document-templates', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const data = z.object({
        templateName: z.string(),
        templateType: z.string(),
        description: z.string().optional(),
        headerHtml: z.string().optional(),
        bodyHtml: z.string(),
        footerHtml: z.string().optional(),
        cssStyles: z.string().optional(),
        paperSize: z.string().optional(),
        orientation: z.string().optional(),
        marginTop: z.number().optional(),
        marginBottom: z.number().optional(),
        marginLeft: z.number().optional(),
        marginRight: z.number().optional(),
      }).parse(req.body);

      const user = (req as any).user;
      const result = await db.execute(sql`
        INSERT INTO document_templates (template_name, template_type, description, header_html, body_html, footer_html, css_styles, paper_size, orientation, margin_top, margin_bottom, margin_left, margin_right, created_by)
        VALUES (${data.templateName}, ${data.templateType}, ${data.description || null}, ${data.headerHtml || null}, ${data.bodyHtml}, ${data.footerHtml || null}, ${data.cssStyles || null}, ${data.paperSize || 'A4'}, ${data.orientation || 'portrait'}, ${data.marginTop || 20}, ${data.marginBottom || 20}, ${data.marginLeft || 20}, ${data.marginRight || 20}, ${user?.username || null})
        RETURNING *
      `);
      res.json(result.rows[0]);
    } catch (error) {
      console.error('Error creating document template:', error);
      res.status(500).json({ message: 'Failed to create document template' });
    }
  });

  app.patch('/api/document-templates/:id', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { id } = req.params;
      const data = z.object({
        templateName: z.string().optional(),
        templateType: z.string().optional(),
        description: z.string().optional(),
        headerHtml: z.string().optional(),
        bodyHtml: z.string().optional(),
        footerHtml: z.string().optional(),
        cssStyles: z.string().optional(),
        paperSize: z.string().optional(),
        orientation: z.string().optional(),
        marginTop: z.number().optional(),
        marginBottom: z.number().optional(),
        marginLeft: z.number().optional(),
        marginRight: z.number().optional(),
        isActive: z.boolean().optional(),
      }).parse(req.body);

      const sets: string[] = [];
      const values: any[] = [];
      if (data.templateName !== undefined) sets.push('template_name');
      if (data.templateType !== undefined) sets.push('template_type');
      if (data.description !== undefined) sets.push('description');
      if (data.headerHtml !== undefined) sets.push('header_html');
      if (data.bodyHtml !== undefined) sets.push('body_html');
      if (data.footerHtml !== undefined) sets.push('footer_html');
      if (data.cssStyles !== undefined) sets.push('css_styles');
      if (data.paperSize !== undefined) sets.push('paper_size');
      if (data.orientation !== undefined) sets.push('orientation');
      if (data.marginTop !== undefined) sets.push('margin_top');
      if (data.marginBottom !== undefined) sets.push('margin_bottom');
      if (data.marginLeft !== undefined) sets.push('margin_left');
      if (data.marginRight !== undefined) sets.push('margin_right');
      if (data.isActive !== undefined) sets.push('is_active');

      const result = await db.execute(sql`
        UPDATE document_templates SET
          template_name = COALESCE(${data.templateName}, template_name),
          template_type = COALESCE(${data.templateType}, template_type),
          description = COALESCE(${data.description}, description),
          header_html = COALESCE(${data.headerHtml}, header_html),
          body_html = COALESCE(${data.bodyHtml}, body_html),
          footer_html = COALESCE(${data.footerHtml}, footer_html),
          css_styles = COALESCE(${data.cssStyles}, css_styles),
          paper_size = COALESCE(${data.paperSize}, paper_size),
          orientation = COALESCE(${data.orientation}, orientation),
          margin_top = COALESCE(${data.marginTop}, margin_top),
          margin_bottom = COALESCE(${data.marginBottom}, margin_bottom),
          margin_left = COALESCE(${data.marginLeft}, margin_left),
          margin_right = COALESCE(${data.marginRight}, margin_right),
          is_active = COALESCE(${data.isActive}, is_active),
          updated_at = NOW()
        WHERE template_id = ${Number(id)}
        RETURNING *
      `);

      if (result.rows.length === 0) {
        return res.status(404).json({ message: 'Template not found' });
      }
      res.json(result.rows[0]);
    } catch (error) {
      console.error('Error updating document template:', error);
      res.status(500).json({ message: 'Failed to update document template' });
    }
  });

  app.delete('/api/document-templates/:id', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { id } = req.params;
      await db.execute(sql`UPDATE document_templates SET is_active = false, updated_at = NOW() WHERE template_id = ${Number(id)}`);
      res.json({ success: true });
    } catch (error) {
      console.error('Error deleting document template:', error);
      res.status(500).json({ message: 'Failed to delete document template' });
    }
  });

  // ========================
  // PDF Generation
  // ========================

  app.post('/api/generate-pdf/transfer/:toNumber', authenticate, async (req, res) => {
    try {
      const { toNumber } = req.params;
      const { generatePdfFromTemplate } = await import('./pdfGenerator');

      const transferResult = await db.execute(sql`SELECT * FROM transfer_order WHERE to_number = ${toNumber}`);
      if (transferResult.rows.length === 0) {
        return res.status(404).json({ message: 'Transfer order not found' });
      }
      const transfer = transferResult.rows[0] as any;

      const itemsResult = await db.execute(sql`SELECT * FROM to_itemlist WHERE to_number = ${toNumber} ORDER BY line_no ASC`);
      const rawItems = itemsResult.rows as any[];

      const items = await Promise.all(rawItems.map(async (item: any) => {
        let kodeItem = item.kode_item || '';
        let namaItem = item.nama_item || '';

        if ((!kodeItem || !namaItem) && item.sn) {
          const lookupResult = await storage.lookupItemByBarcode(item.sn);
          if (lookupResult) {
            kodeItem = kodeItem || lookupResult.kodeItem || '';
            namaItem = namaItem || lookupResult.namaItem || '';
          }
        }

        if (kodeItem && !namaItem) {
          const refItem = await storage.getReferenceSheetByKodeItem(kodeItem);
          if (refItem) {
            namaItem = refItem.namaItem || '';
          }
        }

        return { ...item, kode_item: kodeItem, nama_item: namaItem };
      }));

      const fromStoreResult = await db.execute(sql`SELECT * FROM store WHERE kode_gudang = ${transfer.dari_gudang}`);
      const toStoreResult = await db.execute(sql`SELECT * FROM store WHERE kode_gudang = ${transfer.ke_gudang}`);
      const fromStore = fromStoreResult.rows[0] as any;
      const toStore = toStoreResult.rows[0] as any;

      const templateResult = await db.execute(sql`
        SELECT * FROM document_templates WHERE template_type = 'transfer_order' AND is_active = true ORDER BY template_id ASC LIMIT 1
      `);

      let headerHtml = '', bodyHtml = '', footerHtml = '', cssStyles = '';
      let pdfOptions: any = {};

      if (templateResult.rows.length > 0) {
        const tmpl = templateResult.rows[0] as any;
        headerHtml = tmpl.header_html || '';
        bodyHtml = tmpl.body_html || '';
        footerHtml = tmpl.footer_html || '';
        cssStyles = tmpl.css_styles || '';
        pdfOptions = {
          paperSize: tmpl.paper_size || 'A4',
          orientation: tmpl.orientation || 'portrait',
          marginTop: tmpl.margin_top || 20,
          marginBottom: tmpl.margin_bottom || 20,
          marginLeft: tmpl.margin_left || 20,
          marginRight: tmpl.margin_right || 20,
        };
      } else {
        const typeLabels: Record<string, string> = {
          'transfer_order': 'Surat Jalan / Transfer Order',
          'transfer': 'Surat Transfer Antar Toko',
          'return': 'Surat Retur Barang'
        };
        const typeLabel = typeLabels[transfer.transfer_type] || 'Transfer Order';
        const returnReasonSection = transfer.transfer_type === 'return' && transfer.return_reason
          ? `<p><strong>Alasan Retur:</strong> {{return_reason}}</p>` : '';

        cssStyles = `
          body { font-family: 'Times New Roman', serif; font-size: 12px; line-height: 1.5; color: #000; }
          .header { text-align: right; margin-bottom: 20px; }
          .header .location-date { font-size: 12px; }
          .meta-table { margin-bottom: 15px; }
          .meta-table td { padding: 2px 8px 2px 0; vertical-align: top; }
          .meta-table td:first-child { font-weight: normal; }
          .recipient { margin-bottom: 15px; text-align: right; }
          .body-text { margin: 20px 0; text-indent: 40px; text-align: justify; }
          .items-table { width: 100%; border-collapse: collapse; margin: 15px 0; }
          .items-table th, .items-table td { border: 1px solid #000; padding: 6px 10px; text-align: left; }
          .items-table th { background-color: #f0f0f0; font-weight: bold; }
          .items-table td.center { text-align: center; }
          .signatures { display: flex; justify-content: space-between; margin-top: 40px; }
          .sig-block { text-align: center; width: 30%; }
          .sig-img { height: 60px; margin: 10px auto; display: block; }
          .sig-placeholder { height: 60px; margin: 10px 0; }
          .sig-line { border-top: 1px solid #000; padding-top: 4px; }
          .note { margin-top: 30px; font-size: 11px; }
          .note ul { padding-left: 20px; }
        `;

        bodyHtml = `
          <div class="header">
            <div class="location-date">{{location}}, {{document_date}}</div>
          </div>
          <table class="meta-table">
            <tr><td>Nomor</td><td>: {{document_number}}</td></tr>
            <tr><td>Lampiran</td><td>: -</td></tr>
            <tr><td>Perihal</td><td>: <strong>${typeLabel}</strong></td></tr>
          </table>
          <div class="recipient">
            <p>Kepada Yth,</p>
            <p><strong>{{to_store_name}}</strong></p>
            <p>{{to_store_code}}</p>
          </div>
          <div class="body-text">
            Dengan hormat, bersama ini kami mengirimkan barang dari <strong>{{from_store_name}}</strong> ke <strong>{{to_store_name}}</strong> sebanyak <strong>{{total_items}} item(s)</strong> pada tanggal <strong>{{transfer_date}}</strong>.
            ${returnReasonSection}
          </div>
          <table class="items-table">
            <thead>
              <tr>
                <th class="center">No</th>
                <th>Kode Item</th>
                <th>Nama Barang</th>
                <th>Serial Number</th>
                <th class="center">Qty</th>
              </tr>
            </thead>
            <tbody>
              {{#items}}
              <tr>
                <td class="center">{{no}}</td>
                <td>{{kode_item}}</td>
                <td>{{nama_item}}</td>
                <td>{{sn}}</td>
                <td class="center">{{qty}}</td>
              </tr>
              {{/items}}
            </tbody>
          </table>
          <p>Demikian surat ini kami ajukan. Atas perhatian dan kerjasamanya, kami ucapkan terima kasih.</p>
          <div class="signatures">
            <div class="sig-block">
              <p>SPG</p>
              {{#creator_signature}}
              <img class="sig-img" src="{{creator_signature}}" alt="SPG Signature" />
              {{/creator_signature}}
              {{^creator_signature}}
              <div class="sig-placeholder"></div>
              {{/creator_signature}}
              <div class="sig-line">({{creator_name}})</div>
            </div>
            <div class="sig-block">
              <p>Mengetahui,</p>
              <p>Supervisor Area</p>
              {{#supervisor_signature}}
              <img class="sig-img" src="{{supervisor_signature}}" alt="Supervisor Signature" />
              {{/supervisor_signature}}
              {{^supervisor_signature}}
              <div class="sig-placeholder"></div>
              {{/supervisor_signature}}
              <div class="sig-line">({{supervisor_name}})</div>
            </div>
            <div class="sig-block">
              <p>Hormat Kami,</p>
              <p>PT. Rancang Indah Sentosa</p>
              {{#admin_signature}}
              <img class="sig-img" src="{{admin_signature}}" alt="Company Signature" />
              {{/admin_signature}}
              {{^admin_signature}}
              <div class="sig-placeholder"></div>
              {{/admin_signature}}
              <div class="sig-line">({{admin_name}})</div>
            </div>
          </div>
          <div class="note">
            <p><strong>NOTE :</strong></p>
            <ul>
              <li>Lembar pertama surat kembali ke kantor</li>
              <li>Lembar kedua surat untuk ekspedisi toko</li>
            </ul>
          </div>
        `;
      }

      const transferDate = transfer.tanggal
        ? new Date(transfer.tanggal).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
        : '';

      let spgName = '........................';
      let creatorRole = 'SPG';
      let supervisorName = '........................';
      let adminName = '........................';

      if (transfer.spg_nik) {
        const spgStaff = await storage.getStaffByNik(transfer.spg_nik);
        if (spgStaff) {
          spgName = spgStaff.namaLengkap || transfer.spg_nik;
        }
      }
      if (spgName === '........................' && transfer.creator_nik) {
        const creator = await storage.getStaffByNik(transfer.creator_nik);
        if (creator?.jabatan === 'SPG') {
          spgName = creator.namaLengkap || transfer.creator_nik;
        }
        creatorRole = creator?.jabatan || 'SPG';
      }

      if (transfer.supervisor_nik) {
        const supervisor = await storage.getStaffByNik(transfer.supervisor_nik);
        supervisorName = supervisor?.namaLengkap || transfer.supervisor_nik;
      }
      if (transfer.admin_signature) {
        const adminResult = await db.execute(sql`
          SELECT nama_lengkap FROM staff WHERE jabatan IN ('System Administrator', 'HRD') AND is_active = true AND signature_image IS NOT NULL ORDER BY CASE WHEN jabatan = 'System Administrator' THEN 0 ELSE 1 END LIMIT 1
        `);
        if (adminResult.rows.length > 0) {
          adminName = (adminResult.rows[0] as any).nama_lengkap || adminName;
        }
      }

      const data: Record<string, any> = {
        document_number: toNumber,
        document_date: transferDate,
        location: 'Bandung',
        transfer_type: transfer.transfer_type || 'transfer_order',
        from_store_name: fromStore?.nama_gudang || transfer.dari_gudang,
        from_store_code: transfer.dari_gudang,
        to_store_name: toStore?.nama_gudang || transfer.ke_gudang,
        to_store_code: transfer.ke_gudang,
        transfer_date: transferDate,
        return_reason: transfer.return_reason || '',
        notes: transfer.notes || '',
        total_items: String(items.length),
        total_qty: String(items.reduce((sum: number, i: any) => sum + (i.qty || 1), 0)),
        // Signatures are pre-validated by validateImageDataUrl before write
        // (audit C-06). Wrap in safeHtml so the PDF template engine emits the
        // data: URL without HTML-entity-encoding the base64 chars (audit C-02).
        creator_signature: transfer.creator_signature ? safeHtml(transfer.creator_signature) : '',
        supervisor_signature: transfer.supervisor_signature ? safeHtml(transfer.supervisor_signature) : '',
        admin_signature: transfer.admin_signature ? safeHtml(transfer.admin_signature) : '',
        creator_name: spgName,
        creator_role: creatorRole,
        supervisor_name: supervisorName,
        admin_name: adminName,
        items: items.map((item: any, idx: number) => ({
          no: String(idx + 1),
          kode_item: item.kode_item || '-',
          nama_item: item.nama_item || '-',
          sn: item.sn || '-',
          qty: String(item.qty || 1),
        })),
      };

      const pdfBuffer = await generatePdfFromTemplate(headerHtml, bodyHtml, footerHtml, cssStyles, data, pdfOptions);

      const typePrefix = transfer.transfer_type === 'return' ? 'Retur' : transfer.transfer_type === 'transfer' ? 'Transfer' : 'TO';
      const filename = `${typePrefix}_${toNumber.replace(/[^a-zA-Z0-9-]/g, '_')}.pdf`;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Content-Length', pdfBuffer.length);
      res.send(pdfBuffer);
    } catch (error) {
      console.error('Transfer PDF generation error:', error);
      res.status(500).json({ message: 'Failed to generate PDF', error: (error as Error).message });
    }
  });

  app.post('/api/generate-pdf/piutang-statement/:id', authenticate, checkRole(['System Administrator', 'Finance', 'Supervisor']), async (req, res) => {
    try {
      const { id } = req.params;
      const { generatePdfFromTemplate, formatCurrencyIDR } = await import('./pdfGenerator');

      const stmtResult = await db.execute(sql`SELECT * FROM piutang_statements WHERE statement_id = ${Number(id)}`);
      if (stmtResult.rows.length === 0) {
        return res.status(404).json({ message: 'Statement not found' });
      }
      const stmt = stmtResult.rows[0] as any;

      const templateResult = await db.execute(sql`
        SELECT * FROM document_templates WHERE template_type = 'piutang_statement' AND is_active = true ORDER BY template_id ASC LIMIT 1
      `);

      let headerHtml = '', bodyHtml = '', footerHtml = '', cssStyles = '';
      let pdfOptions: any = {};

      if (templateResult.rows.length > 0) {
        const tmpl = templateResult.rows[0] as any;
        headerHtml = tmpl.header_html || '';
        bodyHtml = tmpl.body_html || '';
        footerHtml = tmpl.footer_html || '';
        cssStyles = tmpl.css_styles || '';
        pdfOptions = {
          paperSize: tmpl.paper_size || 'A4',
          orientation: tmpl.orientation || 'portrait',
          marginTop: tmpl.margin_top || 20,
          marginBottom: tmpl.margin_bottom || 20,
          marginLeft: tmpl.margin_left || 20,
          marginRight: tmpl.margin_right || 20,
        };
      } else {
        bodyHtml = '<h1>Monthly Statement</h1><p>No template configured. Please create a piutang_statement template.</p>';
        cssStyles = 'body { font-family: Arial, sans-serif; }';
      }

      const monthNames = ["January","February","March","April","May","June","July","August","September","October","November","December"];
      let entries: any[] = [];
      try {
        entries = stmt.entries_snapshot ? JSON.parse(stmt.entries_snapshot) : [];
      } catch { entries = []; }

      const totalDebit = parseFloat(stmt.total_debit) || 0;
      const totalCredit = parseFloat(stmt.total_credit) || 0;
      const balance = parseFloat(stmt.balance) || 0;
      const marginPct = parseFloat(stmt.margin_percent) || 0;
      const addFeePct = parseFloat(stmt.additional_fee_percent) || 0;
      const marginAmount = totalDebit * (marginPct / 100);
      const afterMargin = totalDebit - marginAmount;
      const addFeeAmount = afterMargin * (addFeePct / 100);

      const data = {
        company_name: 'SalesStock',
        company_address: '',
        customer_name: stmt.customer_name,
        statement_number: `STM-${String(stmt.year).slice(-2)}${String(stmt.month).padStart(2, '0')}-${String(stmt.statement_id).padStart(4, '0')}`,
        month_name: monthNames[(stmt.month || 1) - 1],
        year: stmt.year,
        generated_date: new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }),
        total_debit: formatCurrencyIDR(totalDebit),
        total_credit: formatCurrencyIDR(totalCredit),
        balance: formatCurrencyIDR(balance),
        margin_percent: `${marginPct}%`,
        margin_amount: formatCurrencyIDR(marginAmount),
        additional_fee_percent: `${addFeePct}%`,
        additional_fee_amount: formatCurrencyIDR(addFeeAmount),
        nett_receivable: formatCurrencyIDR(parseFloat(stmt.nett_receivable) || 0),
        prepared_by: '',
        approved_by: stmt.approved_by || '',
        entries: entries.map((e: any) => ({
          date: e.date || '',
          description: e.description || '',
          debit: e.debit ? formatCurrencyIDR(e.debit) : '-',
          credit: e.credit ? formatCurrencyIDR(e.credit) : '-',
          balance: e.balance !== undefined ? formatCurrencyIDR(e.balance) : '-',
        })),
      };

      const pdfBuffer = await generatePdfFromTemplate(headerHtml, bodyHtml, footerHtml, cssStyles, data, pdfOptions);

      const filename = `Statement_${stmt.customer_name.replace(/[^a-zA-Z0-9]/g, '_')}_${monthNames[(stmt.month || 1) - 1]}_${stmt.year}.pdf`;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Content-Length', pdfBuffer.length);
      res.send(pdfBuffer);
    } catch (error) {
      console.error('PDF generation error:', error);
      res.status(500).json({ message: 'Failed to generate PDF', error: (error as Error).message });
    }
  });

  app.post('/api/generate-pdf/preview', authenticate, checkRole(['System Administrator']), async (req, res) => {
    try {
      const { generatePdfFromTemplate } = await import('./pdfGenerator');
      const { headerHtml, bodyHtml, footerHtml, cssStyles, sampleData, options } = req.body;

      const pdfBuffer = await generatePdfFromTemplate(
        headerHtml || '',
        bodyHtml || '<p>Preview</p>',
        footerHtml || '',
        cssStyles || '',
        sampleData || {},
        options || {}
      );

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="preview.pdf"');
      res.setHeader('Content-Length', pdfBuffer.length);
      res.send(pdfBuffer);
    } catch (error) {
      console.error('PDF preview error:', error);
      res.status(500).json({ message: 'Failed to generate preview', error: (error as Error).message });
    }
  });

  const httpServer = createServer(app);
  return httpServer;
}
