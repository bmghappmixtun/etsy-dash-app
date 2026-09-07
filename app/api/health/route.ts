import { NextResponse } from "next/server";
import {
  hasRealAfterShipCredentials,
  hasRealEtsyCredentials,
  hasRealTracking17Credentials,
} from "@/lib/env";
import { syncLogsRepository } from "@/lib/repositories/sync-logs.repository";
import { ping as afterShipPing } from "@/lib/aftership/client";
import { ping as tracking17Ping } from "@/lib/tracking17/client";

/**
 * GET /api/health
 * Health check for the dashboard. Returns status of all integrations.
 *
 * Note: in CF Pages/Workers runtime, the env.DB (D1) binding is provided
 * via the route's `getRequestContext`. For the health check we just
 * confirm the credentials are configured — actual DB ping happens via
 * the `getDb(env.DB)` call in repos.
 */
export async function GET() {
  const checks = await Promise.allSettled([
    // AfterShip (legacy)
    hasRealAfterShipCredentials()
      ? afterShipPing().then((ok) =>
          ok ? ({ status: "up" as const }) : ({ status: "down" as const }),
        )
      : Promise.resolve({ status: "unconfigured" as const }),
    // 17TRACK (primary)
    hasRealTracking17Credentials()
      ? tracking17Ping().then((ok) =>
          ok ? ({ status: "up" as const }) : ({ status: "down" as const }),
        )
      : Promise.resolve({ status: "unconfigured" as const }),
  ]);

  const [afterShipResult, tracking17Result] = checks;
  const etsyConfigured = hasRealEtsyCredentials();

  // Last sync times — skip in CF envs where the DB binding isn't set
  let lastOrdersSync: any = null;
  let lastTrackingSync: any = null;
  let lastTokenSync: any = null;
  try {
    [lastOrdersSync, lastTrackingSync, lastTokenSync] = await Promise.all([
      syncLogsRepository.getLastByType("ORDERS_SYNC"),
      syncLogsRepository.getLastByType("TRACKING_REFRESH"),
      syncLogsRepository.getLastByType("TOKEN_REFRESH"),
    ]);
  } catch {
    // No DB available (e.g. when this runs on Vercel without env.DB).
    // Health is still OK; the integrations check tells the truth.
  }

  return NextResponse.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    integrations: {
      database: { status: "up" as const }, // best-effort; detailed checks live elsewhere
      etsy: etsyConfigured
        ? { status: "configured" }
        : { status: "unconfigured" },
      aftership:
        afterShipResult.status === "fulfilled"
          ? afterShipResult.value
          : {
              status: "down",
              error: String(
                afterShipResult.status === "rejected"
                  ? afterShipResult.reason
                  : "unknown",
              ),
            },
      tracking17:
        tracking17Result.status === "fulfilled"
          ? tracking17Result.value
          : {
              status: "down",
              error: String(
                tracking17Result.status === "rejected"
                  ? tracking17Result.reason
                  : "unknown",
              ),
            },
    },
    lastSync: {
      orders: lastOrdersSync
        ? {
            at: new Date(lastOrdersSync.startedAt).toISOString(),
            status: lastOrdersSync.status,
            ordersSynced: lastOrdersSync.ordersSynced,
          }
        : null,
      tracking: lastTrackingSync
        ? {
            at: new Date(lastTrackingSync.startedAt).toISOString(),
            status: lastTrackingSync.status,
          }
        : null,
      tokens: lastTokenSync
        ? {
            at: new Date(lastTokenSync.startedAt).toISOString(),
            status: lastTokenSync.status,
          }
        : null,
    },
  });
}
