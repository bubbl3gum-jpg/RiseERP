# SalesCompass

This local retail demo covers store inventory, sales entry and a daily dashboard. It uses TypeScript, React, Vite, Express, Drizzle ORM and PostgreSQL. It records a payment method without processing a payment.

## Start

Use a regular user account with Node.js 24 and npm. Open the unzipped SalesCompass folder in Terminal or PowerShell and run

```sh
npm run demo
```

The launcher installs locked dependencies on first use, builds the app, initializes a local PostgreSQL 17 cluster and seeds Demo Boutique. The initial installation needs internet access. No Docker, cloud login or .env file is needed. Run from a new folder to keep this test isolated. The browser download for PDF generation is skipped during initial setup.

Open [Sales Entry](http://127.0.0.1:5177/sales-entry). Sign in as **admin@example.test** with the generated password shown in the terminal. If you land on Home, open Sales Entry from the left navigation. Select **Demo Boutique**. Stop with Ctrl+C. Restart with the same command. The local password, database and uploads persist under .demo. Keep this folder private. A new copy of the original ZIP in an empty folder starts fresh. Only run one copy at a time on the default port.

The app and database listen on loopback. The demo uses a separate local database and fresh signing keys at startup. Sign in again after restart. Keep .demo out of any shared copy or version control. If the default port is busy, set DEMO_PORT to an unused local port.

## Try a sale

| Serial | Product | Starting units | Unit price |
| --- | --- | ---: | ---: |
| DEMO-001 | Canvas Tote | 1 | Rp 125,000 |
| DEMO-002 | Day Pack | 1 | Rp 295,000 |
| DEMO-003 | Shoulder Bag | 1 | Rp 185,000 |

1. Click **New Sale**, enter **DEMO-001** and press Enter. Check quantity 1 and payment method Cash. Click **Record Sale**.
2. Open **Home**. Expect one transaction, Rp 125,000 and two units remaining.
3. Open **Store Inventory** and click **Add Item**. Choose Demo Boutique, enter serial CASE-004, item code CASE04, item name Pencil Case and quantity 5.
4. In **Sales Entry**, search by item details for Pencil Case. Select two units, enter 20000 as the unit price and record the sale. The two sales should total Rp 165,000, with five units left across the store.
5. Edit the second sale to three units. Verify Rp 60,000 on that line. Delete the second sale to restore all five pencil cases. The dashboard should return to Rp 125,000 and seven units. Deleting a sale is a demonstration of a stock reversal, not a payment refund.

## Verification

```sh
npm run demo:check
npm run check
```

The first command builds the application and tests its HTTP API using disposable PostgreSQL data. It checks sign-in, totals, inventory creation, invalid quantities, competing checkouts for the last unit, rollback after an invalid edit, deletion and stock restoration. It leaves the regular .demo database alone. The second command type-checks the client, server and shared schema.

## Engineering notes

The sales form sends the chosen serial and quantity. Checkout locks the matching virtual inventory row in a database transaction. An exact physical match is updated when present. Ambiguous matches and inconsistent balances fail. An edit that changes stock first reverses the recorded movement, then reserves the replacement in the same transaction. Newly tracked sales keep references to the affected rows. Historical sales with no references require manual reconciliation before stock-changing edits or deletion.

## Before a family store pilot

This is a private, local test build. Do not deploy it over a working store. Original HR attachments, spreadsheets, test-account provisioning, deployment settings and old audit files are excluded. Use the original private repository for history. Review the included incremental SQL in server/migrations/2026-12-31_sale_inventory.sql against a restored test copy before considering changes to an existing database. The demo creates its own schema. Never point a seed or automatic schema push at live data.

Validate roles and store access with separate accounts, check real catalogue prices and discounts, reconcile prior stock, and test backups and restoration. Confirm business dates across store time zones, approval rules for corrections and record retention before handling actual transactions. Imports, transfers, settlements, HR, reporting, production authentication and deployment are outside this checkout verification. Keep these workflows out of live use pending review.
