/**
 * Drizzle schema for D1 (SQLite at the edge).
 *
 * Migration notes from Prisma PostgreSQL:
 * - `Decimal(10,2)` → `INTEGER` (cents) — multiply by 100 on write, divide on read
 * - `BigInt` (etsyReceiptId, etsyListingId, shopId, etsyUserId) → `TEXT` (SQLite has no native int64 in JS-land)
 * - `DateTime` → `INTEGER` (Unix milliseconds)
 * - Enums (OrderStatus, SyncType) → `TEXT` with CHECK constraint at app layer
 * - `@@index` → explicit `index()`
 */
import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { relations, sql } from "drizzle-orm";

// =====================================================
// User (single user app — Etsy's OAuth tokens)
// =====================================================
export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    etsyUserId: text("etsy_user_id").notNull(), // was BigInt → TEXT
    shopId: text("shop_id").notNull(),            // was BigInt → TEXT
    shopName: text("shop_name"),

    // Encrypted OAuth tokens (AES-256-GCM)
    accessToken: text("access_token").notNull(),
    refreshToken: text("refresh_token").notNull(),
    accessTokenIv: text("access_token_iv").notNull(),
    refreshTokenIv: text("refresh_token_iv").notNull(),
    accessTokenAuth: text("access_token_auth").notNull(),
    refreshTokenAuth: text("refresh_token_auth").notNull(),
    tokenExpiresAt: integer("token_expires_at").notNull(), // Unix ms
    scopes: text("scopes").notNull(), // CSV

    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => ({
    etsyUserIdIdx: uniqueIndex("users_etsy_user_id_idx").on(t.etsyUserId),
    shopIdIdx: uniqueIndex("users_shop_id_idx").on(t.shopId),
  })
);

// =====================================================
// OrderStatus (as text union, enforced in app)
// =====================================================
export const ORDER_STATUSES = [
  "DELIVERED",
  "IN_TRANSIT",
  "EXCEPTION",
  "PRE_TRANSIT",
  "FAILED_ATTEMPT",
  "AVAILABLE_FOR_PICKUP",
  "UNKNOWN",
  "OUT_FOR_DELIVERY",
  "CUSTOMS_HOLD",
  "RETURNING",
  "RETURNED",
  "DAMAGED",
  "LOST",
  "REJECTED",
  "DESTROYED",
  "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

// =====================================================
// Order
// =====================================================
export const orders = sqliteTable(
  "orders",
  {
    id: text("id").primaryKey(),
    etsyReceiptId: text("etsy_receipt_id").notNull(), // was BigInt → TEXT
    buyerName: text("buyer_name").notNull(),
    buyerEmail: text("buyer_email"),
    country: text("country").notNull(),         // ISO-3166-1 alpha-2
    countryName: text("country_name").notNull(), // Resolved
    priceCents: integer("price_cents").notNull(), // was Decimal(10,2) → INTEGER cents
    currency: text("currency").notNull(),        // ISO-4217
    createdAt: integer("created_at").notNull(),  // Unix ms

    // Tracking
    trackingNumber: text("tracking_number"),
    trackingCarrier: text("tracking_carrier"),
    trackingSlug: text("tracking_slug"),
    status: text("status").notNull().default("UNKNOWN").$type<OrderStatus>(),
    receiptStatus: text("receipt_status"), // Etsy's raw: "paid", "Completed", etc.
    wasShipped: integer("was_shipped", { mode: "boolean" }).notNull().default(false),
    wasDelivered: integer("was_delivered", { mode: "boolean" }).notNull().default(false),
    deliveryDate: integer("delivery_date"), // Unix ms
    shippedDate: integer("shipped_date"),   // Unix ms
    lastTrackingUpdate: integer("last_tracking_update"), // Unix ms
  },
  (t) => ({
    etsyReceiptIdIdx: uniqueIndex("orders_etsy_receipt_id_idx").on(t.etsyReceiptId),
    createdAtIdx: index("orders_created_at_idx").on(t.createdAt),
    statusIdx: index("orders_status_idx").on(t.status),
    countryIdx: index("orders_country_idx").on(t.country),
    trackingCarrierIdx: index("orders_tracking_carrier_idx").on(t.trackingCarrier),
    deliveryDateIdx: index("orders_delivery_date_idx").on(t.deliveryDate),
    lastTrackingUpdateIdx: index("orders_last_tracking_update_idx").on(t.lastTrackingUpdate),
    receiptStatusIdx: index("orders_receipt_status_idx").on(t.receiptStatus),
  })
);

// =====================================================
// OrderItem
// =====================================================
export const orderItems = sqliteTable(
  "order_items",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    etsyListingId: text("etsy_listing_id").notNull(), // was BigInt → TEXT
    title: text("title").notNull(),
    quantity: integer("quantity").notNull(),
    priceCents: integer("price_cents").notNull(), // cents
    variation: text("variation"),
  },
  (t) => ({
    orderIdIdx: index("order_items_order_id_idx").on(t.orderId),
    etsyListingIdIdx: index("order_items_etsy_listing_id_idx").on(t.etsyListingId),
  })
);

