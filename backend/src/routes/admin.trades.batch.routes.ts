import { PrismaClient, TradeStatus } from "@prisma/client";
import { Response, Router } from "express";
import { z } from "zod";
import { prisma as defaultPrisma } from "../lib/db";
import { authMiddleware } from "../middleware/auth.middleware";
import { adminMiddleware } from "../middleware/admin.middleware";
import { createAdminQuotaMiddleware } from "../middleware/adminQuota.middleware";
import { validateRequest } from "../middleware/validateRequest";
import { getTraceContext } from "../middleware/tracing.middleware";
import { AuthRequest } from "../services/auth.service";
import { appLogger } from "../middleware/logger";
import { ADMIN_QUOTA_CONFIG } from "../config/adminQuota";
import { createWalletRateLimiter } from "../lib/rateLimit";
import { RATE_LIMIT_CONFIG } from "../config/rateLimit";
import {
  approveComplianceReview,
  getFlaggedTrades,
  rejectComplianceReview,
} from "../services/complianceService";

const tradeStatusUpdateSchema = z.object({
  tradeId: z.string().min(1, "tradeId is required"),
  status: z.nativeEnum(TradeStatus),
});

const batchStatusBodySchema = z.object({
  updates: z
    .array(tradeStatusUpdateSchema)
    .min(1, "At least one update is required")
    .max(100, "Maximum 100 updates per request"),
});

const VALID_TRANSITIONS: Record<TradeStatus, TradeStatus[]> = {
  [TradeStatus.PENDING_SIGNATURE]: [TradeStatus.CREATED, TradeStatus.CANCELLED],
  [TradeStatus.CREATED]: [TradeStatus.FUNDED, TradeStatus.CANCELLED],
  [TradeStatus.FUNDED]: [
    TradeStatus.DELIVERED,
    TradeStatus.DISPUTED,
    TradeStatus.CANCELLED,
  ],
  [TradeStatus.DELIVERED]: [
    TradeStatus.COMPLETED,
    TradeStatus.DISPUTED,
    TradeStatus.CANCELLED,
  ],
  [TradeStatus.DISPUTED]: [TradeStatus.COMPLETED, TradeStatus.CANCELLED],
  [TradeStatus.COMPLETED]: [],
  [TradeStatus.CANCELLED]: [],
  [TradeStatus.EXPIRED]: [],
};

function isValidTransition(from: TradeStatus, to: TradeStatus): boolean {
  return VALID_TRANSITIONS[from]?.includes(to) ?? false;
}

const complianceRejectBodySchema = z.object({
  reason: z.string().trim().min(1, "reason is required").max(1000),
});

const flaggedTradesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const adminRateLimit = createWalletRateLimiter(RATE_LIMIT_CONFIG.admin);
const batchQueryLimiter = createWalletRateLimiter(RATE_LIMIT_CONFIG.batchQuery);

