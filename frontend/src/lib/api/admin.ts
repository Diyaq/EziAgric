/**
 * Guarded client helpers for the protected `/admin` routes (#22).
 *
 * Every admin call goes through here rather than being hand-rolled at the call
 * site, so three things stay consistent across web and mobile:
 *
 *   1. An admin token is required. Calls refuse to leave the client without
 *      one, instead of sending an anonymous request and getting a 401 back.
 *   2. Failures are mapped to `AdminApiError`, which names the failure mode
 *      (`unauthenticated`, `forbidden`, `validation`, `not_found`, `conflict`,
 *      `rate_limited`, `server`, `network`) so callers can branch on the reason
 *      rather than on raw status codes.
 *   3. A caller-supplied correlation ID is forwarded as `x-correlation-id`, so
 *      an admin action can be traced from the UI through to the Soroban call
 *      the backend makes (#21).
 *
 * Usage:
 *
 * ```ts
 * import { adminApi, AdminApiError } from "@/lib/api/admin";
 *
 * try {
 *   const { unsignedXdr } = await adminApi.contract.addMediator(token, {
 *     mediatorAddress: address,
 *   });
 *   await signAndSubmit(unsignedXdr);
 * } catch (error) {
 *   if (error instanceof AdminApiError && error.reason === "forbidden") {
 *     showBanner("This wallet is not a configured admin.");
 *   }
 * }
 * ```
 */

import { ApiError, createQueryString, request, type FetchOptions } from "./client";
import type { AdminAuditListResponse } from "./types";

export type AdminFailureReason =
  | "unauthenticated"
  | "forbidden"
  | "validation"
  | "not_found"
  | "conflict"
  | "rate_limited"
  | "server"
  | "network";

/**
 * An admin call that did not succeed, with the failure classified.
 *
 * `correlationId` is echoed by the backend on every response, so it can be
 * shown in an error toast and pasted straight into a log search.
 */
export class AdminApiError extends Error {
  readonly reason: AdminFailureReason;
  readonly status: number;
  readonly correlationId?: string;
  readonly cause?: unknown;

  constructor(
    reason: AdminFailureReason,
    message: string,
    status: number,
    options?: { correlationId?: string; cause?: unknown },
  ) {
    super(message);
    this.name = "AdminApiError";
    this.reason = reason;
    this.status = status;
    this.correlationId = options?.correlationId;
    this.cause = options?.cause;
  }
}

const REASON_BY_STATUS: Record<number, AdminFailureReason> = {
  400: "validation",
  401: "unauthenticated",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  422: "validation",
  429: "rate_limited",
};

function reasonForStatus(status: number): AdminFailureReason {
  if (status === 0) return "network";
  return REASON_BY_STATUS[status] ?? (status >= 500 ? "server" : "validation");
}

/** Pull the most useful message the backend offered, whatever shape it used. */
function messageFrom(error: ApiError): string {
  const data = error.data;
  if (data && typeof data === "object") {
    const body = data as { error?: unknown; message?: unknown };
    if (typeof body.error === "string" && body.error) return body.error;
    if (typeof body.message === "string" && body.message) return body.message;
  }
  return error.message || "Admin request failed";
}

function correlationIdFrom(error: ApiError): string | undefined {
  const data = error.data;
  if (data && typeof data === "object") {
    const body = data as { correlationId?: unknown };
    if (typeof body.correlationId === "string") return body.correlationId;
  }
  return undefined;
}

export interface AdminRequestOptions {
  /** Forwarded as `x-correlation-id` so the action is traceable end to end. */
  correlationId?: string;
  signal?: AbortSignal;
}

/**
 * Run an admin request with the token enforced and errors mapped.
 *
 * Exported so new admin endpoints can be added without duplicating the guard.
 */
