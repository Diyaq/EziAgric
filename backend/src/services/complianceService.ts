import { PrismaClient, Prisma } from '@prisma/client';
import { env } from '../config/env';
import { logger } from '../utils/logger';

export type ComplianceStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface ComplianceRecord {
  tradeId: string;
  status: ComplianceStatus;
  reason?: string | null;
  reviewerId?: string | null;
  reviewedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ComplianceReviewResult {
  tradeId: string;
  status: ComplianceStatus;
  reason?: string | null;
  reviewerId?: string | null;
  reviewedAt?: Date | null;
}

export class ComplianceError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, code = 'COMPLIANCE_ERROR', statusCode = 400) {
    super(message);
    this.name = 'ComplianceError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

let prismaInstance: PrismaClient | null = null;

function getPrisma(): PrismaClient {
  if (!prismaInstance) {
    prismaInstance = new PrismaClient();
  }
  return prismaInstance;
}

/**
 * Returns the configured compliance threshold in cNGN.
 */
export function getComplianceThreshold(): number {
  const raw = env.COMPLIANCE_THRESHOLD_CNGN;
  const parsed = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return 0;
  }
  return parsed;
}

/**
 * Determines whether a trade amount (in cNGN) exceeds the compliance threshold
 * and therefore must be flagged for compliance review.
 */
export function requiresComplianceFlag(amountCngn: number | string | Prisma.Decimal): boolean {
  const amount = typeof amountCngn === 'number' ? amountCngn : Number(amountCngn.toString());
  if (!Number.isFinite(amount)) {
    throw new ComplianceError('Invalid trade amount for compliance check', 'INVALID_AMOUNT', 400);
  }
  const threshold = getComplianceThreshold();
  return amount > threshold;
}

/**
 * Creates a compliance record for a trade that must be flagged.
 * The trade starts in PENDING status and requires admin approval before
 * the buyer may lock funds.
 */
export async function flagTradeForCompliance(
  tradeId: string,
  amountCngn: number | string | Prisma.Decimal,
  tx?: Prisma.TransactionClient
): Promise<ComplianceRecord> {
  const client = tx ?? getPrisma();

  const record = await client.complianceRecord.upsert({
    where: { tradeId },
    create: {
      tradeId,
      status: 'PENDING',
      reason: null,
      reviewerId: null,
      reviewedAt: null,
    },
    update: {
      status: 'PENDING',
      reason: null,
      reviewerId: null,
      reviewedAt: null,
    },
  });

  logger.info('Trade flagged for compliance review', {
    tradeId,
    amountCngn: amountCngn.toString(),
    threshold: getComplianceThreshold(),
    status: record.status,
  });

  return record as ComplianceRecord;
}

/**
 * Returns the compliance record for a trade, if any.
 */
export async function getComplianceRecord(
  tradeId: string,
  tx?: Prisma.TransactionClient
): Promise<ComplianceRecord | null> {
  const client = tx ?? getPrisma();
  const record = await client.complianceRecord.findUnique({ where: { tradeId } });
  return (record as ComplianceRecord | null) ?? null;
}

/**
 * Lists trades that are flagged and awaiting compliance review (PENDING).
 */
export async function listPendingFlaggedTrades(options?: {
  limit?: number;
  offset?: number;
}): Promise<ComplianceRecord[]> {
  const client = getPrisma();
  const limit = Math.min(Math.max(options?.limit ?? 50, 1), 200);
  const offset = Math.max(options?.offset ?? 0, 0);

  const records = await client.complianceRecord.findMany({
    where: { status: 'PENDING' },
    orderBy: { createdAt: 'asc' },
    take: limit,
    skip: offset,
  });

  return records as ComplianceRecord[];
}

/**
 * Approves a flagged trade, allowing the buyer to proceed with locking funds.
 */
