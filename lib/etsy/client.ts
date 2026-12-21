import { env } from "../env";
import { ApiError, withRetry } from "../retry";
import { etsyLimiter } from "../rate-limit";
import { logger } from "../logger";
import type {
  EtsyReceipt,
  EtsyReceiptsResponse,
  EtsyShop,
  EtsyTokenResponse,
  EtsyUser,
} from "./types";

/**
 * Etsy API v3 client.
 * All requests go through rate limiter + retry middleware.
 *
 * Docs: https://developers.etsy.com/documentation/reference
 */

const API_BASE = "https://api.etsy.com/v3/application";

async function etsyFetch<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PUT" | "DELETE";
    accessToken?: string;
    body?: unknown;
    query?: Record<string, string | number | undefined>;
  } = {},
): Promise<T> {
  const { method = "GET", accessToken, body, query } = options;

  await etsyLimiter.acquire();

  const url = new URL(`${API_BASE}${path}`);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== "") {
        url.searchParams.set(k, String(v));
      }
    }
  }

  const headers: Record<string, string> = {
    "x-api-key": `${env.ETSY_API_KEY}:${env.ETSY_SHARED_SECRET}`,
    Accept: "application/json",
  };
  if (accessToken) {
    headers["Authorization"] = `Bearer ${accessToken}`;
  }
  if (body) {
    headers["Content-Type"] = "application/json";
  }

  return withRetry(async () => {
    const res = await fetch(url.toString(), {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      // Disable Next.js fetch cache for API calls
      cache: "no-store",
    });

    if (!res.ok) {
      const text = await res.text();
      let parsed: unknown = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        // not JSON
      }
      // Build a headers map for ApiError (for retry-after support)
      const resHeaders: Record<string, string> = {};
      res.headers.forEach((value, key) => {
        resHeaders[key.toLowerCase()] = value;
      });
      throw new ApiError(
        `Etsy API ${method} ${path} failed: ${res.status} ${res.statusText}`,
        res.status,
        parsed,
        resHeaders,
      );
    }

    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  });
}

// =====================================================
// OAuth
// =====================================================

export function getAuthorizationUrl(state: string, codeChallenge: string): string {
  // Etsy OAuth requires PKCE even for confidential clients.
  // The code_verifier is sent on the token exchange; code_challenge (S256)
  // is sent on the authorize call.
  const url = new URL("https://www.etsy.com/oauth/connect");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", env.ETSY_REDIRECT_URI);
  url.searchParams.set("scope", [...new Set((env.ETSY_SCOPES + " listings_r listings_w").split(/\s+/).filter(Boolean))].join(" "));
  url.searchParams.set("client_id", env.ETSY_API_KEY);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export async function exchangeCodeForToken(
  code: string,
  codeVerifier: string,
): Promise<EtsyTokenResponse> {
  const res = await fetch(
    "https://api.etsy.com/v3/public/oauth/token",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: env.ETSY_API_KEY,
        client_secret: env.ETSY_SHARED_SECRET,
        code,
        redirect_uri: env.ETSY_REDIRECT_URI,
        code_verifier: codeVerifier,
      }).toString(),
    },
  );

  if (!res.ok) {
    const text = await res.text();
    throw new ApiError(
      `Etsy token exchange failed: ${res.status}`,
      res.status,
      text,
    );
  }

  return (await res.json()) as EtsyTokenResponse;
}

export async function refreshAccessToken(
  refreshToken: string,
): Promise<EtsyTokenResponse> {
  const res = await fetch(
    "https://api.etsy.com/v3/public/oauth/token",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: env.ETSY_API_KEY,
        client_secret: env.ETSY_SHARED_SECRET,
        refresh_token: refreshToken,
      }).toString(),
    },
  );

  if (!res.ok) {
    const text = await res.text();
    throw new ApiError(
      `Etsy token refresh failed: ${res.status}`,
      res.status,
      text,
    );
  }

  return (await res.json()) as EtsyTokenResponse;
}

// =====================================================
// API calls
// =====================================================

export async function getMe(accessToken: string): Promise<EtsyUser> {
  return etsyFetch<EtsyUser>("/users/me", { accessToken });
}

export async function getShop(
  shopId: string | number,
  accessToken: string,
): Promise<EtsyShop> {
  return etsyFetch<EtsyShop>(`/shops/${shopId}`, { accessToken });
}

/**
 * Fetch receipts with automatic pagination.
 * Yields each batch as it arrives.
 *
 * Filters:
 * - minCreated / maxCreated: filter by creation time
 * - minLastModified / maxLastModified: filter by last modification (catches refunds, cancellations)
 */