export async function adminRequest<T>(
  endpoint: string,
  token: string,
  options: FetchOptions & AdminRequestOptions = {},
): Promise<T> {
  const { correlationId, signal, ...fetchOptions } = options;

  if (typeof token !== "string" || token.trim() === "") {
    throw new AdminApiError(
      "unauthenticated",
      "An admin token is required for admin API calls",
      401,
    );
  }

  const headers: Record<string, string> = {
    ...(fetchOptions.headers as Record<string, string> | undefined),
  };
  if (correlationId) {
    headers["x-correlation-id"] = correlationId;
  }

  try {
    return await request<T>(endpoint, {
      ...fetchOptions,
      ...(signal ? { signal } : {}),
      headers,
      token,
    });
  } catch (error) {
    if (error instanceof ApiError) {
      throw new AdminApiError(
        reasonForStatus(error.status),
        messageFrom(error),
        error.status,
        { correlationId: correlationIdFrom(error) ?? correlationId, cause: error },
      );
    }
    throw new AdminApiError(
      "network",
      error instanceof Error ? error.message : "Unknown error",
      0,
      { correlationId, cause: error },
    );
  }
}

export interface UnsignedTxResponse {
  unsignedXdr: string;
}

export interface AdminFeatureFlag {
  enabled: boolean;
  rolloutPercentage?: number;
}

export interface AdminFeatureListResponse {
  flags: AdminFeatureFlag[];
}

export interface AdminBatchStatusUpdate {
  tradeId: string;
  status: string;
}

export interface AdminBatchStatusResponse {
  succeeded: string[];
  failed: { tradeId: string; reason: string }[];
}

export interface AdminBatchComplianceFlagResponse {
  flagged: string[];
  failed: { tradeId: string; reason: string }[];
}

export interface AdminBatchCloseExpiredResponse {
  closed: string[];
  failed: { tradeId: string; reason: string }[];
}

/** Minimal trade shape needed to serialize a CSV export client-side. */
export interface AdminTradeExportRow {
  id: string;
  status?: string;
  amount?: string | number;
  buyerAddress?: string;
  sellerAddress?: string;
  createdAt?: string;
  [key: string]: unknown;
}

const CSV_COLUMNS = [
  "id",
  "status",
  "amount",
  "buyerAddress",
  "sellerAddress",
  "createdAt",
] as const;

function escapeCsvValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  const raw = typeof value === "string" ? value : String(value);
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

/**
 * Serialize selected trades to CSV entirely on the client.
 *
 * Kept here (rather than in the screen) so the column set and escaping rules
 * stay consistent wherever an admin export is offered.
 */
export function serializeTradesCsv(rows: AdminTradeExportRow[]): string {
  const header = CSV_COLUMNS.join(",");
  const lines = rows.map((row) =>
    CSV_COLUMNS.map((column) => escapeCsvValue(row[column])).join(","),
  );
  return [header, ...lines].join("\r\n");
}

export interface AdminAuthClaims {
  walletAddress: string;
  tokenId: string;
  issuedAt: string | null;
  expiresAt: string | null;
  issuer: string | null;
  audience: string | null;
}

export interface AdminFlaggedTrade {
  id: string;
  tradeId?: string;
  amount?: string | number;
  status?: string;
  complianceStatus?: string;
  flaggedAt?: string;
  createdAt?: string;
  [key: string]: unknown;
}

export interface AdminFlaggedTradesResponse {
  trades: AdminFlaggedTrade[];
  total?: number;
  page?: number;
  limit?: number;
}

export interface AdminComplianceDecisionResponse {
  tradeId?: string;
  id?: string;
  status?: string;
  complianceStatus?: string;
  reason?: string;
  [key: string]: unknown;
}

export interface AdminEventStreamEvent {
  type: string;
  tradeId?: string;
  actor?: string;
  timestamp?: string;
  data?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface AdminEventStreamHandlers {
  onEvent: (event: AdminEventStreamEvent) => void;
  onError?: (error: AdminApiError) => void;
  onOpen?: () => void;
  onClose?: () => void;
}

export interface AdminEventStreamHandle {
  close: () => void;
}

/**
 * Open an SSE subscription to the admin event stream.
 *
 * Uses `fetch` rather than `EventSource` so the admin token can be sent as a
 * bearer header (EventSource cannot set custom headers). The stream is parsed
 * incrementally and each `data:` payload is delivered to `onEvent`.
 */
export function openAdminEventStream(
  token: string,
  handlers: AdminEventStreamHandlers,
  options?: AdminRequestOptions,
): AdminEventStreamHandle {
  if (typeof token !== "string" || token.trim() === "") {
    throw new AdminApiError(
      "unauthenticated",
      "An admin token is required for admin API calls",
      401,
    );
  }

  const controller = new AbortController();
  const externalSignal = options?.signal;
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener("abort", () => controller.abort(), { once: true });
  }

