import { z } from "zod";
import { Prisma } from "@prisma/client";
import { env, hasRealEtsyCredentials } from "@/lib/env";
import { prisma } from "@/lib/db";
import { usersRepository } from "@/lib/repositories/users.repository";
import { authService } from "@/lib/services/auth.service";
import { ownedListing, ListingAccessError } from "@/lib/services/listing-access";
import { listShopListings, updateManagedListing, uploadManagedImage, activateManagedListing, moveManagedImage } from "@/lib/etsy/client";

const idSchema = z.string().regex(/^[1-9][0-9]{0,17}$/);
export const changesSchema = z.object({
  title: z.string().trim().min(1).max(140).optional(),
  description: z.string().trim().min(1).max(100000).optional(),
  tags: z.array(z.string().trim().min(1).max(20)).max(13)
    .refine(a => new Set(a.map(t => t.toLowerCase())).size === a.length).optional(),
}).strict().refine(v => Object.keys(v).length > 0);

async function access() {
  if (!hasRealEtsyCredentials() || !env.ETSY_SHOP_ID || !env.ETSY_USER_ID) {
    throw new ListingAccessError(503, "Etsy shop is not configured.");
  }
  const user = await usersRepository.findByShopId(env.ETSY_SHOP_ID);
  if (!user || user.etsyUserId !== env.ETSY_USER_ID || user.tokenExpiresAt.getTime() <= Date.now()) {
    throw new ListingAccessError(401, "Reconnect the configured Etsy account in the dashboard.");
  }
  return { shopId: user.shopId, token: authService.getDecryptedTokens(user).accessToken };
}

export async function list(args: unknown) {
  const { offset } = z.object({ offset: z.number().int().min(0).max(10000).default(0) }).strict().parse(args);
  const { shopId, token } = await access();
  return listShopListings(shopId, token, offset);
}

export async function read(args: unknown) {
  const { listingId } = z.object({ listingId: idSchema }).strict().parse(args);
  const { shopId, token } = await access();
  return ownedListing(listingId, shopId, token);
}

export async function update(args: unknown) {
  const { listingId, changes } = z.object({ listingId: idSchema, changes: changesSchema }).strict().parse(args);
  const { shopId, token } = await access();
  const before = await ownedListing(listingId, shopId, token);
  const edit = await prisma.listingEdit.create({ data: {
    shopId, listingId, kind: "text", status: "pending",
    before: { title: before.title, description: before.description, tags: before.tags }, requested: changes,
  } });
  try {
    await updateManagedListing(shopId, listingId, token, changes);
    const after = await ownedListing(listingId, shopId, token);
    const verified = (changes.title === undefined || changes.title === after.title) &&
      (changes.description === undefined || changes.description === after.description) &&
      (changes.tags === undefined || [...changes.tags].sort().join("\\0") === [...after.tags].sort().join("\\0"));
    await prisma.listingEdit.update({ where: { id: edit.id }, data: { status: verified ? "verified" : "unverified" } });
    return { listing: after, verified };
  } catch (error) {
    await prisma.listingEdit.update({ where: { id: edit.id }, data: { status: "unconfirmed" } });
    throw error;
  }
}

export async function upload(args: unknown) {
  const { listingId, filename, mimeType, base64, rank } = z.object({
    listingId: idSchema, filename: z.string().regex(/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png)$/i),
    mimeType: z.enum(["image/jpeg", "image/png"]),
    rank: z.number().int().min(1).max(20).optional(),
    base64: z.string().min(1).max(4000000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
  }).strict().parse(args);
  const bytes = Buffer.from(base64, "base64");
  const valid = mimeType === "image/jpeg" ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff :
    bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if (!valid || bytes.length > 3000000) throw new ListingAccessError(400, "Invalid or oversized image.");
  const { shopId, token } = await access();
  const before = await ownedListing(listingId, shopId, token);
  if ((before.images?.length ?? 0) >= 20) throw new ListingAccessError(400, "Listing has reached its photo limit.");
  const edit = await prisma.listingEdit.create({ data: {
    shopId, listingId, kind: "image", status: "pending",
    before: { imageIds: (before.images ?? []).map(i => i.listing_image_id) },
    requested: { filename, size: bytes.length },
  } });
  try {
    await uploadManagedImage(shopId, listingId, token, new File([new Uint8Array(bytes)], filename, { type: mimeType }), rank);
    const after = await ownedListing(listingId, shopId, token);
    const old = new Set((before.images ?? []).map(i => i.listing_image_id));
    const added = (after.images ?? []).filter(i => !old.has(i.listing_image_id));
    await prisma.listingEdit.update({ where: { id: edit.id }, data: { status: added.length ? "verified" : "unconfirmed" } });
    return { added, rankVerified: rank === undefined || added.some(i => i.rank === rank) };
  } catch (error) {
    await prisma.listingEdit.update({ where: { id: edit.id }, data: { status: "unconfirmed" } });
    throw error;
  }
}

