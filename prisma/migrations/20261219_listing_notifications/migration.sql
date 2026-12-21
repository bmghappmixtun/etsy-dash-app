CREATE TABLE "ListingNotification" (
  "id" TEXT NOT NULL,
  "shopId" TEXT NOT NULL,
  "listingId" TEXT NOT NULL,
  "completionKey" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ListingNotification_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ListingNotification_shopId_listingId_completionKey_key" ON "ListingNotification"("shopId", "listingId", "completionKey");
