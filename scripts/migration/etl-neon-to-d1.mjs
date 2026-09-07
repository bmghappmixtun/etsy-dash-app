/**
 * ETL: Neon (Postgres) → D1 (SQLite)
 *
 * Reads /workspace/backups/neon-backup-*.json and inserts into the local
 * D1-compatible SQLite file. To push to remote D1:
 *   1. Apply schema to D1: wrangler d1 migrations apply etsy-dash-app-db --remote
 *   2. Run this script with D1_REMOTE=true (uses HTTP API)
 */
import Database from "better-sqlite3";
import fs from "fs";
import path from "path";

const BACKUP = process.env.BACKUP_FILE || fs
  .readdirSync("/workspace/backups")
  .filter((f) => f.startsWith("neon-backup-"))
  .map((f) => path.join("/workspace/backups", f))
  .sort()
  .pop();

const DB_PATH = process.env.DB_PATH || "./.local.db.sqlite";

console.log(`Loading backup: ${BACKUP}`);
const data = JSON.parse(fs.readFileSync(BACKUP, "utf-8"));
console.log(`Counts:`, data.counts);

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");

// Apply schema if not done
const sql = fs.readFileSync("./drizzle/0000_init.sql", "utf-8");
const stmts = sql.split("--> statement-breakpoint").filter((s) => s.trim());
for (const stmt of stmts) {
  try { db.exec(stmt); } catch {}
}

// Insert users
console.log(`Inserting ${data.users.length} users...`);
const insertUser = db.prepare(`
  INSERT OR REPLACE INTO users (
    id, etsy_user_id, shop_id, shop_name,
    access_token, refresh_token,
    access_token_iv, refresh_token_iv,
    access_token_auth, refresh_token_auth,
    token_expires_at, scopes,
    created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
for (const u of data.users) {
  insertUser.run(
    u.id, String(u.etsyUserId), String(u.shopId), u.shopName,
    u.accessToken, u.refreshToken,
    u.accessTokenIv, u.refreshTokenIv,
    u.accessTokenAuth, u.refreshTokenAuth,
    new Date(u.tokenExpiresAt).getTime(), u.scopes,
    new Date(u.createdAt).getTime(), new Date(u.updatedAt).getTime(),
  );
}

// Insert orders + items
console.log(`Inserting ${data.orders.length} orders...`);
const insertOrder = db.prepare(`
  INSERT OR REPLACE INTO orders (
    id, etsy_receipt_id, buyer_name, buyer_email,
    country, country_name, price_cents, currency, created_at,
    tracking_number, tracking_carrier, tracking_slug,
    status, receipt_status, was_shipped, was_delivered,
    delivery_date, shipped_date, last_tracking_update
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const insertItem = db.prepare(`
  INSERT OR REPLACE INTO order_items (
    id, order_id, etsy_listing_id, title, quantity, price_cents, variation
  ) VALUES (?, ?, ?, ?, ?, ?, ?)
`);

db.transaction(() => {
  for (const o of data.orders) {
    insertOrder.run(
      o.id, String(o.etsyReceiptId), o.buyerName, o.buyerEmail,
      o.country, o.countryName, Math.round(parseFloat(o.price) * 100), o.currency, new Date(o.createdAt).getTime(),
      o.trackingNumber, o.trackingCarrier, o.trackingSlug,
      o.status, o.receiptStatus, o.wasShipped ? 1 : 0, o.wasDelivered ? 1 : 0,
      o.deliveryDate ? new Date(o.deliveryDate).getTime() : null,
      o.shippedDate ? new Date(o.shippedDate).getTime() : null,
      o.lastTrackingUpdate ? new Date(o.lastTrackingUpdate).getTime() : null,
    );
    for (const it of (o.orderItems || [])) {
      insertItem.run(
        it.id, o.id, String(it.etsyListingId), it.title, it.quantity,
        Math.round(parseFloat(it.price) * 100), it.variation,
      );
    }
  }
})();

console.log(`Inserting ${data.syncLogs.length} sync logs...`);
const insertLog = db.prepare(`
  INSERT OR REPLACE INTO sync_logs (
    id, type, status, started_at, finished_at, orders_synced, error, metadata
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`);
for (const l of data.syncLogs) {
  insertLog.run(
    l.id, l.type, l.status,
    new Date(l.startedAt).getTime(),
    l.finishedAt ? new Date(l.finishedAt).getTime() : null,
    l.ordersSynced ?? 0, l.error ?? null,
    l.metadata ? JSON.stringify(l.metadata) : null,
  );
}

const orderCount = db.prepare("SELECT count(*) as c FROM orders").get().c;
const itemCount = db.prepare("SELECT count(*) as c FROM order_items").get().c;
const userCount = db.prepare("SELECT count(*) as c FROM users").get().c;
const logCount = db.prepare("SELECT count(*) as c FROM sync_logs").get().c;
console.log(`Final counts: orders=${orderCount}, items=${itemCount}, users=${userCount}, sync_logs=${logCount}`);

db.close();
