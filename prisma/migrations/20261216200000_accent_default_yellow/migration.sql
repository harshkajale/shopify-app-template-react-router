-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Bundle" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "type" TEXT NOT NULL DEFAULT 'fixed',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "minQuantity" INTEGER NOT NULL DEFAULT 1,
    "maxQuantity" INTEGER,
    "maxPerItem" INTEGER,
    "discountType" TEXT NOT NULL DEFAULT 'none',
    "discountValue" REAL,
    "discountTiers" TEXT,
    "widgetStyle" TEXT NOT NULL DEFAULT 'card',
    "accentColor" TEXT NOT NULL DEFAULT 'yellow',
    "layout" TEXT NOT NULL DEFAULT 'builder',
    "automaticDiscountId" TEXT,
    "startsAt" DATETIME,
    "endsAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Bundle" ("accentColor", "automaticDiscountId", "createdAt", "description", "discountTiers", "discountType", "discountValue", "endsAt", "id", "layout", "maxPerItem", "maxQuantity", "minQuantity", "shop", "startsAt", "status", "title", "type", "updatedAt", "widgetStyle") SELECT "accentColor", "automaticDiscountId", "createdAt", "description", "discountTiers", "discountType", "discountValue", "endsAt", "id", "layout", "maxPerItem", "maxQuantity", "minQuantity", "shop", "startsAt", "status", "title", "type", "updatedAt", "widgetStyle" FROM "Bundle";
DROP TABLE "Bundle";
ALTER TABLE "new_Bundle" RENAME TO "Bundle";
CREATE INDEX "Bundle_shop_idx" ON "Bundle"("shop");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