export async function move(args: unknown) {
  const { listingId, imageId, rank } = z.object({
    listingId: idSchema, imageId: z.number().int().positive(), rank: z.number().int().min(1).max(20),
  }).strict().parse(args);
  const { shopId, token } = await access();
  const before = await ownedListing(listingId, shopId, token);
  if (!(before.images ?? []).some(i => i.listing_image_id === imageId) ||
      rank > (before.images?.length ?? 0)) throw new ListingAccessError(400, "Invalid image or rank.");
  const edit = await prisma.listingEdit.create({ data: {
    shopId, listingId, kind: "image_rank", status: "pending",
    before: { images: (before.images ?? []).map(i => ({ id: i.listing_image_id, rank: i.rank })) },
    requested: { imageId, rank },
  } });
  try {
    await moveManagedImage(shopId, listingId, token, imageId, rank);
    const after = await ownedListing(listingId, shopId, token);
    const verified = (after.images ?? []).some(i => i.listing_image_id === imageId && i.rank === rank) &&
      (before.images ?? []).every(i => (after.images ?? []).some(j => j.listing_image_id === i.listing_image_id));
    await prisma.listingEdit.update({ where: { id: edit.id }, data: { status: verified ? "verified" : "unconfirmed" } });
    return { listing: after, verified };
  } catch (error) {
    await prisma.listingEdit.update({ where: { id: edit.id }, data: { status: "unconfirmed" } });
    throw error;
  }
}

export async function complete(args: unknown) {
  const { listingId, imageIds, completionKey, activate } = z.object({
    listingId: idSchema, imageIds: z.array(z.number().int().positive()).min(1).max(20),
    completionKey: z.string().min(1).max(100).regex(/^[a-zA-Z0-9_-]+$/),
    activate: z.boolean().default(false),
  }).strict().parse(args);
  if (!env.RESEND_API_KEY || !env.NOTIFY_EMAIL_FROM || !env.NOTIFY_EMAIL_TO) {
    throw new ListingAccessError(503, "Configure email notifications before completing a listing.");
  }
  const { shopId, token } = await access();
  let listing = await ownedListing(listingId, shopId, token);
  const present = new Set((listing.images ?? []).map(i => i.listing_image_id));
  if (new Set(imageIds).size !== imageIds.length || imageIds.some(id => !present.has(id))) throw new ListingAccessError(409, "Some expected photos are missing.");
  const ranked = [...(listing.images ?? [])].sort((a,b) => a.rank - b.rank);
  if (imageIds.some((id, index) => ranked[index]?.listing_image_id !== id)) {
    throw new ListingAccessError(409, "Expected photos are not first in the requested order.");
  }
  if (listing.state !== "active") {
    if (!activate || listing.state !== "draft") throw new ListingAccessError(409, "Listing is not active.");
    await activateManagedListing(shopId, listingId, token);
    listing = await ownedListing(listingId, shopId, token);
    if (listing.state !== "active") throw new ListingAccessError(409, "Activation is unconfirmed. Check Etsy.");
  }
  const key = { shopId, listingId, completionKey };
  let notification;
  try {
    notification = await prisma.listingNotification.create({ data: { ...key, status: "pending" } });
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
    const existing = await prisma.listingNotification.findUniqueOrThrow({ where: { shopId_listingId_completionKey: key } });
    if (existing.status === "sent") return { listingId, url: `https://www.etsy.com/listing/${listingId}`, email: "already sent" };
    throw new ListingAccessError(409, "Email delivery is unconfirmed. Check the provider before retrying.");
  }
  const url = `https://www.etsy.com/listing/${listingId}`;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json",
        "Idempotency-Key": `etsy-${notification.id}` },
      body: JSON.stringify({ from: env.NOTIFY_EMAIL_FROM, to: [env.NOTIFY_EMAIL_TO],
        subject: `Fiche Etsy terminée — ${listingId}`, text: `${listing.title}\n${url}` }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error("Email provider rejected the request.");
    await prisma.listingNotification.update({ where: { id: notification.id }, data: { status: "sent" } });
    return { listingId, url, email: "sent" };
  } catch {
    await prisma.listingNotification.update({ where: { id: notification.id }, data: { status: "unconfirmed" } });
    throw new ListingAccessError(502, "Listing is active; email delivery is unconfirmed. Check the email provider.");
  }
}
