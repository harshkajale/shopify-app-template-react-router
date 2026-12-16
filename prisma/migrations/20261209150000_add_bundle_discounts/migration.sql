-- AlterTable
ALTER TABLE "Bundle" ADD COLUMN "discountType" TEXT NOT NULL DEFAULT 'none';
ALTER TABLE "Bundle" ADD COLUMN "discountValue" REAL;
ALTER TABLE "Bundle" ADD COLUMN "discountTiers" TEXT;
ALTER TABLE "Bundle" ADD COLUMN "automaticDiscountId" TEXT;