  const headers: Record<string, string> = {
    Accept: "text/event-stream",
    Authorization: `Bearer ${token}`,
  };
  if (options?.correlationId) {
    headers["x-correlation-id"] = options.correlationId;
  }

  const baseUrl =
    typeof process !== "undefined" && process.env?.NEXT_PUBLIC_API_URL
      ? process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, "")
      : "";

  const run = async () => {
    try {
      const response = await fetch(`${baseUrl}/admin/events/stream`, {
        method: "GET",
        headers,
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new AdminApiError(
          reasonForStatus(response.status),
          `Event stream failed with status ${response.status}`,
          response.status,
        );
      }

      handlers.onOpen?.();

      const reader = response.body?.getReader();
      if (!reader) {
        throw new AdminApiError("network", "Event stream has no readable body", 0);
      }

      const decoder = new TextDecoder();
      let buffer = "";

      // eslint-disable-next-line no-constant-condition
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let separatorIndex = buffer.indexOf("\n\n");
        while (separatorIndex !== -1) {
          const rawEvent = buffer.slice(0, separatorIndex);
          buffer = buffer.slice(separatorIndex + 2);
          separatorIndex = buffer.indexOf("\n\n");

          const dataLines = rawEvent
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trimStart());

          if (dataLines.length === 0) continue;
          const payload = dataLines.join("\n");
          if (!payload || payload === "[DONE]") continue;

          try {
            const parsed = JSON.parse(payload) as AdminEventStreamEvent;
            handlers.onEvent(parsed);
          } catch {
            handlers.onEvent({ type: "message", data: { raw: payload } });
          }
        }
      }

      handlers.onClose?.();
    } catch (error) {
      if (controller.signal.aborted) {
        handlers.onClose?.();
        return;
      }
      if (error instanceof AdminApiError) {
        handlers.onError?.(error);
      } else {
        handlers.onError?.(
          new AdminApiError(
            "network",
            error instanceof Error ? error.message : "Event stream error",
            0,
            { correlationId: options?.correlationId, cause: error },
          ),
        );
      }
    }
  };

  void run();

  return {
    close: () => controller.abort(),
  };
}

export interface AdminContractParams {
  feeBps: number;
  maxTradeAmount: string;
  mediatorTimeout: string;
}

export interface AdminContractParamChange {
  actor: string;
  timestamp: string;
  parameter: string;
  oldValue: string;
  newValue: string;
}

export interface AdminContractChangeHistoryResponse {
  entries: AdminContractParamChange[];
}

