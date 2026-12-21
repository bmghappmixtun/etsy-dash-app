import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { updateManagedListing } from "@/lib/etsy/client";
import { prisma } from "@/lib/db";
import { listingAccess, listingError, ListingAccessError, ownedListing, requireSameOrigin } from "@/lib/services/listing-access";

type Context = { params: Promise<{ id: string }> };
const changesSchema = z.object({
  title: z.string().trim().min(1).max(140).optional(),
  description: z.string().trim().min(1).max(100000).optional(),
  tags: z.array(z.string().trim().min(1).max(20)).max(13).refine(
    tags => new Set(tags.map(t => t.toLowerCase())).size === tags.length,
    "Tags must be unique.",
  ).optional(),
}).strict().refine(v => Object.keys(v).length > 0, "No changes supplied.");

export async function GET(_req: NextRequest, context: Context) {
  try {
    const { id } = await context.params;
    const { shopId, token } = await listingAccess();
    const listing = await ownedListing(id, shopId, token);
    const history = await prisma.listingEdit.findMany({
      where: { shopId, listingId: id }, orderBy: { createdAt: "desc" }, take: 20,
    });
    return NextResponse.json({ listing, history }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return listingError(error); }
}

export async function PATCH(req: NextRequest, context: Context) {
  try {
    requireSameOrigin(req);
    const { id } = await context.params;
    const parsed = changesSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new ListingAccessError(400, "Invalid title, description or tags.");
    const changes = parsed.data;
    const { shopId, token } = await listingAccess();
    const listing = await ownedListing(id, shopId, token);
    const edit = await prisma.listingEdit.create({ data: {
      shopId, listingId: id, kind: "text", status: "pending",
      before: { title: listing.title, description: listing.description, tags: listing.tags },
      requested: changes,
    } });
    try {
      await updateManagedListing(shopId, id, token, changes);
      // Read back from Etsy because a successful write can still differ from the request.
      const updated = await ownedListing(id, shopId, token);
      const tagsMatch = changes.tags === undefined ||
        [...updated.tags].sort().join("\\0") === [...changes.tags].sort().join("\\0");
      const verified = (changes.title === undefined || updated.title === changes.title) &&
        (changes.description === undefined || updated.description === changes.description) && tagsMatch;
      await prisma.listingEdit.update({ where: { id: edit.id }, data: { status: verified ? "verified" : "unverified" } });
      return NextResponse.json({ listing: updated, verified });
    } catch (error) {
      await prisma.listingEdit.update({ where: { id: edit.id }, data: { status: "unconfirmed" } });
      throw error;
    }
  } catch (error) { return listingError(error); }
}
