import { StrKey } from "@stellar/stellar-sdk";
import {
  MAX_TRADE_SELLERS,
  SHARE_BPS_SUM,
  sellerShare,
  shareToBps,
  type SellerShareInput,
} from "@/lib/domain-schemas/trade";
import type { TradeData } from "./TradeContext";

/** Total of the entered shares in percent. Blank or invalid shares count as 0. */
export function totalSharePercent(data: TradeData): number {
  const shares = [data.sellerShare, ...(data.coSellers ?? []).map((s) => s.sharePercent)];
  const bps = shares.reduce((sum, share) => sum + (shareToBps(Number(share)) || 0), 0);
  return bps / 100;
}

/**
 * The `sellers` list for the API, lead seller first, or `undefined` when the
 * trade has a single seller and `sellerAddress` is enough.
 */
export function buildSellers(data: TradeData): SellerShareInput[] | undefined {
  if (!data.coSellers?.length) return undefined;
  return [
    { address: data.sellerAddress.trim(), sharePercent: Number(data.sellerShare) },
    ...data.coSellers.map((seller) => ({
      address: seller.address.trim(),
      sharePercent: Number(seller.sharePercent),
    })),
  ];
}

/** First problem with the seller split, or `null` when it can be submitted. */
export function sellerSplitError(data: TradeData): string | null {
  const sellers = buildSellers(data);
  if (!sellers) return null;

  if (sellers.length > MAX_TRADE_SELLERS) {
    return `A trade can have at most ${MAX_TRADE_SELLERS} sellers`;
  }
  for (const [index, seller] of sellers.entries()) {
    if (!StrKey.isValidEd25519PublicKey(seller.address)) {
      return `Seller ${index + 1}: enter a valid Stellar address`;
    }
    const share = sellerShare.shape.sharePercent.safeParse(seller.sharePercent);
    if (!share.success) {
      return `Seller ${index + 1}: ${share.error.issues[0].message}`;
    }
  }
  if (new Set(sellers.map((seller) => seller.address)).size !== sellers.length) {
    return "Each seller can only be listed once";
  }
  if (sellers.reduce((sum, s) => sum + shareToBps(s.sharePercent), 0) !== SHARE_BPS_SUM) {
    return "Seller shares must add up to 100%";
  }
  return null;
}
