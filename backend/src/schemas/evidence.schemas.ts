import { z } from "zod";

const TRADE_ID_REGEX = /^(\d+|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

export const uploadEvidenceSchema = z.object({
  // On-chain trade IDs are numeric (u64); UUIDs stay accepted for existing clients.
  tradeId: z.string().regex(TRADE_ID_REGEX, "Invalid trade ID format"),
  // Presence and format are enforced by EvidenceService.uploadVideoEvidence.
  contentHash: z.string().optional(),
});

export const streamEvidenceParamSchema = z.object({
  cid: z.string().min(1, "CID is required"),
});

export const disputeEvidenceQuerySchema = z.object({
  type: z.enum(["video", "manifest"]).optional(),
  page: z.preprocess((value: unknown) => value === undefined ? undefined : Number(value), z.number().int().min(1).default(1)),
  limit: z.preprocess((value: unknown) => value === undefined ? undefined : Number(value), z.number().int().min(1).max(100).default(20)),
});
