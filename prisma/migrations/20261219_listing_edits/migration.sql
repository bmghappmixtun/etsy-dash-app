CREATE TABLE "ListingEdit" (
  "id" TEXT NOT NULL,
  "shopId" TEXT NOT NULL,
  "listingId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "before" JSONB NOT NULL,
  "requested" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ListingEdit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ListingEdit_shopId_listingId_createdAt_idx" ON "ListingEdit"("shopId", "listingId", "createdAt");
