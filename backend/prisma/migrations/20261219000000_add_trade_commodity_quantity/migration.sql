-- Persist what was traded so it can be reported in the CSV export.
-- Nullable: trades created before this migration never recorded these values.
ALTER TABLE "Trade"
  ADD COLUMN "commodity" VARCHAR(100),
  ADD COLUMN "quantity" VARCHAR(50),
  ADD COLUMN "unit" VARCHAR(50);
