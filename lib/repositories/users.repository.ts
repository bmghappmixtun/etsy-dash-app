/**
 * Users repository (Drizzle / D1).
 */
import { eq } from "drizzle-orm";
import { users, type User, type NewUser } from "../db/schema";
import { getDb, getLocalDb, type DB } from "../db";

function db(): DB {
  // In CF runtime, the route provides its own env-bound DB.
  // In scripts/jobs, fall back to local better-sqlite3.
  if (process.env.DB_PATH || process.env.LOCAL_DB_PATH) return getLocalDb();
  throw new Error("usersRepository: no DB binding provided (call from a CF route with env.DB)");
}

export const usersRepository = {
  async findFirst(): Promise<User | null> {
    const rows = await db().select().from(users).limit(1);
    return rows[0] ?? null;
  },

  async findById(id: string): Promise<User | null> {
    const rows = await db().select().from(users).where(eq(users.id, id)).limit(1);
    return rows[0] ?? null;
  },

  async create(data: NewUser): Promise<User> {
    const rows = await db().insert(users).values(data).returning();
    return rows[0];
  },

  async updateTokens(
    id: string,
    tokens: {
      accessToken: string;
      accessTokenIv: string;
      accessTokenAuth: string;
      refreshToken: string;
      refreshTokenIv: string;
      refreshTokenAuth: string;
      tokenExpiresAt: Date;
    }
  ): Promise<User> {
    const rows = await db()
      .update(users)
      .set({
        accessToken: tokens.accessToken,
        accessTokenIv: tokens.accessTokenIv,
        accessTokenAuth: tokens.accessTokenAuth,
        refreshToken: tokens.refreshToken,
        refreshTokenIv: tokens.refreshTokenIv,
        refreshTokenAuth: tokens.refreshTokenAuth,
        tokenExpiresAt: tokens.tokenExpiresAt.getTime(),
        updatedAt: Date.now(),
      })
      .where(eq(users.id, id))
      .returning();
    return rows[0];
  },
};
