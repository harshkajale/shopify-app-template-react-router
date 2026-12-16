-- AlterTable
ALTER TABLE "Bundle" ADD COLUMN "startsAt" DATETIME;
ALTER TABLE "Bundle" ADD COLUMN "endsAt" DATETIME;

-- CreateTable
CREATE TABLE "BundleEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "bundleId" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "value" REAL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BundleEvent_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "Bundle" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "BundleEvent_shop_type_createdAt_idx" ON "BundleEvent"("shop", "type", "createdAt");

-- CreateIndex
CREATE INDEX "BundleEvent_bundleId_idx" ON "BundleEvent"("bundleId");
