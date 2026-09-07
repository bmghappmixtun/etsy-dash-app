/**
 * Orders repository (Drizzle / D1).
 *
 * Notes from Prisma migration:
 * - `price` (Decimal) → `priceCents` (Int). Convert at boundaries.
 * - `etsyReceiptId` (BigInt) → `text`. Compare as string.
 * - `createdAt`/`lastTrackingUpdate`/etc. (DateTime) → Int ms. Drizzle returns
 *   numbers; convert to Date on read for ergonomics.
 * - Status enums are TEXT — Drizzle's `.$type<>()`
 */
import { and, asc, desc, eq, gte, inArray, like, lte, sql, or, count, sum } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { orders, orderItems, trackingEvents, type Order, type OrderItem, type TrackingEvent, type OrderStatus } from "../db/schema";
import { getLocalDb } from "../db";

// Use the better-sqlite3 type for repository code. In CF runtime, the
// schema is identical; the queries are compatible. We cast at the route
// boundary (`getDb(env.DB)` in route handlers) where D1 specifics matter.
type RepoDB = BetterSQLite3Database<any>;
let _db: RepoDB | null = null;
function db(): RepoDB {
  if (_db) return _db;
  _db = getLocalDb() as any;
  return _db as RepoDB;
}

// Helpers: convert Int ms → Date, Date → Int ms
const toDate = (ms: number | null | undefined): Date | null => (ms == null ? null : new Date(ms));
const toMs = (d: Date | null | undefined): number | null => (d == null ? null : d.getTime());

/**
 * Wire-format row (what the UI/API receives): Date objects instead of int ms,
 * price as decimal (not cents).
 */
export interface OrderDTO {
  id: string;
  etsyReceiptId: string;
  buyerName: string;
  buyerEmail: string | null;
  country: string;
  countryName: string;
  price: number; // decimal
  currency: string;
  createdAt: Date;
  trackingNumber: string | null;
  trackingCarrier: string | null;
  trackingSlug: string | null;
  status: OrderStatus;
  receiptStatus: string | null;
  wasShipped: boolean;
  wasDelivered: boolean;
  deliveryDate: Date | null;
  shippedDate: Date | null;
  lastTrackingUpdate: Date | null;
}

function toDTO(row: Order, items: OrderItem[] = [], events: TrackingEvent[] = []): OrderDTO & { orderItems: OrderItem[]; trackingEvents: TrackingEvent[] } {
  return {
    id: row.id,
    etsyReceiptId: row.etsyReceiptId,
    buyerName: row.buyerName,
    buyerEmail: row.buyerEmail,
    country: row.country,
    countryName: row.countryName,
    price: row.priceCents / 100,
    currency: row.currency,
    createdAt: new Date(row.createdAt),
    trackingNumber: row.trackingNumber,
    trackingCarrier: row.trackingCarrier,
    trackingSlug: row.trackingSlug,
    status: row.status,
    receiptStatus: row.receiptStatus,
    wasShipped: row.wasShipped,
    wasDelivered: row.wasDelivered,
    deliveryDate: toDate(row.deliveryDate),
    shippedDate: toDate(row.shippedDate),
    lastTrackingUpdate: toDate(row.lastTrackingUpdate),
    orderItems: items,
    trackingEvents: events,
  };
}

export interface OrdersListFilters {
  startDate?: Date;
  endDate?: Date;
  country?: string;
  status?: OrderStatus;
  carrier?: string;
  search?: string;
  page?: number;
  pageSize?: number;
  sortBy?: "createdAt" | "deliveryDate" | "lastTrackingUpdate" | "price";
  sortOrder?: "asc" | "desc";
}

