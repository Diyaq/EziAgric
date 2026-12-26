import cron, { ScheduledTask } from 'node-cron';
import { PrismaClient, TradeStatus } from '@prisma/client';
import { logger } from '../utils/logger';
import { jobHeartbeatService, JobType } from '../services/jobHeartbeatService';
import { contractService } from '../services/contractService';

const prisma = new PrismaClient();

const CRON_SCHEDULE = '0 * * * *'; // Every hour

let scheduledTask: ScheduledTask | null = null;

export interface TradeExpiryJobResult {
  scanned: number;
  expired: number;
  failed: number;
}

/**
 * Runs the trade expiry job once.
 * Finds all trades in AWAITING_DELIVERY state whose evidence_deadline has passed
 * and calls the contract's expire_trade entrypoint for each.
 */
export async function runTradeExpiryJobOnce(): Promise<TradeExpiryJobResult> {
  const result: TradeExpiryJobResult = { scanned: 0, expired: 0, failed: 0 };

  await jobHeartbeatService.ping(JobType.TRADE_EXPIRY, 'started');

  try {
    const now = new Date();

    const expiredTrades = await prisma.trade.findMany({
      where: {
        status: TradeStatus.AWAITING_DELIVERY,
        evidence_deadline: {
          lt: now,
        },
      },
      select: {
        id: true,
        evidence_deadline: true,
      },
    });

    result.scanned = expiredTrades.length;

    logger.info(
      `[TradeExpiryJob] Found ${expiredTrades.length} trade(s) past evidence deadline`,
    );

    for (const trade of expiredTrades) {
      try {
        await contractService.expireTrade(trade.id);
        result.expired += 1;
        logger.info(`[TradeExpiryJob] Successfully expired trade ${trade.id}`);
      } catch (error) {
        result.failed += 1;
        logger.error(
          `[TradeExpiryJob] Failed to expire trade ${trade.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    await jobHeartbeatService.ping(JobType.TRADE_EXPIRY, 'completed', result);

    logger.info(
      `[TradeExpiryJob] Run completed: scanned=${result.scanned}, expired=${result.expired}, failed=${result.failed}`,
    );

    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`[TradeExpiryJob] Job run failed: ${message}`);

    await jobHeartbeatService.ping(JobType.TRADE_EXPIRY, 'failed', {
      ...result,
      error: message,
    });

    throw error;
  }
}

/**
 * Starts the hourly trade expiry cron job.
 * Idempotent: calling multiple times will not schedule duplicate tasks.
 */
export function startTradeExpiryJob(): ScheduledTask {
  if (scheduledTask) {
    logger.warn('[TradeExpiryJob] Job already started; skipping duplicate schedule');
    return scheduledTask;
  }

  scheduledTask = cron.schedule(CRON_SCHEDULE, async () => {
    try {
      await runTradeExpiryJobOnce();
    } catch (error) {
      // Error already logged and heartbeat recorded inside runTradeExpiryJobOnce
      logger.error(
        `[TradeExpiryJob] Unhandled error in scheduled run: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  });

  logger.info(`[TradeExpiryJob] Scheduled hourly job with cron "${CRON_SCHEDULE}"`);

  return scheduledTask;
}

/**
 * Stops the scheduled trade expiry job, if running.
 */
export function stopTradeExpiryJob(): void {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
    logger.info('[TradeExpiryJob] Stopped scheduled job');
  }
}

export default startTradeExpiryJob;