/**
 * Tracking events repository (Drizzle / D1).
 */
import { desc, eq, and, count } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { trackingEvents, type NewTrackingEvent, type TrackingEvent, type OrderStatus } from "../db/schema";
import { getLocalDb } from "../db";

type RepoDB = BetterSQLite3Database<any>;
let _db: RepoDB | null = null;
function db(): RepoDB {
  if (_db) return _db;
  _db = getLocalDb() as any;
  return _db as RepoDB;
}

export const trackingRepository = {
  async create(data: {
    orderId: string;
    status: string;        // raw 17TRACK tag
    appStatus: OrderStatus; // mapped status
    description: string;
    location?: string | null;
    eventDate: Date;
  }) {
    const d = db();
    const id = `te_${data.orderId}_${data.eventDate.getTime()}_${Math.random().toString(36).slice(2, 6)}`;
    const values: NewTrackingEvent = {
      id,
      orderId: data.orderId,
      status: data.status,
      appStatus: data.appStatus,
      description: data.description,
      location: data.location ?? null,
      eventDate: data.eventDate.getTime(),
    };
    try {
      await d.insert(trackingEvents).values(values);
    } catch (e) {
      // Duplicate (unique index on orderId+eventDate+status+location) — ignore
      if (!(e instanceof Error && e.message.includes("UNIQUE"))) throw e;
    }
    return values;
  },

  async listForOrder(orderId: string) {
    const d = db();
    return d
      .select()
      .from(trackingEvents)
      .where(eq(trackingEvents.orderId, orderId))
      .orderBy(desc(trackingEvents.eventDate));
  },

  async getLatestForOrder(orderId: string) {
    const d = db();
    const rows = await d
      .select()
      .from(trackingEvents)
      .where(eq(trackingEvents.orderId, orderId))
      .orderBy(desc(trackingEvents.eventDate))
      .limit(1);
    return rows[0] ?? null;
  },

  async count() {
    const d = db();
    const rows: any = await d
      .select({ c: count() })
      .from(trackingEvents);
    return rows[0]?.c ?? 0;
  },
};
