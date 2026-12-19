import { PrismaClient } from "@prisma/client";
import { NextFunction, Response, Router } from "express";
import { z } from "zod";
import { RATE_LIMIT_CONFIG } from "../config/rateLimit";
import { canManageCooperativeMembers } from "../lib/accessControl";
import { callerAddress } from "../lib/callerAddress";
import {
  DEFAULT_CURSOR_LIMIT,
  InvalidCursorError,
  MAX_CURSOR_LIMIT,
  paginateWithCursor,
} from "../lib/cursorPagination";
import { prisma as defaultPrisma } from "../lib/db";
import { createIpRateLimiter } from "../lib/rateLimit";
import { authMiddleware } from "../middleware/auth.middleware";
import { validateRequest } from "../middleware/validateRequest";
import { AuthRequest } from "../services/auth.service";

/** Largest value a Postgres INTEGER primary key can hold. */
const MAX_USER_ID = 2_147_483_647;

const coopParamsSchema = z.object({
  id: z.string().min(1, "Cooperative ID is required").max(255),
});

const coopMemberParamsSchema = coopParamsSchema.extend({
  userId: z.coerce.number().int().positive().max(MAX_USER_ID),
});

const listMembersQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().positive().max(MAX_CURSOR_LIMIT).default(DEFAULT_CURSOR_LIMIT),
});

/** Anonymous callers pass through; a token, when sent, must still be valid. */
function optionalAuth(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.headers.authorization) {
    next();
    return;
  }
  return authMiddleware(req, res, next);
}

export function createCoopsRouter(prisma: PrismaClient = defaultPrisma) {
  const router = Router();

  router.use(createIpRateLimiter(RATE_LIMIT_CONFIG.user));

  const cooperativeExists = async (id: string): Promise<boolean> =>
    (await prisma.cooperative.findUnique({ where: { id }, select: { id: true } })) !== null;

  const isCooperativeAdmin = async (cooperativeId: string, address: string): Promise<boolean> => {
    const membership = await prisma.cooperativeMember.findUnique({
      where: {
        cooperativeId_walletAddress: { cooperativeId, walletAddress: address.toLowerCase() },
      },
      select: { role: true },
    });
    return membership !== null && canManageCooperativeMembers(membership.role);
  };

  /**
   * GET /coops/:id/members
   * Cooperative admins (OWNER/MANAGER) get the paginated member list; everyone
   * else, including anonymous callers, only gets the member count.
   */
  router.get(
    "/:id/members",
    optionalAuth,
    validateRequest({ params: coopParamsSchema, query: listMembersQuerySchema }),
    async (req: AuthRequest, res: Response, next: NextFunction) => {
      try {
        const cooperativeId = req.params.id as string;
        if (!(await cooperativeExists(cooperativeId))) {
          res.status(404).json({ error: "Cooperative not found" });
          return;
        }

        const memberCount = await prisma.cooperativeMember.count({ where: { cooperativeId } });

        const caller = req.user?.walletAddress?.trim();
        if (!caller || !(await isCooperativeAdmin(cooperativeId, caller))) {
          res.status(200).json({ memberCount });
          return;
        }

        const { cursor, limit } = req.query as unknown as z.infer<typeof listMembersQuerySchema>;
        const page = await paginateWithCursor({
          findMany: ({ take, skip, cursor: after }) =>
            prisma.cooperativeMember.findMany({
              where: { cooperativeId },
              orderBy: { id: "asc" },
              take,
              skip,
              cursor: after,
              select: {
                id: true,
                walletAddress: true,
                role: true,
                joinedAt: true,
                user: { select: { id: true, displayName: true } },
              },
            }),
          orderBy: { id: "asc" },
          cursor,
          limit,
        });

        res.status(200).json({
          memberCount,
          items: page.items.map((member) => ({
            userId: member.user.id,
            displayName: member.user.displayName,
            walletAddress: member.walletAddress,
            role: member.role,
            joinedAt: member.joinedAt,
          })),
          pageInfo: page.pageInfo,
        });
      } catch (error) {
        if (error instanceof InvalidCursorError) {
          res.status(400).json({ error: error.message });
          return;
        }
        next(error);
      }
    },
  );

  /**
   * GET /coops/:id/members/:userId
   * Membership status of one user. Any authenticated caller learns whether the
   * user is a member; role and join date are limited to the user themselves and
   * cooperative admins, so the member list can't be rebuilt by walking IDs.
   */
  router.get(
    "/:id/members/:userId",
    authMiddleware,
    validateRequest({ params: coopMemberParamsSchema }),
    async (req: AuthRequest, res: Response, next: NextFunction) => {
      const caller = callerAddress(req, res);
      if (!caller) return;

      try {
        const { id: cooperativeId, userId } = req.params as unknown as z.infer<
          typeof coopMemberParamsSchema
        >;
        if (!(await cooperativeExists(cooperativeId))) {
          res.status(404).json({ error: "Cooperative not found" });
          return;
        }

        const membership = await prisma.cooperativeMember.findFirst({
          where: { cooperativeId, user: { id: userId } },
          select: { walletAddress: true, role: true, joinedAt: true },
        });
        if (!membership) {
          res.status(200).json({ userId, isMember: false });
          return;
        }

        const canSeeDetails =
          membership.walletAddress === caller.toLowerCase() ||
          (await isCooperativeAdmin(cooperativeId, caller));

        res.status(200).json({
          userId,
          isMember: true,
          ...(canSeeDetails ? { role: membership.role, joinedAt: membership.joinedAt } : {}),
        });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
