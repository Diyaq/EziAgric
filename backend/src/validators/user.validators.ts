import { z } from "zod";

export const updateProfileSchema = z.object({
  displayName: z
    .string()
    .min(2, "Display name must be at least 2 characters")
    .max(32, "Display name must be 32 characters or fewer")
    .regex(/^[a-zA-Z0-9 _-]+$/, "Display name contains invalid characters")
    .optional(),
  avatarUrl: z.string().url("Invalid URL").optional(),
});

export const searchUsersQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .min(3, "Search query must be at least 3 characters")
    .max(56, "Search query must be 56 characters or fewer")
    .regex(/^[\p{L}\p{N} ._-]+$/u, "Search query contains invalid characters"),
});

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
