import { NextRequest, NextResponse } from "next/server";
import { listShopListings } from "@/lib/etsy/client";
import { listingAccess, listingError, ListingAccessError } from "@/lib/services/listing-access";

export async function GET(req: NextRequest) {
  try {
    const raw = req.nextUrl.searchParams.get("offset") ?? "0";
    if (!/^\d{1,5}$/.test(raw) || Number(raw) > 10000) throw new ListingAccessError(400, "Invalid offset.");
    const { shopId, token } = await listingAccess();
    return NextResponse.json(await listShopListings(shopId, token, Number(raw)), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return listingError(error); }
}
