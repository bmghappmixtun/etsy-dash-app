/**
 * Daily metrics repository (Drizzle / D1).
 *
 * DailyMetric columns in D1: orders, revenue_cents, delivered, in_transit,
 * exceptions, created_at. We use a unique index on `date` to support upsert.
 */
import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import { dailyMetrics, type DailyMetric } from "../db/schema";
import { getLocalDb, type DB } from "../db";

function db(): DB {
  if (process.env.LOCAL_DB_PATH) return getLocalDb();
  throw new Error("dailyMetricsRepository: no DB binding");
}

function rowToDTO(row: DailyMetric) {
  return {
    date: new Date(row.date),
    totalOrders: row.orders,
    delivered: row.delivered,
    inTransit: row.inTransit,
    exception: row.exceptions,
    revenueCents: row.revenueCents,
  };
}

export const dailyMetricsRepository = {
  async upsert(data: {
    date: Date;
    totalOrders: number;
    delivered: number;
    inTransit: number;
    exception: number;
    preTransit: number;
    failedAttempt: number;
    availablePickup: number;
    avgDeliveryDays: number | null;
    totalRevenue: number; // decimal, will be converted to cents
    byCountry: Record<string, number>;
    byCarrier: Record<string, number>;
  }) {
    const d = db();
    const dateStr = data.date.toISOString().slice(0, 10); // YYYY-MM-DD
    const existing = await d
      .select()
      .from(dailyMetrics)
      .where(eq(dailyMetrics.date, dateStr))
      .limit(1);
    const values = {
      id: existing[0]?.id ?? `dm_${dateStr}`,
      date: dateStr,
      orders: data.totalOrders,
      revenueCents: Math.round(data.totalRevenue * 100),
      delivered: data.delivered,
      inTransit: data.inTransit,
      exceptions: data.exception,
      createdAt: existing[0]?.createdAt ?? Date.now(),
    };
    if (existing[0]) {
      await d.update(dailyMetrics).set(values).where(eq(dailyMetrics.id, existing[0].id));
    } else {
      await d.insert(dailyMetrics).values(values);
    }
  },

  async findInRange(start: Date, end: Date) {
    const d = db();
    const startStr = start.toISOString().slice(0, 10);
    const endStr = end.toISOString().slice(0, 10);
    const rows = await d
      .select()
      .from(dailyMetrics)
      .where(and(gte(dailyMetrics.date, startStr), lte(dailyMetrics.date, endStr)))
      .orderBy(dailyMetrics.date);
    return rows.map(rowToDTO);
  },

  async getLatest() {
    const d = db();
    const rows = await d.select().from(dailyMetrics).orderBy(desc(dailyMetrics.date)).limit(1);
    return rows[0] ? rowToDTO(rows[0]) : null;
  },
};