export const ordersRepository = {
  async upsert(data: {
    etsyReceiptId: bigint | string | number;
    buyerName: string;
    buyerEmail?: string | null;
    country: string;
    countryName: string;
    price: number;
    currency: string;
    createdAt: Date;
    trackingNumber?: string | null;
    trackingCarrier?: string | null;
    trackingSlug?: string | null;
    status: OrderStatus;
    receiptStatus?: string | null;
    wasShipped?: boolean;
    wasDelivered?: boolean;
    deliveryDate?: Date | null;
    shippedDate?: Date | null;
    lastTrackingUpdate?: Date | null;
    items: {
      etsyListingId: bigint | string | number;
      title: string;
      quantity: number;
      price: number;
      variation?: string | null;
    }[];
  }) {
    const d = db();
    const now = Date.now();
    const id = `cuid_${data.etsyReceiptId}_${now}`; // simple deterministic id

    // Drizzle doesn't have a portable upsert across all drivers;
    // do it in a transaction: try update, else insert.
    return d.transaction(async (tx) => {
      const existing = await tx
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.etsyReceiptId, String(data.etsyReceiptId)))
        .limit(1);

      const orderValues = {
        id: existing[0]?.id ?? id,
        etsyReceiptId: String(data.etsyReceiptId),
        buyerName: data.buyerName,
        buyerEmail: data.buyerEmail ?? null,
        country: data.country,
        countryName: data.countryName,
        priceCents: Math.round(data.price * 100),
        currency: data.currency,
        createdAt: data.createdAt.getTime(),
        trackingNumber: data.trackingNumber ?? null,
        trackingCarrier: data.trackingCarrier ?? null,
        trackingSlug: data.trackingSlug ?? null,
        status: data.status,
        receiptStatus: data.receiptStatus ?? null,
        wasShipped: data.wasShipped ?? false,
        wasDelivered: data.wasDelivered ?? false,
        deliveryDate: toMs(data.deliveryDate),
        shippedDate: toMs(data.shippedDate),
        lastTrackingUpdate: toMs(data.lastTrackingUpdate),
      };

      let orderId: string;
      if (existing[0]) {
        await tx.update(orders).set(orderValues).where(eq(orders.id, existing[0].id));
        orderId = existing[0].id;
      } else {
        const inserted = await tx.insert(orders).values(orderValues).returning({ id: orders.id });
        orderId = inserted[0].id;
      }

      // Replace items
      await tx.delete(orderItems).where(eq(orderItems.orderId, orderId));
      if (data.items.length > 0) {
        await tx.insert(orderItems).values(
          data.items.map((it) => ({
            id: `${orderId}_${it.etsyListingId}_${Math.random().toString(36).slice(2, 8)}`,
            orderId,
            etsyListingId: String(it.etsyListingId),
            title: it.title,
            quantity: it.quantity,
            priceCents: Math.round(it.price * 100),
            variation: it.variation ?? null,
          })),
        );
      }

      return { id: orderId };
    });
  },

  async findByEtsyReceiptId(receiptId: string | number | bigint): Promise<OrderDTO | null> {
    const d = db();
    const rows = await d
      .select()
      .from(orders)
      .where(eq(orders.etsyReceiptId, String(receiptId)))
      .limit(1);
    if (!rows[0]) return null;
    const items = await d.select().from(orderItems).where(eq(orderItems.orderId, rows[0].id));
    return toDTO(rows[0], items);
  },

  async findById(id: string) {
    const d = db();
    const rows = await d.select().from(orders).where(eq(orders.id, id)).limit(1);
    if (!rows[0]) return null;
    const items = await d.select().from(orderItems).where(eq(orderItems.orderId, rows[0].id));
    const events = await d
      .select()
      .from(trackingEvents)
      .where(eq(trackingEvents.orderId, rows[0].id))
      .orderBy(desc(trackingEvents.eventDate));
    return toDTO(rows[0], items, events);
  },

  async findByTrackingNumber(trackingNumber: string) {
    const d = db();
    const rows = await d
      .select()
      .from(orders)
      .where(eq(orders.trackingNumber, trackingNumber))
      .limit(1);
    if (!rows[0]) return null;
    return rows[0];
  },

  async list(filters: OrdersListFilters = {}) {
    const {
      startDate, endDate, country, status, carrier, search,
      page = 1, pageSize = 25,
      sortBy = "createdAt", sortOrder = "desc",
    } = filters;

    const d = db();
    const where = and(
      startDate ? gte(orders.createdAt, startDate.getTime()) : undefined,
      endDate ? lte(orders.createdAt, endDate.getTime()) : undefined,
      country ? eq(orders.country, country) : undefined,
      status ? eq(orders.status, status) : undefined,
      carrier ? eq(orders.trackingCarrier, carrier) : undefined,
      search
        ? or(
            like(orders.buyerName, `%${search}%`),
            like(orders.trackingNumber, `%${search}%`),
          )
        : undefined,
    );

    const orderCol = {
      createdAt: orders.createdAt,
      deliveryDate: orders.deliveryDate,
      lastTrackingUpdate: orders.lastTrackingUpdate,
      price: orders.priceCents,
    }[sortBy];
    const direction = sortOrder === "asc" ? asc(orderCol) : desc(orderCol);

    const [items, totalResult] = await Promise.all([
      d
        .select()
        .from(orders)
        .where(where)
        .orderBy(direction)
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      d.select({ c: count() }).from(orders).where(where) as any,
    ]);

    // Hydrate items + last tracking event for each
    const hydrated = await Promise.all(
      items.map(async (o) => {
        const its = await d.select().from(orderItems).where(eq(orderItems.orderId, o.id));
        const evs = await d
          .select()
          .from(trackingEvents)
          .where(eq(trackingEvents.orderId, o.id))
          .orderBy(desc(trackingEvents.eventDate))
          .limit(1);
        return toDTO(o, its, evs);
      })
    );

    return {
      items: hydrated,
      total: totalResult[0]?.c ?? 0,
      page,
      pageSize,
      totalPages: Math.ceil((totalResult[0]?.c ?? 0) / pageSize),
    };
  },

  async getStatusCounts(filters: { startDate?: Date; endDate?: Date } = {}) {
    const d = db();
    const where = and(
      filters.startDate ? gte(orders.createdAt, filters.startDate.getTime()) : undefined,
      filters.endDate ? lte(orders.createdAt, filters.endDate.getTime()) : undefined,
    );
    const rows = await d
      .select({ status: orders.status, c: count() })
      .from(orders)
      .where(where)
      .groupBy(orders.status);
    const out: Record<string, number> = {};
    for (const r of rows) out[r.status] = r.c;
    return out as Record<OrderStatus, number> & Record<string, number>;
  },

  async listForTrackingRefresh(limit = 50) {
    const d = db();
    const oneHourAgo = Date.now() - 60 * 60 * 1000;
    return d
      .select()
      .from(orders)
      .where(
        and(
          sql`${orders.trackingNumber} IS NOT NULL`,
          eq(orders.wasDelivered, false),
          sql`${orders.receiptStatus} NOT IN ('Completed', 'completed', 'Canceled', 'canceled')`,
          sql`${orders.status} != 'DELIVERED'`,
          or(
            sql`${orders.lastTrackingUpdate} IS NULL`,
            lte(orders.lastTrackingUpdate, oneHourAgo),
          ),
        ),
      )
      .orderBy(asc(orders.lastTrackingUpdate))
      .limit(limit);
  },

  async update(id: string, data: Partial<{
    status: OrderStatus;
    trackingNumber: string | null;
    trackingCarrier: string | null;
    trackingSlug: string | null;
    receiptStatus: string | null;
    wasShipped: boolean;
    wasDelivered: boolean;
    deliveryDate: Date | null;
    shippedDate: Date | null;
    lastTrackingUpdate: Date | null;
  }>) {
    const d = db();
    const update: Record<string, unknown> = {};
    if (data.status !== undefined) update.status = data.status;
    if (data.trackingNumber !== undefined) update.trackingNumber = data.trackingNumber;
    if (data.trackingCarrier !== undefined) update.trackingCarrier = data.trackingCarrier;
    if (data.trackingSlug !== undefined) update.trackingSlug = data.trackingSlug;
    if (data.receiptStatus !== undefined) update.receiptStatus = data.receiptStatus;
    if (data.wasShipped !== undefined) update.wasShipped = data.wasShipped;
    if (data.wasDelivered !== undefined) update.wasDelivered = data.wasDelivered;
    if (data.deliveryDate !== undefined) update.deliveryDate = toMs(data.deliveryDate);
    if (data.shippedDate !== undefined) update.shippedDate = toMs(data.shippedDate);
    if (data.lastTrackingUpdate !== undefined) update.lastTrackingUpdate = toMs(data.lastTrackingUpdate);
    await d.update(orders).set(update).where(eq(orders.id, id));
  },

  // ============================================
  // Analytics helpers
  // ============================================

  async getTotalRevenue(filters: { startDate?: Date; endDate?: Date } = {}) {
    const d = db();
    const where = and(
      filters.startDate ? gte(orders.createdAt, filters.startDate.getTime()) : undefined,
      filters.endDate ? lte(orders.createdAt, filters.endDate.getTime()) : undefined,
    );
    const rows = await d
      .select({
        total: sum(orders.priceCents),
        count: count(),
      })
      .from(orders)
      .where(where);
    const cents = Number(rows[0]?.total ?? 0);
    return {
      total: cents / 100,
      count: rows[0]?.count ?? 0,
    };
  },

  async getAverageDeliveryDays(filters: { startDate?: Date; endDate?: Date } = {}) {
    const d = db();
    const where = and(
      filters.startDate ? gte(orders.createdAt, filters.startDate.getTime()) : undefined,
      filters.endDate ? lte(orders.createdAt, filters.endDate.getTime()) : undefined,
      sql`${orders.shippedDate} IS NOT NULL`,
      sql`${orders.deliveryDate} IS NOT NULL`,
    );
    const rows = await d
      .select({
        avgMs: sql<number>`AVG(${orders.deliveryDate} - ${orders.shippedDate})`,
        c: count(),
      })
      .from(orders)
      .where(where);
    const avgMs = Number(rows[0]?.avgMs ?? 0);
    if (!rows[0]?.c) return null;
    return avgMs / (1000 * 60 * 60 * 24);
  },

  async getCountryCounts(filters: { startDate?: Date; endDate?: Date } = {}) {
    const d = db();
    const where = and(
      filters.startDate ? gte(orders.createdAt, filters.startDate.getTime()) : undefined,
      filters.endDate ? lte(orders.createdAt, filters.endDate.getTime()) : undefined,
    );
    const rows = await d
      .select({ country: orders.country, countryName: orders.countryName, c: count() })
      .from(orders)
      .where(where)
      .groupBy(orders.country, orders.countryName);
    return rows.map((r) => ({
      country: r.country,
      countryName: r.countryName,
      count: r.c,
    }));
  },

  async getCarrierCounts(filters: { startDate?: Date; endDate?: Date } = {}) {
    const d = db();
    const where = and(
      filters.startDate ? gte(orders.createdAt, filters.startDate.getTime()) : undefined,
      filters.endDate ? lte(orders.createdAt, filters.endDate.getTime()) : undefined,
      sql`${orders.trackingCarrier} IS NOT NULL`,
    );
    const rows = await d
      .select({ carrier: orders.trackingCarrier, c: count() })
      .from(orders)
      .where(where)
      .groupBy(orders.trackingCarrier);
    return rows.map((r) => ({ carrier: r.carrier, count: r.c }));
  },

  async listForTimeSeries(days: number) {
    const d = db();
    const start = Date.now() - days * 24 * 60 * 60 * 1000;
    return d
      .select()
      .from(orders)
      .where(gte(orders.createdAt, start))
      .orderBy(orders.createdAt);
  },

  async listForTrackingPush(limit: number = 100) {
    const d = db();
    return d
      .select()
      .from(orders)
      .where(
        and(
          sql`${orders.trackingNumber} IS NOT NULL`,
          sql`${orders.trackingSlug} IS NULL`,
        ),
      )
      .limit(limit);
  },
};

// Re-export for callers that need the raw row type
export type { Order };