export const adminApi = {
  /** Soroban-backed contract maintenance. Each call returns an unsigned XDR. */
  contract: {
    addMediator: (
      token: string,
      body: { mediatorAddress: string },
      options?: AdminRequestOptions,
    ) =>
      adminRequest<UnsignedTxResponse>("/admin/contract/mediators", token, {
        ...options,
        method: "POST",
        body: JSON.stringify(body),
      }),

    removeMediator: (token: string, mediatorAddress: string, options?: AdminRequestOptions) =>
      adminRequest<UnsignedTxResponse>(
        `/admin/contract/mediators/${encodeURIComponent(mediatorAddress)}`,
        token,
        { ...options, method: "DELETE" },
      ),

    updateFeeBps: (token: string, body: { feeBps: number }, options?: AdminRequestOptions) =>
      adminRequest<UnsignedTxResponse>("/admin/contract/fee", token, {
        ...options,
        method: "PATCH",
        body: JSON.stringify(body),
      }),

    getParams: (token: string, options?: AdminRequestOptions) =>
      adminRequest<AdminContractParams>("/admin/contract/params", token, options),

    updateMaxTradeAmount: (
      token: string,
      body: { maxTradeAmount: string },
      options?: AdminRequestOptions,
    ) =>
      adminRequest<UnsignedTxResponse>("/admin/contract/max-trade-amount", token, {
        ...options,
        method: "PATCH",
        body: JSON.stringify(body),
      }),

    updateMediatorTimeout: (
      token: string,
      body: { mediatorTimeout: string },
      options?: AdminRequestOptions,
    ) =>
      adminRequest<UnsignedTxResponse>("/admin/contract/mediator-timeout", token, {
        ...options,
        method: "PATCH",
        body: JSON.stringify(body),
      }),

    changeHistory: (token: string, options?: AdminRequestOptions) =>
      adminRequest<AdminContractChangeHistoryResponse>(
        "/admin/contract/params/history",
        token,
        options,
      ),
  },

  trades: {
    batchStatus: (
      token: string,
      body: { updates: AdminBatchStatusUpdate[] },
      options?: AdminRequestOptions,
    ) =>
      adminRequest<AdminBatchStatusResponse>("/admin/trades/batch/status", token, {
        ...options,
        method: "POST",
        body: JSON.stringify(body),
      }),

    /** Flag many trades for compliance review in a single request. */
    batchFlagCompliance: (
      token: string,
      body: { tradeIds: string[]; reason?: string },
      options?: AdminRequestOptions,
    ) =>
      adminRequest<AdminBatchComplianceFlagResponse>(
        "/admin/trades/batch/compliance-flag",
        token,
        { ...options, method: "POST", body: JSON.stringify(body) },
      ),

    /** Close many expired trades in a single request. */
    batchCloseExpired: (
      token: string,
      body: { tradeIds: string[] },
      options?: AdminRequestOptions,
    ) =>
      adminRequest<AdminBatchCloseExpiredResponse>(
        "/admin/trades/batch/close-expired",
        token,
        { ...options, method: "POST", body: JSON.stringify(body) },
      ),

    /**
     * Export the given trades as CSV. Serialization happens client-side so the
     * export works for any selection the table currently holds.
     */
    exportCsv: (rows: AdminTradeExportRow[]): string => serializeTradesCsv(rows),

    flagged: (
      token: string,
      params?: { page?: number; limit?: number },
      options?: AdminRequestOptions,
    ) =>
      adminRequest<AdminFlaggedTradesResponse>(
        `/admin/trades/flagged${createQueryString({ page: params?.page, limit: params?.limit })}`,
        token,
        options,
      ),

    approveCompliance: (
      token: string,
      tradeId: string,
      body: { reason?: string } = {},
      options?: AdminRequestOptions,
    ) =>
      adminRequest<AdminComplianceDecisionResponse>(
        `/admin/trades/${encodeURIComponent(tradeId)}/compliance/approve`,
        token,
        { ...options, method: "POST", body: JSON.stringify(body) },
      ),

    rejectCompliance: (
      token: string,
      tradeId: string,
      body: { reason: string },
      options?: AdminRequestOptions,
    ) =>
      adminRequest<AdminComplianceDecisionResponse>(
        `/admin/trades/${encodeURIComponent(tradeId)}/compliance/reject`,
        token,
        { ...options, method: "POST", body: JSON.stringify(body) },
      ),
  },

  events: {
    stream: openAdminEventStream,
  },

  features: {
    list: (token: string, options?: AdminRequestOptions) =>
      adminRequest<AdminFeatureListResponse>("/admin/features", token, options),

    update: (
      token: string,
      name: string,
      body: { enabled: boolean; rolloutPercentage?: number },
      options?: AdminRequestOptions,
    ) =>
      adminRequest<{ name: string; flag: AdminFeatureFlag }>(
        `/admin/features/${encodeURIComponent(name)}`,
        token,
        { ...options, method: "PATCH", body: JSON.stringify(body) },
      ),
  },

  audit: {
    list: (
      token: string,
      params?: { page?: number; limit?: number },
      options?: AdminRequestOptions,
    ) =>
      adminRequest<AdminAuditListResponse>(
        `/admin/audit${createQueryString({ page: params?.page, limit: params?.limit })}`,
        token,
        options,
      ),
  },

  auth: {
    claims: (token: string, options?: AdminRequestOptions) =>
      adminRequest<AdminAuthClaims>("/api/admin/auth/claims", token, options),
  },
};
