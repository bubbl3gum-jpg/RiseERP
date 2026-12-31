// Self-contained local pilot. Never use a deployment URL or the legacy data seeds.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:net";

const check = process.argv.includes("--check");
const npm = process.env.npm_execpath;
if (!npm) throw new Error("Please start with npm run demo.");
function run(args, env = process.env) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, args, { stdio: "inherit", env });
    child.on("error", fail);
    child.on("exit", (code, signal) => {
      if (code === 0 || signal === "SIGINT") done();
      else fail(new Error(`Step ${args[0]} failed (${code ?? signal}).`));
    });
  });
}
function freePort(port = 0) {
  return new Promise((done, fail) => {
    const server = createServer().once("error", fail);
    server.listen(port, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}
if (!existsSync("node_modules/embedded-postgres") || !existsSync("node_modules/tsx")) {
  if (existsSync("node_modules")) throw new Error("Incomplete dependencies. Run npm ci --include=dev first.");
  console.log("First run: installing locked dependencies (requires internet)...");
  await run([npm, "ci", "--include=dev", "--include=optional", "--no-audit", "--no-fund"],
    { ...process.env, PUPPETEER_SKIP_DOWNLOAD: "true" });
}
const { default: EmbeddedPostgres } = await import("embedded-postgres");
await run([npm, "run", "build"]);
const appPort = await freePort(check ? 0 : Number(process.env.DEMO_PORT || 5177));
const port = await freePort();
const home = check ? mkdtempSync(join(tmpdir(), "sc-check-")) : resolve(".demo");
mkdirSync(home, { recursive: true, mode: 0o700 });
const file = join(home, "local.json");
const secret = () => randomBytes(32).toString("hex");
if (!existsSync(file)) {
  if (existsSync(join(home, "db"))) throw new Error("Missing demo credentials. Restore the complete .demo folder.");
  writeFileSync(file, JSON.stringify({ db: secret(), password: randomBytes(12).toString("hex") }),
    { mode: 0o600, flag: "wx" });
}
const credentials = JSON.parse(readFileSync(file, "utf8"));
const databaseDir = join(home, "db");
const database = new EmbeddedPostgres({
  databaseDir, port, user: "sc_demo", password: credentials.db,
  persistent: true, authMethod: "scram-sha-256", autoRehydrateSymlinks: true,
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
  postgresFlags: ["-h", "127.0.0.1", "-c", "unix_socket_directories="],
  onLog: message => { if (/FATAL|PANIC/.test(message)) console.error(message); }
});
const env = {
  ...process.env, NODE_ENV: "demo", PORT: String(appPort),
  DATABASE_URL: `postgresql://sc_demo:${credentials.db}@127.0.0.1:${port}/salescompass_demo`,
  DEMO_PASSWORD: credentials.password, JWT_SECRET: secret(), JWT_REFRESH_SECRET: secret(),
  LOCAL_UPLOAD_DIR: join(home, "uploads"), DOTENV_CONFIG_PATH: join(home, "no-env")
};
let started = false;
try {
  if (!existsSync(join(databaseDir, "PG_VERSION"))) await database.initialise();
  await database.start();
  started = true;
  const client = database.getPgClient("postgres", "127.0.0.1");
  await client.connect();
  try {
    if (!(await client.query("SELECT 1 FROM pg_database WHERE datname='salescompass_demo'")).rowCount)
      await client.query("CREATE DATABASE salescompass_demo");
  } finally { await client.end(); }
  const ready = join(home, "setup-v1");
  if (!existsSync(ready)) {
    await run(["node_modules/drizzle-kit/bin.cjs", "push", "--config=drizzle.config.ts"], env);
    await run(["--import", "tsx", "scripts/demo-seed.ts"], env);
    writeFileSync(ready, "v1");
  }
  if (check) {
    await run(["scripts/demo-check.mjs"], { ...env, SC_DISPOSABLE_TEST: "1" });
  } else {
    console.log(`\nSalesCompass • local demo only\nhttp://127.0.0.1:${appPort}/sales-entry\nEmail: admin@example.test\nPassword: ${credentials.password}\nStore: Demo Boutique (DEMO)   Item: DEMO-001\nStop with Ctrl+C. Your local sales are retained.\n`);
    await run(["dist/index.js"], env);
  }
} finally {
  if (started) await database.stop();
  if (check) rmSync(home, { recursive: true, force: true });
}
