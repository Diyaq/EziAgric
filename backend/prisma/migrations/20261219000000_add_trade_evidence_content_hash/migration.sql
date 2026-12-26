-- TradeEvidence content hash for on-chain verification (#1053)
ALTER TABLE "TradeEvidence" ADD COLUMN "contentHash" VARCHAR(64);
