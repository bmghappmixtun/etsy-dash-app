import { defineConfig } from "drizzle-kit";

/**
 * Drizzle Kit config — generates SQL migrations from lib/db/schema.ts.
 *
 * - `dialect: "sqlite"` covers both better-sqlite3 (local) and D1 (CF).
 * - `wrangler d1 migrations apply etsy-dash-app-db --local` (or --remote)
 *    applies the generated SQL to the D1 database.
 */
export default defineConfig({
  schema: "./lib/db/schema.ts",
  out: "./drizzle",
  dialect: "sqlite",
  verbose: true,
  strict: true,
});
