import { Pool as NeonPool, neonConfig } from "@neondatabase/serverless";
import { drizzle as neon } from "drizzle-orm/neon-serverless";
import { Pool } from "pg";
import { drizzle as postgres } from "drizzle-orm/node-postgres";
import ws from "ws";
import * as schema from "@shared/schema";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL must be set.");
const options = { connectionString, max: 20, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 };

// Local PostgreSQL speaks TCP. Retain the original Neon WebSocket driver for
// hosted deployments unless the operator explicitly requests ordinary pg.
const local = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(connectionString).hostname);
function connect() {
  if (local || process.env.DATABASE_DRIVER === "pg") {
    const pool = new Pool(options);
    return { pool, db: postgres({ client: pool, schema }) };
  }
  neonConfig.webSocketConstructor = ws;
  const pool = new NeonPool(options);
  return { pool, db: neon({ client: pool, schema }) };
}
export const { db, pool } = connect();
