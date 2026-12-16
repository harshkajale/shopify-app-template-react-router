-- AlterTable
ALTER TABLE "Bundle" ADD COLUMN "widgetStyle" TEXT NOT NULL DEFAULT 'card';
ALTER TABLE "Bundle" ADD COLUMN "accentColor" TEXT NOT NULL DEFAULT 'blue';
ALTER TABLE "Bundle" ADD COLUMN "layout" TEXT NOT NULL DEFAULT 'builder';

-- Bundles that already exist keep picking products on the product page
UPDATE "Bundle" SET "layout" = 'inline';

-- AlterTable
ALTER TABLE "BundleEvent" ADD COLUMN "items" INTEGER;
