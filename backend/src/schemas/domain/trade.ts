/**
 * CANONICAL trade domain schema — shared between backend request validation and
 * frontend form validation so the two cannot drift.
 *
 * This file is framework-free (only `zod`) and is kept byte-identical with
 * `frontend/src/lib/domain-schemas/trade.ts`. `scripts/check-schema-parity.mjs`
 * fails CI if they diverge. The documented next rollout step is to promote this
 * to a `packages/domain-schemas` workspace package (see docs/shared-schemas.md).
 */
import { z } from "zod";

export const STELLAR_PUBLIC_KEY_REGEX = /^G[A-Z2-7]{55}$/;
export const USDC_AMOUNT_REGEX = /^\d+(\.\d{1,7})?$/;
export const LOSS_BPS_MIN = 0;
export const LOSS_BPS_MAX = 10_000;
export const LOSS_BPS_SUM = 10_000;
export const DEFAULT_LOSS_BPS = 5_000;
export const SHARE_BPS_SUM = 10_000;
/** Mirrors `MAX_TRADE_SELLERS` in the escrow contract. */
export const MAX_TRADE_SELLERS = 20;

export const stellarPublicKey = z
  .string()
  .regex(STELLAR_PUBLIC_KEY_REGEX, "Invalid Stellar public key");

export const lossBps = z
  .number()
  .int("Must be a whole number")
  .min(LOSS_BPS_MIN, `Cannot be below ${LOSS_BPS_MIN}`)
  .max(LOSS_BPS_MAX, `Cannot exceed ${LOSS_BPS_MAX}`);

export const usdcAmount = z.union([
  z.string().regex(USDC_AMOUNT_REGEX, "Invalid amount format"),
  z.number().positive("Amount must be positive").transform(String),
]);

/** Percent to basis points. The contract stores shares in basis points. */
export function shareToBps(sharePercent: number): number {
  return Math.round(sharePercent * 100);
}

/** One seller of a multi-seller trade and its share of the proceeds. */
export const sellerShare = z.object({
  address: stellarPublicKey,
  sharePercent: z
    .number()
    .positive("Share must be greater than 0")
    .max(100, "Share cannot exceed 100")
    .refine(
      (value) => Math.abs(value * 100 - shareToBps(value)) < 1e-6,
      "Share can have at most 2 decimal places",
    ),
});

export type SellerShareInput = z.infer<typeof sellerShare>;

export const createTradeInputSchema = z
  .object({
    buyerAddress: stellarPublicKey.optional(),
    /** The only seller. Use `sellers` instead to split the proceeds. */
    sellerAddress: stellarPublicKey.optional(),
    /** Sellers sharing the proceeds. The first one is the lead seller. */
    sellers: z
      .array(sellerShare)
      .min(1, "At least one seller is required")
      .max(MAX_TRADE_SELLERS, `Cannot have more than ${MAX_TRADE_SELLERS} sellers`)
      .optional(),
    amountUsdc: usdcAmount,
    buyerLossBps: lossBps.optional(),
    sellerLossBps: lossBps.optional(),
    description: z.string().optional(),
    commodity: z.string().trim().max(100).optional(),
    quantity: z.string().trim().max(50).optional(),
    unit: z.string().trim().max(50).optional(),
  })
  .superRefine((data, ctx) => {
    const buyer = data.buyerLossBps ?? DEFAULT_LOSS_BPS;
    const seller = data.sellerLossBps ?? DEFAULT_LOSS_BPS;
    if (buyer + seller !== LOSS_BPS_SUM) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `buyerLossBps and sellerLossBps must sum to ${LOSS_BPS_SUM}`,
        path: ["buyerLossBps"],
      });
    }

    if (!data.sellers) {
      if (data.sellerAddress === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Either sellerAddress or sellers is required",
          path: ["sellerAddress"],
        });
      }
      return;
    }

    if (data.sellerAddress !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Use either sellerAddress or sellers, not both",
        path: ["sellers"],
      });
    }
    if (new Set(data.sellers.map((s) => s.address)).size !== data.sellers.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Each seller can only be listed once",
        path: ["sellers"],
      });
    }
    const totalShareBps = data.sellers.reduce((sum, s) => sum + shareToBps(s.sharePercent), 0);
    if (totalShareBps !== SHARE_BPS_SUM) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Seller shares must sum to 100",
        path: ["sellers"],
      });
    }
  });

export type CreateTradeInput = z.infer<typeof createTradeInputSchema>;

/** Flatten a ZodError into `{ field: message }` for form rendering. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_form";
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}
