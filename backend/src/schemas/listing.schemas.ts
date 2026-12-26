import { z } from "zod";

/** Mirrored on the client in mobile/src/lib/listingValidation.ts — keep in step. */
export const LISTING_LIMITS = {
  maxQuantity: 1_000_000,
  maxPricePerUnit: 1_000_000_000,
  maxDescriptionLength: 1000,
  maxPhotos: 5,
} as const;

export const LISTING_UNITS = ["kg", "tonnes", "bags (50kg)", "bags (100kg)"] as const;

// Multipart fields arrive as strings, so numbers are coerced. Amounts stay
// strings end to end to keep decimal precision.
const decimalAmount = (max: number) =>
  z.coerce
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,4})?$/, "Must be a positive number with at most 4 decimal places")
    .refine((value: string) => Number(value) > 0, "Must be greater than 0")
    .refine((value: string) => Number(value) <= max, `Cannot exceed ${max}`);

const categoryId = z.coerce.number().int().positive("Must be a positive integer");

export const createListingSchema = z.object({
  commodity: z.string().trim().min(1, "Commodity is required").max(100),
  categoryId: categoryId.optional(),
  region: z.string().trim().min(1, "Region is required").max(100),
  quantity: decimalAmount(LISTING_LIMITS.maxQuantity),
  unit: z.enum(LISTING_UNITS),
  pricePerUnit: decimalAmount(LISTING_LIMITS.maxPricePerUnit),
  description: z.string().trim().max(LISTING_LIMITS.maxDescriptionLength).optional(),
});

export const listListingsQuerySchema = z.object({
  categoryId: categoryId.optional(),
  commodity: z.string().trim().max(100).optional(),
  region: z.string().trim().max(100).optional(),
  q: z.string().trim().max(100).optional(),
  minPrice: z.coerce.number().min(0).optional(),
  maxPrice: z.coerce.number().min(0).optional(),
  minQuantity: z.coerce.number().min(0).optional(),
  maxQuantity: z.coerce.number().min(0).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type CreateListingInput = z.infer<typeof createListingSchema>;
export type ListListingsQuery = z.infer<typeof listListingsQuerySchema>;
