/**
 * Sync logs repository (Drizzle / D1).
 */
import { desc, eq } from "drizzle-orm";
import { syncLogs, type SyncType, type NewSyncLog } from "../db/schema";
import { getLocalDb, type DB } from "../db";

function db(): DB {
  if (process.env.LOCAL_DB_PATH) return getLocalDb();
  throw new Error("syncLogsRepository: no DB binding");
}

export const syncLogsRepository = {
  async start(type: SyncType) {
    const d = db();
    const id = `sl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const values: NewSyncLog = {
      id,
      type,
      status: "RUNNING",
      startedAt: Date.now(),
    };
    await d.insert(syncLogs).values(values);
    return values;
  },

  async complete(
    id: string,
    data: {
      status: "SUCCESS" | "PARTIAL" | "FAILED";
      ordersSynced?: number;
      errorMessage?: string;
      metadata?: Record<string, unknown>;
    },
  ) {
    const d = db();
    await d
      .update(syncLogs)
      .set({
        status: data.status,
        finishedAt: Date.now(),
        ordersSynced: data.ordersSynced ?? 0,
        error: data.errorMessage ?? null,
        metadata: data.metadata ? JSON.stringify(data.metadata) : null,
      })
      .where(eq(syncLogs.id, id));
  },

  async listRecent(type?: SyncType, limit: number = 20) {
    const d = db();
    const query = d
      .select()
      .from(syncLogs)
      .orderBy(desc(syncLogs.startedAt))
      .limit(limit);
    return type
      ? query.where(eq(syncLogs.type, type))
      : query;
  },

  async getLastByType(type: SyncType) {
    const d = db();
    const rows = await d
      .select()
      .from(syncLogs)
      .where(eq(syncLogs.type, type))
      .orderBy(desc(syncLogs.startedAt))
      .limit(1);
    return rows[0] ?? null;
  },
};
