import { Prisma, PrismaClient, TradeStatus } from "@prisma/client";
import { Response, Router } from "express";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { Parser } from "json2csv";
import { prisma as defaultPrisma } from "../lib/db";
import { authMiddleware } from "../middleware/auth.middleware";
import { appLogger } from "../middleware/logger";
import { validateRequest } from "../middleware/validateRequest";
import { AuthRequest } from "../services/auth.service";
import { createWalletRateLimiter } from "../lib/rateLimit";
import { RATE_LIMIT_CONFIG } from "../config/rateLimit";
import { PLATFORM_FEE_BPS, computeReleaseFee } from "../lib/feeComputation";
import { formatStroopsToDecimal, parseDecimalToStroops } from "../lib/money";

const tradeExportLimiter = createWalletRateLimiter(RATE_LIMIT_CONFIG.tradeExport);

const exportQuerySchema = z.object({
  format: z.enum(["csv", "json"]).default("json"),
  status: z.nativeEnum(TradeStatus).optional(),
  dateFrom: z.string().datetime().optional(),
  dateTo: z.string().datetime().optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(50),
}).refine(
  (value: {
    dateFrom?: string;
    dateTo?: string;
  }) => !value.dateFrom || !value.dateTo || new Date(value.dateFrom) <= new Date(value.dateTo),
  { message: "dateFrom must be before or equal to dateTo", path: ["dateFrom"] },
);

const cooperativeExportQuerySchema = z.object({
  format: z.enum(["csv", "pdf"]).default("csv"),
  status: z.nativeEnum(TradeStatus).optional(),
  dateFrom: z.string().datetime().optional(),
  dateTo: z.string().datetime().optional(),
}).refine(
  (value: {
    dateFrom?: string;
    dateTo?: string;
  }) => !value.dateFrom || !value.dateTo || new Date(value.dateFrom) <= new Date(value.dateTo),
  { message: "dateFrom must be before or equal to dateTo", path: ["dateFrom"] },
);

const exportDateSchema = z.union([z.string().date(), z.string().datetime()], {
  message: "must be a YYYY-MM-DD date or an ISO 8601 datetime",
});

const completedExportQuerySchema = z.object({
  from: exportDateSchema.optional(),
  to: exportDateSchema.optional(),
}).refine(
  (value: { from?: string; to?: string }) =>
    !value.from || !value.to || new Date(value.from) <= endOfRange(value.to),
  { message: "from must be before or equal to to", path: ["from"] },
);

const csvFields = [
  "tradeId",
  "buyerAddress",
  "sellerAddress",
  "amountUsdc",
  "status",
  "fundedAt",
  "deliveredAt",
  "completedAt",
  "createdAt",
  "updatedAt",
];

const cooperativeCsvFields = [
  "tradeId",
  "buyerAddress",
  "sellerAddress",
  "amountUsdc",
  "feeUsdc",
  "netUsdc",
  "status",
  "fundedAt",
  "deliveredAt",
  "completedAt",
  "createdAt",
  "updatedAt",
];

const completedCsvFields = [
  "trade_id",
  "commodity",
  "quantity",
  "price_cngn",
  "counterparty",
  "settled_at",
  "platform_fee",
];

const COOPERATIVE_EXPORT_BATCH_SIZE = 500;
const COMPLETED_EXPORT_BATCH_SIZE = 500;

type CompletedTrade = Prisma.TradeGetPayload<{
  include: { dispute: { select: { id: true } } };
}>;

function caller(req: AuthRequest, res: Response): string | null {
  const walletAddress = req.user?.walletAddress?.trim();
  if (!walletAddress) {
    res.status(401).json({ error: "Unauthorized" });
    return null;
  }
  return walletAddress;
}

function buildWhere(walletAddress: string, query: z.infer<typeof exportQuerySchema>): Prisma.TradeWhereInput {
  const where: Prisma.TradeWhereInput = {
    OR: [{ buyerAddress: walletAddress }, { sellerAddress: walletAddress }],
  };

  if (query.status) {
    where.status = query.status;
  }

  if (query.dateFrom || query.dateTo) {
    where.createdAt = {
      ...(query.dateFrom ? { gte: new Date(query.dateFrom) } : {}),
      ...(query.dateTo ? { lte: new Date(query.dateTo) } : {}),
    };
  }

  return where;
}