export async function approveFlaggedTrade(
  tradeId: string,
  reviewerId: string,
  reason?: string
): Promise<ComplianceReviewResult> {
  if (!reviewerId) {
    throw new ComplianceError('Reviewer ID is required to approve a trade', 'REVIEWER_REQUIRED', 400);
  }

  const client = getPrisma();
  const existing = await client.complianceRecord.findUnique({ where: { tradeId } });

  if (!existing) {
    throw new ComplianceError('No compliance record found for trade', 'NOT_FOUND', 404);
  }

  if (existing.status !== 'PENDING') {
    throw new ComplianceError(
      `Trade compliance record is already ${existing.status}`,
      'INVALID_STATE',
      409
    );
  }

  const updated = await client.complianceRecord.update({
    where: { tradeId },
    data: {
      status: 'APPROVED',
      reviewerId,
      reason: reason ?? null,
      reviewedAt: new Date(),
    },
  });

  await writeAuditLog({
    action: 'COMPLIANCE_APPROVED',
    tradeId,
    actorId: reviewerId,
    reason: reason ?? null,
  });

  logger.info('Trade compliance approved', { tradeId, reviewerId });

  return updated as ComplianceReviewResult;
}

/**
 * Rejects a flagged trade. A reason is required.
 */
export async function rejectFlaggedTrade(
  tradeId: string,
  reviewerId: string,
  reason: string
): Promise<ComplianceReviewResult> {
  if (!reviewerId) {
    throw new ComplianceError('Reviewer ID is required to reject a trade', 'REVIEWER_REQUIRED', 400);
  }
  if (!reason || !reason.trim()) {
    throw new ComplianceError('A reason is required to reject a trade', 'REASON_REQUIRED', 400);
  }

  const client = getPrisma();
  const existing = await client.complianceRecord.findUnique({ where: { tradeId } });

  if (!existing) {
    throw new ComplianceError('No compliance record found for trade', 'NOT_FOUND', 404);
  }

  if (existing.status !== 'PENDING') {
    throw new ComplianceError(
      `Trade compliance record is already ${existing.status}`,
      'INVALID_STATE',
      409
    );
  }

  const updated = await client.complianceRecord.update({
    where: { tradeId },
    data: {
      status: 'REJECTED',
      reviewerId,
      reason: reason.trim(),
      reviewedAt: new Date(),
    },
  });

  await writeAuditLog({
    action: 'COMPLIANCE_REJECTED',
    tradeId,
    actorId: reviewerId,
    reason: reason.trim(),
  });

  logger.info('Trade compliance rejected', { tradeId, reviewerId, reason });

  return updated as ComplianceReviewResult;
}

/**
 * Guard used by the fund-locking path. Throws if the trade is flagged for
 * compliance and has not yet been approved.
 */
export async function assertTradeFundable(
  tradeId: string,
  tx?: Prisma.TransactionClient
): Promise<void> {
  const record = await getComplianceRecord(tradeId, tx);

  if (!record) {
    return;
  }

  if (record.status === 'PENDING') {
    throw new ComplianceError(
      'Trade is flagged for compliance review and cannot be funded until approved',
      'COMPLIANCE_PENDING',
      403
    );
  }

  if (record.status === 'REJECTED') {
    throw new ComplianceError(
      'Trade was rejected by compliance and cannot be funded',
      'COMPLIANCE_REJECTED',
      403
    );
  }
}

interface AuditLogInput {
  action: string;
  tradeId: string;
  actorId: string;
  reason: string | null;
}

async function writeAuditLog(input: AuditLogInput): Promise<void> {
  try {
    const client = getPrisma();
    await client.auditLog.create({
      data: {
        action: input.action,
        entityType: 'Trade',
        entityId: input.tradeId,
        actorId: input.actorId,
        metadata: {
          reason: input.reason,
        },
      },
    });
  } catch (err) {
    logger.error('Failed to write compliance audit log', {
      error: err instanceof Error ? err.message : String(err),
      ...input,
    });
  }
}

export default {
  getComplianceThreshold,
  requiresComplianceFlag,
  flagTradeForCompliance,
  getComplianceRecord,
  listPendingFlaggedTrades,
  approveFlaggedTrade,
  rejectFlaggedTrade,
  assertTradeFundable,
};