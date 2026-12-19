import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authMiddleware } from '../middleware/auth.middleware';
import { adminMiddleware } from '../middleware/admin.middleware';
import { adminRateLimiter } from '../middleware/rateLimit.middleware';
import { appLogger } from '../lib/logger';
import { adminAuditService } from '../services/adminAudit.service';

const KYC_STATUSES = ['PENDING', 'VERIFIED', 'REJECTED', 'NOT_STARTED'] as const;
const USER_STATUSES = ['ACTIVE', 'SUSPENDED'] as const;

const listUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(USER_STATUSES).optional(),
  kycStatus: z.enum(KYC_STATUSES).optional(),
});

const patchUserBodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('suspend'), reason: z.string().max(500).optional() }),
  z.object({ action: z.literal('reinstate'), reason: z.string().max(500).optional() }),
  z.object({
    action: z.literal('setKycStatus'),
    kycStatus: z.enum(KYC_STATUSES),
    reason: z.string().max(500).optional(),
  }),
]);

type PatchUserBody = z.infer<typeof patchUserBodySchema>;

function serializeUser(user: {
  id: string;
  walletAddress: string;
  displayName: string | null;
  status: string;
  kycStatus: string;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: user.id,
    walletAddress: user.walletAddress,
    displayName: user.displayName,
    status: user.status,
    kycStatus: user.kycStatus,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

async function writeAuditEntry(params: {
  action: string;
  actorAddress: string;
  targetReference: string;
  note: Record<string, unknown>;
}) {
  const { action, actorAddress, targetReference, note } = params;

  try {
    if (adminAuditService && typeof adminAuditService.log === 'function') {
      await adminAuditService.log({
        action,
        actorAddress,
        targetReference,
        note: JSON.stringify(note),
      });
    } else {
      await prisma.adminActionAudit.create({
        data: {
          action,
          actorAddress,
          targetReference,
          note: JSON.stringify(note),
        },
      });
    }
  } catch (error) {
    appLogger.error(
      { audit: true, action, actorAddress, targetReference, error },
      'Failed to write admin audit entry'
    );
  }

  appLogger.info(
    { audit: true, action, actorAddress, targetReference, note },
    `Admin action: ${action}`
  );
}

export function createAdminUsersRouter(): Router {
  const router = Router();

  router.use(authMiddleware, adminMiddleware, adminRateLimiter);

  router.get('/', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = listUsersQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'Invalid query parameters',
          details: parsed.error.flatten(),
        });
      }

      const { page, limit, status, kycStatus } = parsed.data;

      const where: Record<string, unknown> = {};
      if (status) where.status = status;
      if (kycStatus) where.kycStatus = kycStatus;

      const [total, users] = await Promise.all([
        prisma.user.count({ where }),
        prisma.user.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * limit,
          take: limit,
          select: {
            id: true,
            walletAddress: true,
            displayName: true,
            status: true,
            kycStatus: true,
            createdAt: true,
            updatedAt: true,
          },
        }),
      ]);

      return res.json({
        users: users.map(serializeUser),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.patch('/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = patchUserBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'Invalid request body',
          details: parsed.error.flatten(),
        });
      }

      const body: PatchUserBody = parsed.data;
      const userId = req.params.id;

      const existing = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          walletAddress: true,
          displayName: true,
          status: true,
          kycStatus: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      if (!existing) {
        return res.status(404).json({ error: 'User not found' });
      }

      let updateData: Record<string, unknown> = {};
      let auditAction: string;
      let note: Record<string, unknown>;

      switch (body.action) {
        case 'suspend':
          updateData = { status: 'SUSPENDED' };
          auditAction = 'USER_SUSPEND';
          note = {
            previousStatus: existing.status,
            newStatus: 'SUSPENDED',
            reason: body.reason ?? null,
          };
          break;
        case 'reinstate':
          updateData = { status: 'ACTIVE' };
          auditAction = 'USER_REINSTATE';
          note = {
            previousStatus: existing.status,
            newStatus: 'ACTIVE',
            reason: body.reason ?? null,
          };
          break;
        case 'setKycStatus':
          updateData = { kycStatus: body.kycStatus };
          auditAction = 'USER_KYC_STATUS_UPDATE';
          note = {
            previousKycStatus: existing.kycStatus,
            newKycStatus: body.kycStatus,
            reason: body.reason ?? null,
          };
          break;
      }

      const updated = await prisma.user.update({
        where: { id: userId },
        data: updateData,
        select: {
          id: true,
          walletAddress: true,
          displayName: true,
          status: true,
          kycStatus: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await writeAuditEntry({
        action: auditAction,
        actorAddress: req.user!.walletAddress,
        targetReference: updated.id,
        note: {
          ...note,
          walletAddress: updated.walletAddress,
        },
      });

      return res.json({ user: serializeUser(updated) });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

export default createAdminUsersRouter;