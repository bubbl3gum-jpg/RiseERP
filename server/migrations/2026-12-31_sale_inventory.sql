-- Existing installations only. Historical rows lack a reliable inventory reference,
-- so never infer one or change stock during migration. Old reports counted one unit per row.
ALTER TABLE laporan_penjualan
  ADD COLUMN IF NOT EXISTS quantity integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS normal_price numeric(12, 2),
  ADD COLUMN IF NOT EXISTS inventory_id integer,
  ADD COLUMN IF NOT EXISTS stock_id integer;
