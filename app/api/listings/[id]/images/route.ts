import { NextRequest, NextResponse } from "next/server";
import { uploadManagedImage } from "@/lib/etsy/client";
import { prisma } from "@/lib/db";
import { listingAccess, listingError, ListingAccessError, ownedListing, requireSameOrigin } from "@/lib/services/listing-access";

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    requireSameOrigin(req);
    const { id } = await context.params;
    const { shopId, token } = await listingAccess();
    const listing = await ownedListing(id, shopId, token);
    const length = Number(req.headers.get("content-length") ?? 0);
    if (length > 11 * 1024 * 1024) throw new ListingAccessError(413, "Image is too large.");
    const data = await req.formData();
    const file = data.get("image");
    if (!(file instanceof File) || !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      file.size === 0 || file.size > 10 * 1024 * 1024) {
      throw new ListingAccessError(400, "Choose a JPEG, PNG or WebP image up to 10 MB.");
    }
    const edit = await prisma.listingEdit.create({ data: {
      shopId, listingId: id, kind: "image", status: "pending",
      before: { imageIds: (listing.images ?? []).map(i => i.listing_image_id) },
      requested: { filename: file.name, size: file.size },
    } });
    try {
      await uploadManagedImage(shopId, id, token, file);
      await prisma.listingEdit.update({ where: { id: edit.id }, data: { status: "uploaded" } });
    } catch (error) {
      await prisma.listingEdit.update({ where: { id: edit.id }, data: { status: "unconfirmed" } });
      throw error;
    }
    return NextResponse.json({ success: true });
  } catch (error) { return listingError(error); }
}