export function createAdminTradeBatchRouter(
  prisma: PrismaClient = defaultPrisma,
) {
  const router = Router();

  router.post(
    "/api/admin/trades/batch/status",
    authMiddleware,
    batchQueryLimiter,
    adminMiddleware,
    adminRateLimit,
    createAdminQuotaMiddleware(
      "admin.trades.batch.status",
      ADMIN_QUOTA_CONFIG.tradeBatchStatus,
    ),
    validateRequest({ body: batchStatusBodySchema }),
    async (req: AuthRequest, res: Response, next) => {
      try {
        const { updates } = req.body as {
          updates: { tradeId: string; status: TradeStatus }[];
        };

        const succeeded: string[] = [];
        const failed: { tradeId: string; reason: string }[] = [];

        for (const { tradeId, status: targetStatus } of updates) {
          const trade = await prisma.trade.findFirst({
            where: {
              OR: [
                { tradeId },
                {
                  id: Number.isInteger(Number(tradeId)) ? Number(tradeId) : -1,
                },
              ],
            },
            select: { tradeId: true, status: true, version: true },
          });

          if (!trade) {
            failed.push({ tradeId, reason: "Trade not found" });
            continue;
          }

          if (!isValidTransition(trade.status, targetStatus)) {
            failed.push({
              tradeId,
              reason: `Invalid transition from ${trade.status} to ${targetStatus}`,
            });
            continue;
          }

          const result = await prisma.trade.updateMany({
            where: { tradeId: trade.tradeId, version: trade.version },
            data: { status: targetStatus, version: { increment: 1 } },
          });

          if (result.count === 0) {
            failed.push({
              tradeId,
              reason: "Concurrency conflict: trade was modified",
            });
          } else {
            succeeded.push(trade.tradeId);
          }
        }

        // Admin audit: record which admin performed batch trade status updates
        // Log before responding so the audit record isn't lost if the response write fails.
        const traceCtx = getTraceContext();
        appLogger.info(
          {
            audit: true,
            eventType: "BATCH_TRADE_STATUS_UPDATE",
            actionName: "admin.trades.batch.status",
            totalUpdates: updates.length,
            succeededCount: succeeded.length,
            failedCount: failed.length,
            succeeded: succeeded,
            failed: failed.map((f) => ({ tradeId: f.tradeId, reason: f.reason })),
            adminAddress: req.user?.walletAddress,
            traceId: traceCtx?.traceId,
            spanId: traceCtx?.spanId,
            timestamp: new Date().toISOString(),
          },
          `[AdminAudit] Batch trade status update: ${succeeded.length} succeeded, ${failed.length} failed by ${req.user?.walletAddress}`,
        );

        await prisma.adminActionAudit.create({
          data: {
            action: "TRADE_BATCH_STATUS_UPDATE",
            actorAddress: req.user!.walletAddress,
            targetReference: `${succeeded.length}/${updates.length} succeeded`,
            note: JSON.stringify({ succeeded, failed }),
          },
        });

        res.status(200).json({ succeeded, failed });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/api/admin/trades/flagged",
    authMiddleware,
    batchQueryLimiter,
    adminMiddleware,
    adminRateLimit,
    validateRequest({ query: flaggedTradesQuerySchema }),
    async (req: AuthRequest, res: Response, next) => {
      try {
        const { page, limit } = req.query as unknown as {
          page: number;
          limit: number;
        };
        const skip = (page - 1) * limit;

        const [flags, totalFlags] = await Promise.all([
          prisma.tradeFlag.findMany({
            orderBy: { createdAt: "desc" },
            skip,
            take: limit,
            select: {
              id: true,
              tradeId: true,
              reason: true,
              details: true,
              createdAt: true,
              trade: {
                select: {
                  id: true,
                  tradeId: true,
                  status: true,
                  createdAt: true,
                  updatedAt: true,
                },
              },
            },
          }),
          prisma.tradeFlag.count(),
        ]);

        // Group flags by trade so each flagged trade is returned once with
        // aggregate/anonymized reporter information (never reporter addresses).
        const grouped = new Map<
          string,
          {
            tradeId: string;
            status: TradeStatus;
            flagCount: number;
            reasons: string[];
            details: { reason: string; details: string; createdAt: Date }[];
            createdAt: Date;
            updatedAt: Date;
            firstFlaggedAt: Date;
            lastFlaggedAt: Date;
          }
        >();

        for (const flag of flags) {
          const key = flag.trade?.tradeId ?? String(flag.tradeId);
          const existing = grouped.get(key);
          const entry = {
            reason: flag.reason,
            details: flag.details,
            createdAt: flag.createdAt,
          };

          if (!existing) {
            grouped.set(key, {
              tradeId: key,
              status: flag.trade?.status ?? TradeStatus.CREATED,
              flagCount: 1,
              reasons: [flag.reason],
              details: [entry],
              createdAt: flag.trade?.createdAt ?? flag.createdAt,
              updatedAt: flag.trade?.updatedAt ?? flag.createdAt,
              firstFlaggedAt: flag.createdAt,
              lastFlaggedAt: flag.createdAt,
            });
          } else {
            existing.flagCount += 1;
            if (!existing.reasons.includes(flag.reason)) {
              existing.reasons.push(flag.reason);
            }
            existing.details.push(entry);
            if (flag.createdAt < existing.firstFlaggedAt) {
              existing.firstFlaggedAt = flag.createdAt;
            }
            if (flag.createdAt > existing.lastFlaggedAt) {
              existing.lastFlaggedAt = flag.createdAt;
            }
          }
        }

        const flaggedTrades = Array.from(grouped.values());

        const traceCtx = getTraceContext();
        appLogger.info(
          {
            audit: true,
            eventType: "FLAGGED_TRADES_VIEWED",
            actionName: "admin.trades.flagged.list",
            flaggedCount: flaggedTrades.length,
            adminAddress: req.user?.walletAddress,
            traceId: traceCtx?.traceId,
            spanId: traceCtx?.spanId,
            timestamp: new Date().toISOString(),
          },
          `[AdminAudit] Flagged trades viewed: ${flaggedTrades.length} pending by ${req.user?.walletAddress}`,
        );

        res.status(200).json({
          flaggedTrades,
          pagination: {
            page,
            limit,
            total: totalFlags,
            totalPages: Math.ceil(totalFlags / limit),
          },
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/admin/trades/:id/compliance/approve",
    authMiddleware,
    adminRateLimit,
    adminMiddleware,
    async (req: AuthRequest, res: Response, next) => {
      try {
        const tradeId = req.params.id;
        const adminAddress = req.user!.walletAddress;

        const updatedTrade = await approveComplianceReview(
          prisma,
          tradeId,
          adminAddress,
        );

        const traceCtx = getTraceContext();
        appLogger.info(
          {
            audit: true,
            eventType: "TRADE_COMPLIANCE_APPROVED",
            actionName: "admin.trades.compliance.approve",
            tradeId: updatedTrade.tradeId,
            adminAddress,
            traceId: traceCtx?.traceId,
            spanId: traceCtx?.spanId,
            timestamp: new Date().toISOString(),
          },
          `[AdminAudit] Compliance approved for trade ${updatedTrade.tradeId} by ${adminAddress}`,
        );

        await prisma.adminActionAudit.create({
          data: {
            action: "TRADE_COMPLIANCE_APPROVE",
            actorAddress: adminAddress,
            targetReference: updatedTrade.tradeId,
            note: "Compliance review approved",
          },
        });

        res.status(200).json({ trade: updatedTrade });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/admin/trades/:id/compliance/reject",
    authMiddleware,
    adminRateLimit,
    adminMiddleware,
    validateRequest({ body: complianceRejectBodySchema }),
    async (req: AuthRequest, res: Response, next) => {
      try {
        const tradeId = req.params.id;
        const adminAddress = req.user!.walletAddress;
        const { reason } = req.body as { reason: string };

        const updatedTrade = await rejectComplianceReview(
          prisma,
          tradeId,
          adminAddress,
          reason,
        );

        const traceCtx = getTraceContext();
        appLogger.info(
          {
            audit: true,
            eventType: "TRADE_COMPLIANCE_REJECTED",
            actionName: "admin.trades.compliance.reject",
            tradeId: updatedTrade.tradeId,
            adminAddress,
            reason,
            traceId: traceCtx?.traceId,
            spanId: traceCtx?.spanId,
            timestamp: new Date().toISOString(),
          },
          `[AdminAudit] Compliance rejected for trade ${updatedTrade.tradeId} by ${adminAddress}: ${reason}`,
        );

        await prisma.adminActionAudit.create({
          data: {
            action: "TRADE_COMPLIANCE_REJECT",
            actorAddress: adminAddress,
            targetReference: updatedTrade.tradeId,
            note: reason,
          },
        });

        res.status(200).json({ trade: updatedTrade });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