function buildCooperativeWhere(
  memberAddresses: string[],
  query: z.infer<typeof cooperativeExportQuerySchema>,
): Prisma.TradeWhereInput {
  const where: Prisma.TradeWhereInput = {
    OR: [
      { buyerAddress: { in: memberAddresses } },
      { sellerAddress: { in: memberAddresses } },
    ],
  };

  if (query.status) {
    where.status = query.status;
  }

  if (query.dateFrom || query.dateTo) {
    where.createdAt = {
      ...(query.dateFrom ? { gte: new Date(query.dateFrom) } : {}),
      ...(query.dateTo ? { lte: new Date(query.dateTo) } : {}),
    };
  }

  return where;
}

/** A date-only upper bound covers that whole UTC day. */
function endOfRange(to: string): Date {
  return new Date(to.includes("T") ? to : `${to}T23:59:59.999Z`);
}

function buildCompletedWhere(
  walletAddress: string,
  query: z.infer<typeof completedExportQuerySchema>,
): Prisma.TradeWhereInput {
  const where: Prisma.TradeWhereInput = {
    status: TradeStatus.COMPLETED,
    OR: [{ buyerAddress: walletAddress }, { sellerAddress: walletAddress }],
  };

  if (query.from || query.to) {
    const range = {
      ...(query.from ? { gte: new Date(query.from) } : {}),
      ...(query.to ? { lte: endOfRange(query.to) } : {}),
    };
    // Same fallback as `settled_at`: rows without completedAt use updatedAt.
    where.AND = [{ OR: [{ completedAt: range }, { completedAt: null, updatedAt: range }] }];
  }

  return where;
}

