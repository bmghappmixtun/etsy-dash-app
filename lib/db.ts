/**
 * Drizzle database client.
 *
 * Three modes:
 *  - LOCAL DEV  (no `process.env.DB` binding): uses better-sqlite3 against .local.db.sqlite
 *  - CF PAGES   (Cloudflare runtime, D1 binding): uses `drizzle(d1)` from the platform binding
 *  - WORKER     (Cloudflare Workers, D1 binding): same as Pages
 *
 * Exposes a singleton `db` (Drizzle instance) and a `getDb(env)` helper to
 * construct from a CF env in route handlers.
 */
/// <reference types="@cloudflare/workers-types" />
import { drizzle as drizzleBetterSqlite, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { drizzle as drizzleD1, type DrizzleD1Database } from "drizzle-orm/d1";
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Database = require("better-sqlite3");
import * as schema from "./db/schema";

export type DB =
  | BetterSQLite3Database<typeof schema>
  | DrizzleD1Database<typeof schema>;

let _db: DB | null = null;

/**
 * Build a Drizzle client from a CF D1 binding.
 * Use this inside CF Pages/Workers route handlers.
 */
export function getDb(d1: D1Database): DrizzleD1Database<typeof schema> {
  return drizzleD1(d1, { schema });
}

/**
 * Get the singleton DB for local scripts/jobs.
 * In CF runtime, prefer `getDb(env.DB)` per-request.
 */
export function getLocalDb(): BetterSQLite3Database<typeof schema> {
  if (_db) return _db as BetterSQLite3Database<typeof schema>;
  const sqlite = new Database(process.env.LOCAL_DB_PATH || "./.local.db.sqlite");
  sqlite.pragma("journal_mode = WAL");
  _db = drizzleBetterSqlite(sqlite, { schema });
  return _db as BetterSQLite3Database<typeof schema>;
}

export { schema };
export * from "./db/schema";

// Backward-compat shim: legacy code imported `prisma` from this module.
/** @deprecated use repositories instead */
export const prisma = new Proxy({} as never, {
  get() {
    throw new Error("prisma is gone — use the repository functions in lib/repositories/");
  },
});
