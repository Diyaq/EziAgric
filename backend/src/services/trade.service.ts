import crypto from "crypto";
import { Prisma, PrismaClient, Trade, TradeStatus, DisputeStatus } from "@prisma/client";
import { prisma as defaultPrisma } from "../lib/db";
import { ContractService } from "./contract.service";
import { shareToBps, type SellerShareInput } from "../schemas/domain/trade";
import { appLogger } from "../middleware/logger";
import { TracingHelper } from "../config/tracing";
import { formatStroopsToDecimal, parseDecimalToStroops } from "../lib/money";
import {
  recordTradeFunnelEvent,
  recordTimeToFund,
  recordTimeToRelease,
  recordTradeGmv,
} from "../lib/metrics";

/**
 * Settlement asset code used when backfilling/deriving the asset-agnostic
 * `amount` + `assetCode` fields from the legacy `amountUsdc` column.
 * cNGN is the settlement asset per the README.
 */
export const DEFAULT_SETTLEMENT_ASSET_CODE =
  process.env.SETTLEMENT_ASSET_CODE ?? "cNGN";

function parseAdminPubkeys(): Set<string> {
  const raw = process.env.ADMIN_STELLAR_PUBKEYS ?? "";
  return new Set(
    raw
      .split(",")
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  );
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function sanitizeLogField(value: string, maxLength = 200): string {
  return String(value).replace(/[\r\n\t]/g, "_").slice(0, maxLength);
}

/**
 * Resolve the asset-agnostic amount for a trade, preferring the new `amount`
 * column and falling back to the legacy `amountUsdc` during the transition.
 */
function resolveTradeAmount(trade: {
  amount?: Prisma.Decimal | string | null;
  amountUsdc?: Prisma.Decimal | string | null;
}): string {
  const value = trade.amount ?? trade.amountUsdc;
  return value == null ? "0" : String(value);
}

/**
 * Resolve the settlement asset code for a trade, preferring the new
 * `assetCode` column and falling back to the configured settlement asset.
 */
function resolveTradeAssetCode(trade: {
  assetCode?: string | null;
}): string {
  return trade.assetCode ?? DEFAULT_SETTLEMENT_ASSET_CODE;
}

/**
 * Serialize a trade for API responses, exposing the asset-agnostic `amount`
 * and `assetCode` while keeping `amountUsdc` for backward compatibility.
 */
export function serializeTrade<T extends {
  amount?: Prisma.Decimal | string | null;
  amountUsdc?: Prisma.Decimal | string | null;
  assetCode?: string | null;
}>(trade: T) {
  const amount = resolveTradeAmount(trade);
  return {
    ...trade,
    amount,
    assetCode: resolveTradeAssetCode(trade),
    // Legacy alias retained during the two-step migration.
    amountUsdc: trade.amountUsdc ?? amount,
  };
}

export interface CreatePendingTradeInput {
  tradeId: string;
  buyerAddress: string;
  sellerAddress: string;
  /** Set for multi-seller trades. `sellerAddress` is then the first seller. */
  sellers?: SellerShareInput[];
  amountUsdc: string;
  buyerLossBps: number;
  sellerLossBps: number;
  commodity?: string;
  quantity?: string;
  unit?: string;
}

export type TradeListFilters = {
  status?: TradeStatus;
  page?: number;
  limit?: number;
  sort?: string;
};

type TradeDatabase = Pick<
  PrismaClient,
  "trade" | "dispute" | "disputeCategory" | "tradeFlag"
> &
  Partial<Pick<PrismaClient, "userWatchlist" | "tradeSeller">>;

export class TradeAccessDeniedError extends Error {
  constructor() {
    super("Forbidden");
    this.name = "TradeAccessDeniedError";
  }
}

export class DisputeTradeStatusError extends Error {
  status = 400;
  constructor(status: string) {
    super(`Trade must be in FUNDED or DELIVERED status to initiate a dispute (current: ${status})`);
    this.name = "DisputeTradeStatusError";
  }
}

export class DisputeCategoryValidationError extends Error {
  status = 400;

  constructor(category: string | number) {
    super(`Invalid dispute category: ${category}`);
    this.name = "DisputeCategoryValidationError";
  }
}

export type TradeFlagReason =
  | "fraud"
  | "price_manipulation"
  | "fake_listing"
  | "other";

export interface FlagTradeInput {
  reason: TradeFlagReason;
  details: string;
}

export class TradeNotFoundError extends Error {
  status = 404;

  constructor(id: string) {
    super(`Trade not found: ${id}`);
    this.name = "TradeNotFoundError";
  }
}

export class TradeAlreadyFlaggedError extends Error {
  status = 409;

  constructor() {
    super("Trade has already been flagged by this user");
    this.name = "TradeAlreadyFlaggedError";
  }
}

export class TradeService {
  constructor(
    private readonly prisma: TradeDatabase = defaultPrisma,
    private readonly contractService: ContractService = new ContractService(),
  ) { }

  async createPendingTrade(input: CreatePendingTradeInput): Promise<Trade> {
    appLogger.info({
      requestId: undefined, // Will be filled by context if available
      userId: sanitizeLogField(input.buyerAddress),
      paymentId: sanitizeLogField(input.tradeId),
      provider: "stellar",
      status: "authorization_started",
      timestamp: new Date().toISOString()
    }, "Payment authorization started");

    TracingHelper.addEvent("authorization_started", {
      paymentId: sanitizeLogField(input.tradeId),
      userId: sanitizeLogField(input.buyerAddress)
    });

    const { sellers, ...tradeInput } = input;
    const trade = await this.prisma.trade.create({
      data: {
        ...tradeInput,
        // Mirror the legacy amount into the asset-agnostic columns so new
        // rows are readable through both fields during the transition.
        amount: input.amountUsdc,
        assetCode: DEFAULT_SETTLEMENT_ASSET_CODE,
        status: TradeStatus.PENDING_SIGNATURE,
        ...(sellers
          ? {
              sellers: {
                create: sellers.map((seller, position) => ({
                  address: seller.address.toLowerCase(),
                  shareBps: shareToBps(seller.sharePercent),
                  position,
                })),
              },
            }
          : {}),
      },
    });
    // KPI: record the pending creation so the funnel tracks attempts from the
    // DB side (the on-chain TradeCreated event handler records "created" again
    // once the tx is confirmed, keeping both counts for reconciliation).
    recordTradeFunnelEvent("created");
    return trade;
  }

  /** Matches every trade the address takes part in, including as a co-seller. */
  private async participantFilter(address: string): Promise<Prisma.TradeWhereInput[]> {
    const conditions: Prisma.TradeWhereInput[] = [
      { buyerAddress: address },
      { sellerAddress: address },
    ];
    const shares = await this.prisma.tradeSeller?.findMany({
      where: { address: address.toLowerCase() },
      select: { tradeId: true },
    });
    if (shares?.length) {
      conditions.push({ tradeId: { in: shares.map((share) => share.tradeId) } });
    }
    return conditions;
  }

  async listUserTrades(address: string, filters: TradeListFilters) {
    const page = Math.max(1, filters.page ?? 1);
    const limit = Math.min(100, Math.max(1, filters.limit ?? 20));
    const skip = (page - 1) * limit;
    const orderBy = this.parseSort(filters.sort);

    const where: Prisma.TradeWhereInput = {
      OR: await this.participantFilter(address),
      ...(filters.status ? { status: filters.status } : {}),
    };

    const watchlist = this.prisma.userWatchlist;
    if (watchlist) {
      // Prisma cannot order a relation by whether it belongs to *this* caller.
      // Fetch the caller's indexed bookmarks first, then query only the
      // remaining trades for the rest of the page. This keeps watched trades at
      // the top without incorrectly promoting trades watched by other users.
      const [entries, total] = await Promise.all([
        watchlist.findMany({
          where: { userAddress: address.toLowerCase() },
          include: { trade: true },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        }),
        this.prisma.trade.count({ where }),
      ]);
      const watched = entries
        .map((entry) => entry.trade)
        .filter((trade) =>
          !filters.status || trade.status === filters.status,
        );
      const watchedIds = watched.map((trade) => trade.tradeId);
      const watchedPage = watched.slice(skip, skip + limit);
      const remainingSlots = limit - watchedPage.length;
      const remainingSkip = Math.max(0, skip - watched.length);
      const unwatchlisted = remainingSlots > 0
        ? await this.prisma.trade.findMany({
          where: watchedIds.length > 0
            ? { AND: [where, { NOT: { tradeId: { in: watchedIds } } }] }
            : where,
          orderBy,
          skip: remainingSkip,
          take: remainingSlots,
        })
        : [];

      return {
        items: [...watchedPage, ...unwatchlisted].map(serializeTrade),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      };
    }

    const [items, total] = await Promise.all([
      this.prisma.trade.findMany({
        where,
        orderBy,
        skip,
        take: limit,
      }),
      this.prisma.trade.count({ where }),
    ]);

    return {
      items: items.map(serializeTrade),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async getTradeById(id: string, callerAddress: string) {
    const numericId = Number(id);
    const orConditions: Prisma.TradeWhereInput[] = [{ tradeId: id }];

    if (Number.isInteger(numericId) && numericId > 0) {
      orConditions.push({ id: numericId });
    }

    const trade = await this.prisma.trade.findFirst({
      where: {
        OR: orConditions,
      },
    });

    if (!trade) {
      return null;
    }

    const sellers =
      (await this.prisma.tradeSeller?.findMany({
        where: { tradeId: trade.tradeId },
        orderBy: { position: "asc" },
      })) ?? [];

    const caller = callerAddress.toLowerCase();
    if (
      trade.buyerAddress.toLowerCase() !== caller &&
      trade.sellerAddress.toLowerCase() !== caller &&
      !sellers.some((seller) => seller.address === caller) &&
      !parseAdminPubkeys().has(caller)
    ) {
      throw new TradeAccessDeniedError();
    }

    return {
      ...serializeTrade(trade),
      ...(sellers.length > 0
        ? {
            sellers: sellers.map((seller) => ({
              address: seller.address,
              sharePercent: seller.shareBps / 100,
            })),
          }
        : {}),
    };
  }

  async getUserStats(address: string) {
    const trades = await this.prisma.trade.findMany({
      where: {
        OR: await this.participantFilter(address),
      },
      select: {
        amount: true,
        amountUsdc: true,
        status: true,
      },
    });

    const openStatuses = new Set<TradeStatus>([
      TradeStatus.PENDING_SIGNATURE,
      TradeStatus.CREATED,
      TradeStatus.FUNDED,
      TradeStatus.DELIVERED,
      TradeStatus.DISPUTED,
    ]);

    const totalTrades = trades.length;
    // Accumulated in integer stroops: summing `Number(amountUsdc)` lost
    // precision above 2^53 stroops and drifted further with every addition.
    const totalVolumeStroops = trades.reduce((sum, trade) => {
      try {
        return sum + parseDecimalToStroops(resolveTradeAmount(trade));
      } catch {
        // A malformed legacy row must not take down the whole stats call.
        return sum;
      }
    }, 0n);
    const openTrades = trades.filter((trade) => openStatuses.has(trade.status)).length;

    return {
      totalTrades,
      totalVolume: formatStroopsToDecimal(totalVolumeStroops),
      openTrades,
    };
  }

  private parseSort(sort?: string): Prisma.TradeOrderByWithRelationInput[] {
    if (!sort) {
      return [{ createdAt: "desc" }, { id: "desc" }];
    }

    const [fieldRaw, dirRaw] = sort.split(":");
    const field = fieldRaw as keyof Prisma.TradeOrderByWithRelationInput;
    const direction = dirRaw?.toLowerCase() === "asc" ? "asc" : "desc";

    const allowedFields = new Set<string>([
      "id",
      "tradeId",
      "buyerAddress",
      "sellerAddress",
      "amountUsdc",
      "status",
      "createdAt",
      "updatedAt",
    ]);

    if (!allowedFields.has(fieldRaw)) {
      return [{ createdAt: "desc" }, { id: "desc" }];
    }

    if (fieldRaw === "id") {
      return [{ id: direction }];
    }

    return [{ [field]: direction }, { id: direction }];
  }

  async initiateDispute(
    id: string,
    callerAddress: string,
    reason: string,
    category: string,
    categoryId?: number,
  ) {
    const trade = await this.getTradeById(id, callerAddress);
    if (!trade) {
      throw new Error("Trade not found");
    }

    // Access check is already done by getTradeById, but let's be explicit
    if (trade.buyerAddress !== callerAddress && trade.sellerAddress !== callerAddress) {
      throw new TradeAccessDeniedError();
    }

    // Check status: FUNDED or DELIVERED
    if (trade.status !== TradeStatus.FUNDED && trade.status !== TradeStatus.DELIVERED) {
      throw new DisputeTradeStatusError(trade.status);
    }

    const resolvedCategoryId = await this.resolveDisputeCategoryId(category, categoryId);
    const reasonHash = sha256(reason);

    // Build contract transaction
    // Note: getTradeById handles both numeric and string IDs for local lookup,
    // but the contract needs the tradeId (the blockchain-sourced one).
    const { unsignedXdr } = await this.contractService.buildInitiateDisputeTx({
      tradeId: trade.tradeId,
      initiatorAddress: callerAddress,
      reasonHash,
    });

    // Create DB record
    // We store the plaintext reason for human review.
    await this.prisma.dispute.create({
      data: {
        tradeId: trade.tradeId,
        initiator: callerAddress,
        reason,
        status: DisputeStatus.OPEN,
        categoryId: resolvedCategoryId,
      },
    });

    return { unsignedXdr };
  }

  private async resolveDisputeCategoryId(category: string, categoryId?: number): Promise<number> {
    if (categoryId !== undefined) {
      const categoryRecord = await this.prisma.disputeCategory.findFirst({
        where: { id: categoryId, isActive: true },
        select: { id: true },
      });

      if (!categoryRecord) {
        throw new DisputeCategoryValidationError(categoryId);
      }

      return categoryRecord.id;
    }

    const normalizedCategory = category.trim();
    if (!normalizedCategory) {
      throw new DisputeCategoryValidationError(category);
    }

    const categoryRecord = await this.prisma.disputeCategory.findFirst({
      where: { name: normalizedCategory, isActive: true },
      select: { id: true },
    });

    if (!categoryRecord) {
      throw new DisputeCategoryValidationError(normalizedCategory);
    }

    return categoryRecord.id;
  }

  /**
   * Flag a trade for moderation. One flag per reporter per trade; duplicate
   * flags surface as a 409 conflict. Reporter identity is stored for audit
   * purposes but never exposed to trade participants.
   */
  async flagTrade(
    tradeId: string,
    reporterAddress: string,
    input: FlagTradeInput,
  ) {
    const numericId = Number(tradeId);
    const orConditions: Prisma.TradeWhereInput[] = [{ tradeId }];
    if (Number.isInteger(numericId) && numericId > 0) {
      orConditions.push({ id: numericId });
    }

    const trade = await this.prisma.trade.findFirst({
      where: { OR: orConditions },
      select: { id: true, tradeId: true },
    });

    if (!trade) {
      throw new TradeNotFoundError(tradeId);
    }

    const reporter = reporterAddress.toLowerCase();

    try {
      const flag = await this.prisma.tradeFlag.create({
        data: {
          tradeId: trade.tradeId,
          reporterAddress: reporter,
          reason: input.reason,
          details: input.details,
        },
      });

      return {
        id: flag.id,
        tradeId: flag.tradeId,
        reason: flag.reason,
        details: flag.details,
        createdAt: flag.createdAt,
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new TradeAlreadyFlaggedError();
      }
      throw error;
    }
  }

  /**
   * List flagged trades for the admin moderation queue. Reporter addresses are
   * deliberately omitted from the returned shape.
   */
  async listFlaggedTrades(filters: { page?: number; limit?: number } = {}) {
    const page = Math.max(1, filters.page ?? 1);
    const limit = Math.min(100, Math.max(1, filters.limit ?? 20));
    const skip = (page - 1) * limit;

    const [flags, total] = await Promise.all([
      this.prisma.tradeFlag.findMany({
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip,
        take: limit,
        include: {
          trade: true,
        },
      }),
      this.prisma.tradeFlag.count(),
    ]);

    const grouped = new Map<
      string,
      {
        trade: (typeof flags)[number]["trade"];
        flagCount: number;
        reasons: Set<string>;
        latestFlagAt: Date;
      }
    >();

    for (const flag of flags) {
      const existing = grouped.get(flag.tradeId);
      if (existing) {
        existing.flagCount += 1;
        existing.reasons.add(flag.reason);
        if (flag.createdAt > existing.latestFlagAt) {
          existing.latestFlagAt = flag.createdAt;
        }
      } else {
        grouped.set(flag.tradeId, {
          trade: flag.trade,
          flagCount: 1,
          reasons: new Set([flag.reason]),
          latestFlagAt: flag.createdAt,
        });
      }
    }

    const items = Array.from(grouped.values()).map((entry) => ({
      ...serializeTrade(entry.trade),
      flagCount: entry.flagCount,
      reasons: Array.from(entry.reasons),
      latestFlagAt: entry.latestFlagAt,
    }));

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  /** Alias for listUserTrades — used by trade.controller.test.ts */
  listTrades = this.listUserTrades.bind(this);
}