/** Stop spreadsheets from evaluating user-entered text as a formula. */
function escapeCsvFormula(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/**
 * Platform fee for a released trade. Blank for disputed trades: their fee
 * depends on the mediator's ruling, which is not stored off-chain.
 */
function platformFee(trade: CompletedTrade): string {
  if (trade.dispute) return "";
  try {
    const { fee } = computeReleaseFee(parseDecimalToStroops(trade.amountUsdc), PLATFORM_FEE_BPS);
    return formatStroopsToDecimal(BigInt(fee));
  } catch {
    // A malformed legacy amount must not abort the whole export.
    return "";
  }
}

function serializeCompletedTrade(trade: CompletedTrade, walletAddress: string) {
  const quantity = [trade.quantity, trade.unit].filter(Boolean).join(" ");
  return {
    trade_id: trade.tradeId,
    commodity: escapeCsvFormula(trade.commodity ?? ""),
    quantity: escapeCsvFormula(quantity),
    price_cngn: trade.amountUsdc,
    counterparty: trade.buyerAddress === walletAddress ? trade.sellerAddress : trade.buyerAddress,
    settled_at: (trade.completedAt ?? trade.updatedAt).toISOString(),
    platform_fee: platformFee(trade),
  };
}

function serializeTrade(trade: Record<string, unknown>) {
  return {
    tradeId: trade.tradeId,
    buyerAddress: trade.buyerAddress,
    sellerAddress: trade.sellerAddress,
    amountUsdc: trade.amountUsdc,
    status: trade.status,
    fundedAt: trade.fundedAt,
    deliveredAt: trade.deliveredAt,
    completedAt: trade.completedAt,
    createdAt: trade.createdAt,
    updatedAt: trade.updatedAt,
  };
}

function toNumber(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function computeFee(amountUsdc: unknown): number {
  const amount = toNumber(amountUsdc);
  const feeRate = toNumber((RATE_LIMIT_CONFIG as { tradeFeeRate?: number }).tradeFeeRate ?? 0);
  return Math.round(amount * feeRate * 100) / 100;
}

function serializeCooperativeTrade(trade: Record<string, unknown>) {
  const amountUsdc = toNumber(trade.amountUsdc);
  const feeUsdc = computeFee(trade.amountUsdc);
  return {
    tradeId: trade.tradeId,
    buyerAddress: trade.buyerAddress,
    sellerAddress: trade.sellerAddress,
    amountUsdc,
    feeUsdc,
    netUsdc: Math.round((amountUsdc - feeUsdc) * 100) / 100,
    status: trade.status,
    fundedAt: trade.fundedAt,
    deliveredAt: trade.deliveredAt,
    completedAt: trade.completedAt,
    createdAt: trade.createdAt,
    updatedAt: trade.updatedAt,
  };
}

function escapePdfText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function buildPdf(lines: string[]): Buffer {
  const contentLines = lines.map((line, index) => {
    const y = 800 - index * 14;
    return `BT /F1 10 Tf 40 ${y} Td (${escapePdfText(line)}) Tj ET`;
  });
  const content = contentLines.join("\n");

  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(content, "utf8")} >>\nstream\n${content}\nendstream`,
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((obj, index) => {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += `${index + 1} 0 obj\n${obj}\nendobj\n`;
  });

  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.forEach((offset) => {
    pdf += `${offset.toString().padStart(10, "0")} 00000 n \n`;
  });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  return Buffer.from(pdf, "utf8");
}

export function createTradeExportRouter(prisma: PrismaClient = defaultPrisma) {
  const router = Router();

  router.get(
    "/export",
    authMiddleware,
    tradeExportLimiter,
    validateRequest({ query: exportQuerySchema }),
    async (req: AuthRequest, res: Response, next) => {
      try {
        const walletAddress = caller(req, res);
        if (!walletAddress) return;

        const query = req.query as unknown as z.infer<typeof exportQuerySchema>;
        const where = buildWhere(walletAddress, query);

        if (query.format === "csv") {
          const trades = await prisma.trade.findMany({
            where,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          });
          const rows = trades.map((trade: unknown) => serializeTrade(trade as any));
          const parser = new Parser({ fields: csvFields });
          const csv = parser.parse(rows);
          res.setHeader("Content-Type", "text/csv; charset=utf-8");
          res.setHeader("Content-Disposition", "attachment; filename=\"trades-export.csv\"");
          res.status(200).send(`\ufeff${csv}`);
          return;
        }

        const skip = (query.page - 1) * query.limit;
        const [trades, total] = await Promise.all([
          prisma.trade.findMany({
            where,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip,
            take: query.limit,
          }),
          prisma.trade.count({ where }),
        ]);

        res.status(200).json({
          items: trades.map((trade: unknown) => serializeTrade(trade as any)),
          pagination: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages: Math.ceil(total / query.limit),
          },
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/export.csv",
    authMiddleware,
    tradeExportLimiter,
    validateRequest({ query: completedExportQuerySchema }),
    async (req: AuthRequest, res: Response, next) => {
      try {
        const walletAddress = caller(req, res);
        if (!walletAddress) return;

        const query = req.query as unknown as z.infer<typeof completedExportQuerySchema>;
        const where = buildCompletedWhere(walletAddress, query);

        const fetchBatch = (cursor?: number): Promise<CompletedTrade[]> =>
          prisma.trade.findMany({
            where,
            include: { dispute: { select: { id: true } } },
            orderBy: { id: "desc" },
            take: COMPLETED_EXPORT_BATCH_SIZE,
            ...(cursor !== undefined ? { skip: 1, cursor: { id: cursor } } : {}),
          });

        // Query before sending headers so a database failure is still a JSON error.
        const firstBatch = await fetchBatch();
        const parser = new Parser({ fields: completedCsvFields, header: false });

        async function* csvChunks() {
          yield `\ufeff${completedCsvFields.map((field) => `"${field}"`).join(",")}\n`;
          let batch = firstBatch;
          while (batch.length > 0) {
            yield `${parser.parse(batch.map((trade) => serializeCompletedTrade(trade, walletAddress!)))}\n`;
            if (batch.length < COMPLETED_EXPORT_BATCH_SIZE) break;
            batch = await fetchBatch(batch[batch.length - 1].id);
          }
        }

        const today = new Date().toISOString().slice(0, 10);
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="trades-${today}.csv"`);
        await pipeline(Readable.from(csvChunks()), res);
      } catch (error) {
        if (res.headersSent || res.destroyed) {
          // Mid-stream failure or client disconnect: pipeline already closed the response.
          appLogger.error({ error }, "Trade CSV export aborted");
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    "/cooperative/:cooperativeId/export",
    authMiddleware,
    tradeExportLimiter,
    validateRequest({ query: cooperativeExportQuerySchema }),
    async (req: AuthRequest, res: Response, next) => {
      try {
        const walletAddress = caller(req, res);
        if (!walletAddress) return;

        const { cooperativeId } = req.params;
        const query = req.query as unknown as z.infer<typeof cooperativeExportQuerySchema>;

        const membership = await prisma.cooperativeMember.findFirst({
          where: { cooperativeId, walletAddress },
        });

        if (!membership || membership.role !== "MANAGER") {
          res.status(403).json({ error: "Forbidden: cooperative manager access required" });
          return;
        }

        const members = await prisma.cooperativeMember.findMany({
          where: { cooperativeId },
          select: { walletAddress: true },
        });
        const memberAddresses = members.map((member: { walletAddress: string }) => member.walletAddress);

        if (memberAddresses.length === 0) {
          res.status(200).json({ items: [], totals: { amountUsdc: 0, feeUsdc: 0, netUsdc: 0 } });
          return;
        }

        const where = buildCooperativeWhere(memberAddresses, query);

        if (query.format === "csv") {
          res.setHeader("Content-Type", "text/csv; charset=utf-8");
          res.setHeader(
            "Content-Disposition",
            `attachment; filename="cooperative-${cooperativeId}-statement.csv"`,
          );

          const parser = new Parser({ fields: cooperativeCsvFields, header: true });
          res.write(`\ufeff${parser.parse([])}\n`);

          let cursor: string | undefined;
          let totals = { amountUsdc: 0, feeUsdc: 0, netUsdc: 0 };

          for (;;) {
            const batch = await prisma.trade.findMany({
              where,
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              take: COOPERATIVE_EXPORT_BATCH_SIZE,
              ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
            });

            if (batch.length === 0) break;

            const rows = batch.map((trade: unknown) => {
              const row = serializeCooperativeTrade(trade as any);
              totals.amountUsdc += row.amountUsdc;
              totals.feeUsdc += row.feeUsdc;
              totals.netUsdc += row.netUsdc;
              return row;
            });

            res.write(`${parser.parse(rows)}\n`);
            cursor = (batch[batch.length - 1] as { id: string }).id;
            if (batch.length < COOPERATIVE_EXPORT_BATCH_SIZE) break;
          }

          const totalsRow = [
            "TOTALS",
            "",
            "",
            totals.amountUsdc.toFixed(2),
            totals.feeUsdc.toFixed(2),
            totals.netUsdc.toFixed(2),
            "",
            "",
            "",
            "",
            "",
            "",
          ];
          res.write(`${parser.parse([totalsRow as unknown as Record<string, unknown>])}\n`);
          res.end();
          return;
        }

        const lines: string[] = [
          `Cooperative Statement - ${cooperativeId}`,
          `Generated: ${new Date().toISOString()}`,
          `Range: ${query.dateFrom ?? "start"} to ${query.dateTo ?? "now"}`,
          "",
          "Trade ID | Buyer | Seller | Amount | Fee | Net | Status",
        ];

        let totals = { amountUsdc: 0, feeUsdc: 0, netUsdc: 0 };
        let cursor: string | undefined;

        for (;;) {
          const batch = await prisma.trade.findMany({
            where,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: COOPERATIVE_EXPORT_BATCH_SIZE,
            ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
          });

          if (batch.length === 0) break;

          batch.forEach((trade: unknown) => {
            const row = serializeCooperativeTrade(trade as any);
            totals.amountUsdc += row.amountUsdc;
            totals.feeUsdc += row.feeUsdc;
            totals.netUsdc += row.netUsdc;
            lines.push(
              `${row.tradeId} | ${row.buyerAddress} | ${row.sellerAddress} | ${row.amountUsdc.toFixed(2)} | ${row.feeUsdc.toFixed(2)} | ${row.netUsdc.toFixed(2)} | ${row.status}`,
            );
          });

          cursor = (batch[batch.length - 1] as { id: string }).id;
          if (batch.length < COOPERATIVE_EXPORT_BATCH_SIZE) break;
        }

        lines.push("");
        lines.push(
          `TOTALS | Amount: ${totals.amountUsdc.toFixed(2)} | Fees: ${totals.feeUsdc.toFixed(2)} | Net: ${totals.netUsdc.toFixed(2)}`,
        );

        const pdf = buildPdf(lines);
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="cooperative-${cooperativeId}-statement.pdf"`,
        );
        res.status(200).send(pdf);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}

export const tradeExportRoutes = createTradeExportRouter();