// =====================================================
// TrackingEvent
// =====================================================
export const trackingEvents = sqliteTable(
  "tracking_events",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    status: text("status").notNull(),       // 17TRACK raw tag
    appStatus: text("app_status").notNull().$type<OrderStatus>(),
    description: text("description").notNull(),
    location: text("location"),
    eventDate: integer("event_date").notNull(), // Unix ms
  },
  (t) => ({
    orderIdIdx: index("tracking_events_order_id_idx").on(t.orderId),
    eventDateIdx: index("tracking_events_event_date_idx").on(t.eventDate),
    // Unique on (orderId, eventDate, status, location) — same as Prisma's @@unique
    dedupIdx: uniqueIndex("tracking_events_dedup_idx").on(t.orderId, t.eventDate, t.status, t.location),
  })
);

// =====================================================
// SyncLog
// =====================================================
export const SYNC_TYPES = [
  "ORDERS_SYNC",
  "TRACKING_REFRESH",
  "TRACKING_REFRESH_BATCH",
  "TRACKING_WEBHOOK",
  "TOKEN_REFRESH",
  "DAILY_METRICS",
] as const;
export type SyncType = (typeof SYNC_TYPES)[number];

export const syncLogs = sqliteTable(
  "sync_logs",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull().$type<SyncType>(),
    status: text("status").notNull(), // "RUNNING" | "SUCCESS" | "PARTIAL" | "FAILED"
    startedAt: integer("started_at").notNull(),
    finishedAt: integer("finished_at"),
    ordersSynced: integer("orders_synced").notNull().default(0),
    error: text("error"),
    metadata: text("metadata"), // JSON
  },
  (t) => ({
    typeStartedAtIdx: index("sync_logs_type_started_at_idx").on(t.type, t.startedAt),
    statusStartedAtIdx: index("sync_logs_status_started_at_idx").on(t.status, t.startedAt),
  })
);

// =====================================================
// DailyMetric
// =====================================================
export const dailyMetrics = sqliteTable(
  "daily_metrics",
  {
    id: text("id").primaryKey(),
    date: text("date").notNull(), // YYYY-MM-DD
    orders: integer("orders").notNull().default(0),
    revenueCents: integer("revenue_cents").notNull().default(0), // cents
    delivered: integer("delivered").notNull().default(0),
    inTransit: integer("in_transit").notNull().default(0),
    exceptions: integer("exceptions").notNull().default(0),
    createdAt: integer("created_at").notNull(),
  },
  (t) => ({
    dateIdx: uniqueIndex("daily_metrics_date_idx").on(t.date),
  })
);

// =====================================================
// Relations (Drizzle's `with` queries)
// =====================================================
export const ordersRelations = relations(orders, ({ many }) => ({
  orderItems: many(orderItems),
  trackingEvents: many(trackingEvents),
}));

export const orderItemsRelations = relations(orderItems, ({ one }) => ({
  order: one(orders, { fields: [orderItems.orderId], references: [orders.id] }),
}));

export const trackingEventsRelations = relations(trackingEvents, ({ one }) => ({
  order: one(orders, { fields: [trackingEvents.orderId], references: [orders.id] }),
}));

// =====================================================
// Inferred row types
// =====================================================
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Order = typeof orders.$inferSelect;
export type NewOrder = typeof orders.$inferInsert;
export type OrderItem = typeof orderItems.$inferSelect;
export type NewOrderItem = typeof orderItems.$inferInsert;
export type TrackingEvent = typeof trackingEvents.$inferSelect;
export type NewTrackingEvent = typeof trackingEvents.$inferInsert;
export type SyncLog = typeof syncLogs.$inferSelect;
export type NewSyncLog = typeof syncLogs.$inferInsert;
export type DailyMetric = typeof dailyMetrics.$inferSelect;
export type NewDailyMetric = typeof dailyMetrics.$inferInsert;
