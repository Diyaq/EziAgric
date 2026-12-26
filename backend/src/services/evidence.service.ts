import axios from "axios";
import { createHash } from "crypto";
import { PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../lib/db";
import { ContractService } from "./contract.service";
import { IPFSService, ServiceUnavailableError } from "./ipfs.service";
import { getAdminAllowlistLowercase } from "../lib/accessControl";
import { env } from "../config/env";
import { appLogger } from "../middleware/logger";
import { enqueueEvidenceTranscode } from "../jobs/evidenceTranscode.job";

export class EvidenceAccessDeniedError extends Error {
    status = 403;
    constructor() {
        super("Access denied: you are not a party to this trade");
        this.name = "EvidenceAccessDeniedError";
    }
}

export class EvidenceTradeNotFoundError extends Error {
    status = 404;
    constructor() {
        super("Trade not found");
        this.name = "EvidenceTradeNotFoundError";
    }
}

export class EvidenceValidationError extends Error {
    status = 400;
    constructor(message = "Invalid evidence file") {
        super(message);
        this.name = "EvidenceValidationError";
    }
}

export class EvidenceHashMismatchError extends Error {
    status = 400;
    constructor(message = "Evidence content hash does not match the uploaded payload") {
        super(message);
        this.name = "EvidenceHashMismatchError";
    }
}

export class EvidenceNotFoundError extends Error {
    status = 404;
    constructor() {
        super("Evidence not found");
        this.name = "EvidenceNotFoundError";
    }
}

export class EvidenceRetractionConflictError extends Error {
    status = 409;
    constructor(message: string) {
        super(message);
        this.name = "EvidenceRetractionConflictError";
    }
}

/** Sellers may retract evidence for this long after uploading it. */
export const EVIDENCE_RETRACTION_WINDOW_MS = 60 * 60 * 1000;

export class EvidenceScanError extends Error {
    status = 503;
    constructor(message = "Evidence scan service unavailable") {
        super(message);
        this.name = "EvidenceScanError";
    }
}

export interface EvidenceScanResult {
    clean: boolean;
    reason?: string;
}

export interface EvidenceScanner {
    scan(file: Express.Multer.File): Promise<EvidenceScanResult>;
}

class NoopEvidenceScanner implements EvidenceScanner {
    async scan(): Promise<EvidenceScanResult> {
        return { clean: true };
    }
}

function getEvidenceMetadataRetentionDays(): number {
    return env.EVIDENCE_METADATA_RETENTION_DAYS;
}

function isEvidenceMetadataExpired(createdAt: Date): boolean {
    const retentionMs = getEvidenceMetadataRetentionDays() * 24 * 60 * 60 * 1000;
    return Date.now() - createdAt.getTime() > retentionMs;
}

/** Normalize a client-supplied SHA-256 hex digest (trim + lowercase). */
export function normalizeSha256(value: string): string {
    return value.trim().toLowerCase();
}

/** Compute the SHA-256 hex digest of a buffer. */
export function computeSha256(buffer: Buffer): string {
    return createHash("sha256").update(buffer).digest("hex");
}

type EvidenceDatabase = {
    trade: Pick<PrismaClient["trade"], "findUnique">;
    tradeEvidence: Pick<PrismaClient["tradeEvidence"], "findMany" | "create" | "findUnique" | "updateMany">;
};

export class EvidenceService {
    private ipfs: IPFSService;
    private scanner: EvidenceScanner;
    /** In-process cache: CID → resolved gateway URL */
    private readonly urlCache = new Map<string, string>();
    /** In-process gateway circuit state. */
    private readonly gatewayCircuit = new Map<string, { failures: number; openUntil: number }>();

    constructor(
        private readonly prisma: EvidenceDatabase = defaultPrisma as unknown as EvidenceDatabase,
        ipfs?: IPFSService,
        scanner?: EvidenceScanner,
        private readonly contract: Pick<ContractService, "buildSubmitEvidenceTx"> = new ContractService(),
    ) {
        this.ipfs = ipfs ?? new IPFSService();
        this.scanner = scanner ?? new NoopEvidenceScanner();
    }

    /** Return all evidence records for a trade. Caller must be buyer or seller. */
    async getEvidenceByTradeId(tradeId: string, callerAddress: string) {
        const trade = await this.prisma.trade.findUnique({
            where: { tradeId },
        });

        if (!trade) throw new EvidenceTradeNotFoundError();

        const caller = callerAddress.toLowerCase();
        const isAdmin = getAdminAllowlistLowercase().has(caller);
        if (
            trade.buyerAddress.toLowerCase() !== caller &&
            trade.sellerAddress.toLowerCase() !== caller &&
            !isAdmin
        ) {
            throw new EvidenceAccessDeniedError();
        }

        const records = await this.prisma.tradeEvidence.findMany({
            where: { tradeId, deletedAt: null },
            orderBy: { createdAt: "asc" },
        });

        return records.map((r) => {
            const retentionExpired = isEvidenceMetadataExpired(r.createdAt);
            const derived = r as typeof r & {
                thumbnailCid?: string | null;
                lowResCid?: string | null;
                transcodeStatus?: string | null;
                contentHash?: string | null;
            };
            return {
                id: r.id,
                cid: retentionExpired ? "redacted" : r.cid,
                filename: retentionExpired ? "redacted" : r.filename,
                mimeType: r.mimeType,
                uploadedBy: retentionExpired && !isAdmin ? "redacted" : r.uploadedBy,
                url: retentionExpired ? null : this.resolveGatewayUrl(r.cid),
                contentHash: derived.contentHash ?? null,
                thumbnailCid: retentionExpired ? null : derived.thumbnailCid ?? null,
                thumbnailUrl:
                    retentionExpired || !derived.thumbnailCid
                        ? null
                        : this.resolveGatewayUrl(derived.thumbnailCid),
                lowResCid: retentionExpired ? null : derived.lowResCid ?? null,
                lowResUrl:
                    retentionExpired || !derived.lowResCid
                        ? null
                        : this.resolveGatewayUrl(derived.lowResCid),
                transcodeStatus: derived.transcodeStatus ?? null,
                createdAt: r.createdAt,
                retentionExpired,
            };
        });
    }

    /**
     * Soft-delete evidence the caller uploaded, within the retraction window
     * and before the buyer confirms delivery (trade leaves FUNDED).
     */
    async retractEvidence(evidenceId: number, callerAddress: string, now = new Date()) {
        const evidence = await this.prisma.tradeEvidence.findUnique({
            where: { id: evidenceId },
            include: { trade: { select: { status: true, deliveredAt: true } } },
        });
        if (!evidence || evidence.deletedAt) throw new EvidenceNotFoundError();

        if (evidence.uploadedBy.toLowerCase() !== callerAddress.toLowerCase()) {
            throw new EvidenceAccessDeniedError();
        }

        const { status, deliveredAt } = evidence.trade;
        if (deliveredAt || (status !== "CREATED" && status !== "FUNDED")) {
            throw new EvidenceRetractionConflictError("Buyer has already confirmed delivery");
        }
        if (now.getTime() - evidence.createdAt.getTime() > EVIDENCE_RETRACTION_WINDOW_MS) {
            throw new EvidenceRetractionConflictError("Retraction window has elapsed");
        }

        // Guard on deletedAt so concurrent retractions only succeed once.
        const { count } = await this.prisma.tradeEvidence.updateMany({
            where: { id: evidenceId, deletedAt: null },
            data: { deletedAt: now },
        });
        if (count === 0) throw new EvidenceNotFoundError();

        appLogger.info(
            { event: "EvidenceRetracted", evidenceId, tradeId: evidence.tradeId, retractedBy: callerAddress },
            "Evidence retracted by uploader",
        );
        return { id: evidenceId, tradeId: evidence.tradeId, retractedAt: now };
    }

    /**
     * Upload a video file to IPFS and persist the evidence record.
     * Caller must be buyer or seller of the referenced trade.
     *
     * The client must supply the SHA-256 of the payload; it is recomputed
     * server-side and the upload is rejected on mismatch before pinning.
     *
     * For disputed trades the result carries an unsigned `submit_evidence`
     * transaction anchoring the CID and content hash on-chain; the uploader
     * signs and submits it. The contract rejects evidence in any other status.
     */
    async uploadVideoEvidence(
        tradeId: string,
        callerAddress: string,
        file: Express.Multer.File,
        clientHash?: string,
    ) {
        const trade = await this.prisma.trade.findUnique({ where: { tradeId } });
        if (!trade) throw new EvidenceTradeNotFoundError();

        const caller = callerAddress.toLowerCase();
        if (
            trade.buyerAddress.toLowerCase() !== caller &&
            trade.sellerAddress.toLowerCase() !== caller
        ) {
            throw new EvidenceAccessDeniedError();
        }

        // Validate declared mime type
        const allowed = ["video/mp4", "video/webm"];
        if (!allowed.includes(file.mimetype)) {
            throw new EvidenceValidationError("Unsupported file type");
        }

        // Validate mime by magic bytes to prevent spoofed content-type uploads.
        const sniffed = this.sniffMimeType(file.buffer);
        if (!sniffed || sniffed !== file.mimetype) {
            throw new EvidenceValidationError("File content does not match declared MIME type");
        }

        // Enforce configurable size limit (default 50MB)
        const size = (file as any).size ?? file.buffer.length;
        const MAX = env.EVIDENCE_MAX_BYTES;
        if (size > MAX) {
            throw new EvidenceValidationError("File too large");
        }

        // Require a client-supplied SHA-256 and verify it against the payload
        // before any pinning happens.
        if (!clientHash || typeof clientHash !== "string") {
            throw new EvidenceValidationError("Missing required content hash (sha256)");
        }
        const declaredHash = normalizeSha256(clientHash);
        if (!/^[a-f0-9]{64}$/.test(declaredHash)) {
            throw new EvidenceValidationError("Invalid content hash: expected 64-char hex SHA-256");
        }
        const computedHash = computeSha256(file.buffer);
        if (computedHash !== declaredHash) {
            throw new EvidenceHashMismatchError();
        }

        const scan = await this.runEvidenceScan(file);
        if (!scan.clean) {
            throw new EvidenceValidationError(scan.reason || "Evidence blocked by malware scanner");
        }

        const cid = await this.ipfs.uploadFile(file.buffer, file.originalname);

        const record = await this.prisma.tradeEvidence.create({
            data: {
                tradeId,
                cid,
                filename: file.originalname,
                mimeType: file.mimetype,
                uploadedBy: caller,
                contentHash: computedHash,
            } as any,
        });

        // Kick off background transcoding + thumbnail generation. The original
        // CID above remains the canonical evidence and is never altered.
        try {
            await enqueueEvidenceTranscode({
                evidenceId: record.id,
                tradeId,
                originalCid: cid,
                filename: file.originalname,
            });
        } catch (err) {
            // Enqueue failures must not fail the upload; the job can be retried.
            // eslint-disable-next-line no-console
            console.error("Failed to enqueue evidence transcode job", err);
        }

        return {
            evidenceId: record.id,
            cid,
            contentHash: computedHash,
            ipfsUrl: this.resolveGatewayUrl(cid),
            unsignedXdr:
                trade.status === "DISPUTED"
                    ? await this.buildEvidenceSubmissionXdr(tradeId, callerAddress, cid, computedHash)
                    : null,
        };
    }

    /**
     * Build the on-chain submission for pinned evidence. Returns null on
     * failure: the upload itself has already succeeded and must not be lost.
     */
    private async buildEvidenceSubmissionXdr(
        tradeId: string,
        callerAddress: string,
        cid: string,
        contentHash: string,
    ): Promise<string | null> {
        try {
            const { unsignedXdr } = await this.contract.buildSubmitEvidenceTx({
                tradeId,
                // Sessions carry the address in lowercase; Stellar keys are uppercase.
                callerAddress: callerAddress.toUpperCase(),
                cid,
                contentHash,
            });
            return unsignedXdr;
        } catch (err) {
            appLogger.error({ err, tradeId, cid }, "Failed to build submit_evidence transaction");
            return null;
        }
    }

    /**
     * Proxy-stream a file from the IPFS gateway with optional Range support.
     * Returns an axios response stream so the route can pipe it.
     */
    async streamFromIPFS(cid: string, range?: string) {
        // Build list of gateway base URLs to try. Prefer explicit env var list.
        const urls = this.resolveGatewayUrls(cid);

        const headers: Record<string, string> = {};
        if (range) headers["Range"] = range;

        const timeoutMs = env.IPFS_STREAM_TIMEOUT_MS;

        let lastError: any = null;
        for (const url of urls) {
            if (this.isGatewayCircuitOpen(url)) {
                continue;
            }

            try {
                const response = await axios.get(url, {
                    responseType: "stream",
                    headers,
                    timeout: timeoutMs,
                    validateStatus: (s) => s < 500,
                });
                this.onGatewaySuccess(url);
                return response;
            } catch (err) {
                lastError = err;
                this.onGatewayFailure(url);
            }
        }

        if (lastError) {
            throw new ServiceUnavailableError();
        }
        throw new ServiceUnavailableError();
    }

    /** Resolve and cache the public gateway URL for a CID. */
    private resolveGatewayUrl(cid: string): string {
        if (this.urlCache.has(cid)) {
            return this.urlCache.get(cid)!;
        }
        const url = this.ipfs.getFileUrl(cid);
        this.urlCache.set(cid, url);
        return url;
    }

    private sniffMimeType(buffer: Buffer): "video/mp4" | "video/webm" | null {
        // MP4: bytes 4-7 should contain 'ftyp' marker in ISO BMFF containers.
        if (buffer.length >= 12 && buffer.subarray(4, 8).toString("ascii") === "ftyp") {
            return "video/mp4";
        }
        // WebM/Matroska: EBML magic bytes 0x1A45DFA3.
        if (
            buffer.length >= 4 &&
            buffer[0] === 0x1a &&
            buffer[1] === 0x45 &&
            buffer[2] === 0xdf &&
            buffer[3] === 0xa3
        ) {
            return "video/webm";
        }
        return null;
    }

    private async runEvidenceScan(file: Express.Multer.File): Promise<EvidenceScanResult> {
        try {
            return await this.scanner.scan(file);
        } catch (err) {
            throw new EvidenceScanError();
        }
    }

    private resolveGatewayUrls(cid: string): string[] {
        const explicit = (env.IPFS_GATEWAY_URLS ?? "")
            .split(",")
            .map((base) => base.trim())
            .filter(Boolean);
        if (explicit.length > 0) {
            return explicit.map((base) => `${base.replace(/\/$/, "")}/ipfs/${cid}`);
        }
        return [this.resolveGatewayUrl(cid)];
    }

    private isGatewayCircuitOpen(url: string): boolean {
        const state = this.gatewayCircuit.get(url);
        if (!state) return false;
        if (state.openUntil > Date.now()) return true;
        this.gatewayCircuit.delete(url);
        return false;
    }

    private onGatewaySuccess(url: string): void {
        this.gatewayCircuit.delete(url);
    }

    private onGatewayFailure(url: string): void {
        const state = this.gatewayCircuit.get(url) ?? { failures: 0, openUntil: 0 };
        state.failures += 1;
        if (state.failures >= env.IPFS_GATEWAY_CIRCUIT_FAILURE_THRESHOLD) {
            state.openUntil = Date.now() + env.IPFS_GATEWAY_CIRCUIT_COOLDOWN_MS;
        }
        this.gatewayCircuit.set(url, state);
    }
}
