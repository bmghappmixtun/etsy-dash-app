import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";
import { usersRepository } from "@/lib/repositories/users.repository";
import { authService } from "@/lib/services/auth.service";
import { getManagedListing } from "@/lib/etsy/client";
import { env, hasRealEtsyCredentials } from "@/lib/env";
import { ApiError } from "@/lib/retry";

export class ListingAccessError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function validateListingId(id: string) {
  if (!/^[1-9][0-9]{0,17}$/.test(id)) {
    throw new ListingAccessError(400, "Invalid listing ID.");
  }
}

export function requireSameOrigin(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (!origin || origin !== new URL(env.NEXT_PUBLIC_APP_URL).origin) {
    throw new ListingAccessError(403, "Invalid request origin.");
  }
}

export async function listingAccess() {
  const session = await getSessionUser();
  if (!session) throw new ListingAccessError(401, "Sign in to continue.");
  if (!hasRealEtsyCredentials()) throw new ListingAccessError(400, "Configure Etsy credentials first.");
  const user = await usersRepository.findById(session.id);
  if (!user || user.etsyUserId !== env.ETSY_USER_ID || user.shopId !== env.ETSY_SHOP_ID) {
    throw new ListingAccessError(403, "This shop is not configured for this app.");
  }
  if (user.tokenExpiresAt.getTime() <= Date.now()) {
    throw new ListingAccessError(401, "Etsy token expired. Refresh it in Settings or sign in again.");
  }
  return { shopId: user.shopId, token: authService.getDecryptedTokens(user).accessToken };
}

export async function ownedListing(id: string, shopId: string, token: string) {
  validateListingId(id);
  const listing = await getManagedListing(id, token);
  if (String(listing.shop_id) !== shopId) throw new ListingAccessError(403, "Listing belongs to another shop.");
  return listing;
}

export function listingError(error: unknown) {
  if (error instanceof ListingAccessError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof ApiError) {
    const status = [400, 401, 403, 404, 429].includes(error.status) ? error.status : 502;
    return NextResponse.json({ error: `Etsy request failed (${error.status}). Check permissions and connection.` }, { status });
  }
  return NextResponse.json({ error: "Request failed. Check the listing and its history before retrying." }, { status: 500 });
}
