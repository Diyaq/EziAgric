-- TradeSeller: payees of a multi-seller trade and their share of the proceeds (#1044)
CREATE TABLE "TradeSeller" (
    "id" SERIAL NOT NULL,
    "tradeId" VARCHAR(255) NOT NULL,
    "address" VARCHAR(255) NOT NULL,
    "shareBps" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "TradeSeller_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TradeSeller_tradeId_address_key" ON "TradeSeller"("tradeId", "address");

CREATE INDEX "TradeSeller_address_idx" ON "TradeSeller"("address");

ALTER TABLE "TradeSeller" ADD CONSTRAINT "TradeSeller_tradeId_fkey"
  FOREIGN KEY ("tradeId") REFERENCES "Trade"("tradeId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row-level security: no policy exists, so only the API's own role can read or write.
ALTER TABLE "TradeSeller" ENABLE ROW LEVEL SECURITY;
