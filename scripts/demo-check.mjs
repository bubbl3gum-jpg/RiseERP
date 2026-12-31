// Run through npm run demo:check. That launcher creates a disposable, seeded DB.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";

const { DATABASE_URL, DEMO_PASSWORD, PORT, NODE_ENV, SC_DISPOSABLE_TEST } = process.env;
const target = new URL(DATABASE_URL);
assert.equal(NODE_ENV, "demo");
assert.equal(SC_DISPOSABLE_TEST, "1");
assert.equal(target.hostname, "127.0.0.1");
assert.equal(target.pathname, "/salescompass_demo");
assert.equal(target.search, "");
const base = "http://127.0.0.1:" + Number(PORT);
const db = new pg.Client({ connectionString: DATABASE_URL });
await db.connect();
const api = spawn(process.execPath, ["dist/index.js"], { stdio: ["ignore", "ignore", "inherit"] });
const finished = once(api, "exit");
let token;
async function call(method, path, data) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  const result = await fetch(base + "/api/" + path, {
    method, headers, body: JSON.stringify(data), signal: AbortSignal.timeout(8000)
  });
  const json = await result.json();
  return { status: result.status, json };
}
async function ok(method, path, data, expected = 200) {
  const { status, json } = await call(method, path, data);
  assert.equal(status, expected, method + " " + path + " returned " + status + " " + (json.message || ""));
  return json;
}
async function qty(sn) {
  const rows = await ok("GET", "virtual-inventory?store=DEMO");
  return rows.find(row => row.sn === sn).qty;
}
try {
  for (let i = 0; i < 120; i++) {
    if (api.exitCode !== null) throw new Error("Server exited unexpectedly");
    try { if ((await fetch(base + "/api/health")).ok) break; } catch {}
    await delay(250);
  }
  await ok("GET", "sales", undefined, 401);
  token = (await ok("POST", "auth/login", { email: "admin@example.test", password: DEMO_PASSWORD })).access_token;
  assert(token);
  await ok("GET", "store/current");
  const today = new Date().toISOString().slice(0, 10);
  const sale = { kodeGudang:"DEMO", serialNumber:"DEMO-001", kodeItem:"TOTE-01", quantity:1,
    normalPrice:125000, finalPrice:125000, paymentMethod:"Cash", tanggal:today };
  assert.equal(await qty(sale.serialNumber), 1);
  await ok("POST", "sales", { ...sale, quantity:0 }, 400);
  await ok("POST", "sales", { ...sale, finalPrice:1 }, 409);
  const concurrent = await Promise.all([call("POST","sales",sale), call("POST","sales",sale)]);
  assert.deepEqual(concurrent.map(r=>r.status).sort(), [200,409]);
  const one = "sales/" + concurrent.find(r=>r.status===200).json.penjualanId;
  assert.equal(await qty(sale.serialNumber), 0);
  assert.equal((await db.query("select qty from stock where serial_number='DEMO-001'")).rows[0].qty,0);
  const metrics = await ok("GET","dashboard/metrics?kode_gudang=ALL_STORE");
  assert.equal(Number(metrics.todaySales),125000);
  assert.equal(Number(metrics.salesCount),1);
  assert.equal((await ok("GET","stock/sold-today/DEMO"))[0].qty,1);
  assert.equal(Number((await ok("GET","dashboard/metrics?kode_gudang=DEMO&day=2000-01-01")).todaySales),0);
  await ok("PUT",one,{ ...sale, quantity:2, finalPrice:250000 },409);
  assert.equal((await ok("GET",one)).quantity,1);
  assert.equal(await qty(sale.serialNumber),0);
  await ok("DELETE",one);
  assert.equal(await qty(sale.serialNumber),1);
  assert.equal((await db.query("select qty from stock where serial_number='DEMO-001'")).rows[0].qty,1);
  await ok("DELETE",one,undefined,404);
  const stock = {kodeGudang:"DEMO", sn:"CASE-004", kodeItem:"CASE", namaBarang:"Pencil Case", qty:5};
  await ok("POST","virtual-inventory",{...stock, qty:-1},400);
  const item = await ok("POST","virtual-inventory",stock);
  await ok("POST","virtual-inventory",stock,409);
  const line = {...sale, serialNumber:stock.sn,kodeItem:stock.kodeItem,quantity:3,normalPrice:20000,finalPrice:60000};
  const many = "sales/" + (await ok("POST","sales",line)).penjualanId;
  assert.equal(await qty(stock.sn),2);
  await ok("DELETE","virtual-inventory/"+item.inventoryId,undefined,409);
  await ok("PUT",many,{ ...line, quantity:2, finalPrice:40000 });
  assert.equal(await qty(stock.sn),3);
  assert.equal((await ok("GET","sales/DEMO/"+today))[0].finalPrice,40000);
  await ok("DELETE",many);
  assert.equal(await qty(stock.sn),5);
  assert.equal(Number((await ok("GET","dashboard/metrics?kode_gudang=DEMO")).todaySales),0);
  await ok("DELETE","virtual-inventory/"+item.inventoryId);
  console.log("PASS: authentication, inventory, concurrency, sale totals, edits, rollback and reversals.");
} finally {
  api.kill("SIGTERM");
  await Promise.all([finished,db.end()]);
}
