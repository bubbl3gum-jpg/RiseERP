/**
 * One-shot migration: hash any plaintext store passwords with bcrypt.
 * Audit finding C-01.
 *
 * Run with:
 *   tsx server/migrations/2026-04-28_hash_store_passwords.ts
 *
 * Idempotent — rows whose storePassword already starts with $2a$/$2b$/$2y$
 * are left untouched. Rows with NULL/empty passwords are skipped.
 */
import "dotenv/config";
import bcrypt from "bcrypt";
import { Pool } from "pg";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function main() {
  // NB: drizzle declares the table as singular `store` (shared/schema.ts:79).
  const { rows } = await pool.query<{ kode_gudang: string; store_password: string | null }>(
    `SELECT kode_gudang, store_password FROM store WHERE store_password IS NOT NULL AND store_password <> ''`,
  );
  console.log(`Inspecting ${rows.length} store(s) with non-empty passwords…`);

  let migrated = 0;
  let alreadyHashed = 0;
  for (const row of rows) {
    const pwd = String(row.store_password ?? "");
    if (pwd.startsWith("$2a$") || pwd.startsWith("$2b$") || pwd.startsWith("$2y$")) {
      alreadyHashed++;
      continue;
    }
    const hashed = await bcrypt.hash(pwd, 10);
    await pool.query(`UPDATE store SET store_password = $1 WHERE kode_gudang = $2`, [hashed, row.kode_gudang]);
    migrated++;
    console.log(`  hashed ${row.kode_gudang}`);
  }
  console.log(`Done. migrated=${migrated} alreadyHashed=${alreadyHashed}`);
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
