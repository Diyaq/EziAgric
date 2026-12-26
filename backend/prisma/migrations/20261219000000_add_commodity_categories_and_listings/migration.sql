-- CreateEnum
CREATE TYPE "ListingStatus" AS ENUM ('ACTIVE', 'SOLD', 'EXPIRED', 'REMOVED');

-- CreateTable
CREATE TABLE "CommodityCategory" (
    "id" SERIAL NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "slug" VARCHAR(100) NOT NULL,
    "parentId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommodityCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Listing" (
    "id" TEXT NOT NULL,
    "sellerAddress" VARCHAR(255) NOT NULL,
    "commodity" VARCHAR(100) NOT NULL,
    "categoryId" INTEGER,
    "region" VARCHAR(100) NOT NULL,
    "quantity" DECIMAL(20,4) NOT NULL,
    "unit" VARCHAR(50) NOT NULL,
    "pricePerUnit" DECIMAL(20,4) NOT NULL,
    "description" TEXT,
    "photos" TEXT[],
    "status" "ListingStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Listing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CommodityCategory_slug_key" ON "CommodityCategory"("slug");

-- CreateIndex
CREATE INDEX "CommodityCategory_parentId_idx" ON "CommodityCategory"("parentId");

-- CreateIndex
CREATE INDEX "Listing_categoryId_idx" ON "Listing"("categoryId");

-- CreateIndex
CREATE INDEX "Listing_sellerAddress_idx" ON "Listing"("sellerAddress");

-- CreateIndex
CREATE INDEX "Listing_status_createdAt_idx" ON "Listing"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "CommodityCategory" ADD CONSTRAINT "CommodityCategory_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "CommodityCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Listing" ADD CONSTRAINT "Listing_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "CommodityCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed the curated taxonomy: top-level categories first, then their children.
INSERT INTO "CommodityCategory" ("name", "slug")
VALUES
    ('Grains', 'grains'),
    ('Legumes', 'legumes'),
    ('Roots & Tubers', 'roots-tubers'),
    ('Vegetables', 'vegetables'),
    ('Fruits', 'fruits'),
    ('Oilseeds & Nuts', 'oilseeds-nuts'),
    ('Cash Crops', 'cash-crops'),
    ('Livestock & Poultry', 'livestock-poultry');

INSERT INTO "CommodityCategory" ("name", "slug", "parentId")
SELECT child."name", child."slug", parent."id"
FROM (VALUES
    ('Maize', 'maize', 'grains'),
    ('Rice', 'rice', 'grains'),
    ('Sorghum', 'sorghum', 'grains'),
    ('Millet', 'millet', 'grains'),
    ('Wheat', 'wheat', 'grains'),
    ('Cowpea', 'cowpea', 'legumes'),
    ('Soybean', 'soybean', 'legumes'),
    ('Pigeon Pea', 'pigeon-pea', 'legumes'),
    ('Cassava', 'cassava', 'roots-tubers'),
    ('Yam', 'yam', 'roots-tubers'),
    ('Potato', 'potato', 'roots-tubers'),
    ('Sweet Potato', 'sweet-potato', 'roots-tubers'),
    ('Cocoyam', 'cocoyam', 'roots-tubers'),
    ('Tomato', 'tomato', 'vegetables'),
    ('Pepper', 'pepper', 'vegetables'),
    ('Onion', 'onion', 'vegetables'),
    ('Okra', 'okra', 'vegetables'),
    ('Plantain', 'plantain', 'fruits'),
    ('Banana', 'banana', 'fruits'),
    ('Mango', 'mango', 'fruits'),
    ('Orange', 'orange', 'fruits'),
    ('Pineapple', 'pineapple', 'fruits'),
    ('Groundnut', 'groundnut', 'oilseeds-nuts'),
    ('Sesame', 'sesame', 'oilseeds-nuts'),
    ('Palm Kernel', 'palm-kernel', 'oilseeds-nuts'),
    ('Cashew', 'cashew', 'oilseeds-nuts'),
    ('Cocoa', 'cocoa', 'cash-crops'),
    ('Coffee', 'coffee', 'cash-crops'),
    ('Cotton', 'cotton', 'cash-crops'),
    ('Ginger', 'ginger', 'cash-crops'),
    ('Cattle', 'cattle', 'livestock-poultry'),
    ('Goats', 'goats', 'livestock-poultry'),
    ('Sheep', 'sheep', 'livestock-poultry'),
    ('Poultry', 'poultry', 'livestock-poultry'),
    ('Eggs', 'eggs', 'livestock-poultry')
) AS child("name", "slug", "parentSlug")
JOIN "CommodityCategory" parent ON parent."slug" = child."parentSlug";