export async function* iterateReceipts(
  accessToken: string,
  shopId: string | number,
  options: {
    minCreated?: number;
    maxCreated?: number;
    minLastModified?: number;
    maxLastModified?: number;
    wasShipped?: boolean;
    wasDelivered?: boolean;
  } = {},
): AsyncGenerator<EtsyReceipt[], void, void> {
  const limit = 100;
  let offset = 0;
  let total: number | null = null;

  while (total === null || offset < total) {
    const params: Record<string, string | number | undefined> = {
      limit,
      offset,
      was_paid: "true",
    };
    if (options.minCreated) params.min_created = options.minCreated;
    if (options.maxCreated) params.max_created = options.maxCreated;
    if (options.minLastModified) params.min_last_modified = options.minLastModified;
    if (options.maxLastModified) params.max_last_modified = options.maxLastModified;
    if (options.wasShipped !== undefined) params.was_shipped = String(options.wasShipped);
    if (options.wasDelivered !== undefined) params.was_delivered = String(options.wasDelivered);

    const res = await etsyFetch<EtsyReceiptsResponse>(
      `/shops/${shopId}/receipts`,
      { accessToken, query: params },
    );

    if (total === null) total = res.count;
    if (res.results.length === 0) break;

    yield res.results;
    offset += res.results.length;

    // Safety: prevent infinite loop (Etsy offset cap is 12000)
    if (offset > 10000) {
      logger.warn("Reached 10k receipt limit, stopping pagination");
      break;
    }
  }
}

export async function getReceipt(
  shopId: string | number,
  receiptId: number,
  accessToken: string,
): Promise<EtsyReceipt> {
  return etsyFetch<EtsyReceipt>(
    `/shops/${shopId}/receipts/${receiptId}`,
    { accessToken },
  );
}

// Listing management uses form encoding for Etsy's updateListing endpoint.
export interface ManagedListing {
  listing_id: number;
  shop_id: number;
  title: string;
  description: string;
  tags: string[];
  state: string;
  url?: string;
  images?: { listing_image_id: number; url_570xN?: string; url_fullxfull?: string; rank: number }[];
}

export async function listShopListings(shopId: string, token: string, offset = 0) {
  return etsyFetch<{ count: number; results: ManagedListing[] }>(
    `/shops/${shopId}/listings`,
    { accessToken: token, query: { state: "active", limit: 50, offset, includes: "Images" } },
  );
}

export async function getManagedListing(id: string, token: string) {
  return etsyFetch<ManagedListing>(`/listings/${id}`, {
    accessToken: token, query: { includes: "Images" },
  });
}

async function listingWrite<T>(
  path: string, token: string, method: "PATCH" | "POST", body: URLSearchParams | FormData,
): Promise<T> {
  await etsyLimiter.acquire();
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      "x-api-key": `${env.ETSY_API_KEY}:${env.ETSY_SHARED_SECRET}`,
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
    body,
    cache: "no-store",
  });
  if (!response.ok) {
    throw new ApiError(`Etsy write failed (${response.status})`, response.status);
  }
  return (await response.json()) as T;
}

export async function updateManagedListing(
  shopId: string, id: string, token: string,
  changes: { title?: string; description?: string; tags?: string[] },
) {
  const body = new URLSearchParams();
  if (changes.title !== undefined) body.set("title", changes.title);
  if (changes.description !== undefined) body.set("description", changes.description);
  if (changes.tags !== undefined) body.set("tags", changes.tags.join(","));
  return listingWrite<ManagedListing>(`/shops/${shopId}/listings/${id}`, token, "PATCH", body);
}

export async function uploadManagedImage(shopId: string, id: string, token: string, file: File, rank?: number) {
  const body = new FormData();
  body.set("image", file);
  if (rank !== undefined) body.set("rank", String(rank));
  body.set("overwrite", "false");
  return listingWrite<unknown>(`/shops/${shopId}/listings/${id}/images`, token, "POST", body);
}

export async function activateManagedListing(shopId: string, id: string, token: string) {
  return listingWrite<ManagedListing>(`/shops/${shopId}/listings/${id}`, token, "PATCH", new URLSearchParams({ state: "active" }));
}

export async function moveManagedImage(shopId: string, id: string, token: string, imageId: number, rank: number) {
  return listingWrite<unknown>(`/shops/${shopId}/listings/${id}/images`, token, "POST",
    new URLSearchParams({ listing_image_id: String(imageId), rank: String(rank), overwrite: "false" }));
}
