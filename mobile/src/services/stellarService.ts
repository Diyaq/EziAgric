import {
  Contract,
  SorobanRpc,
  TransactionBuilder,
  Networks,
  BASE_FEE,
  Keypair,
  Transaction,
  xdr,
  Address,
  nativeToScVal,
  scValToNative,
} from '@stellar/stellar-sdk';

export type RetryState = {
  attempt: number;
  maxAttempts: number;
  delayMs: number;
  error: unknown;
};

export type OnRetryCallback = (state: RetryState) => void;

export interface StellarServiceConfig {
  rpcUrl: string;
  networkPassphrase?: string;
  /** Maximum number of attempts (including the first). Defaults to 3. */
  maxAttempts?: number;
  /** Backoff delays in milliseconds for each retry. Defaults to [2000, 4000, 8000]. */
  retryDelaysMs?: number[];
  /** Optional callback invoked before each automatic retry so the UI can show a "Retrying..." indicator. */
  onRetry?: OnRetryCallback;
}

export class StellarServiceError extends Error {
  readonly code?: string | number;
  readonly transient: boolean;
  readonly cause?: unknown;

  constructor(message: string, options: { code?: string | number; transient: boolean; cause?: unknown }) {
    super(message);
    this.name = 'StellarServiceError';
    this.code = options.code;
    this.transient = options.transient;
    this.cause = options.cause;
  }
}

const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAYS_MS = [2000, 4000, 8000];

const TRANSIENT_HTTP_STATUSES = new Set([429, 503]);

const TRANSIENT_ERROR_CODES = new Set([
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'NETWORK_TIMEOUT',
  'TIMEOUT',
  'RATE_LIMITED',
  'TOO_MANY_REQUESTS',
  'SERVICE_UNAVAILABLE',
  'tx_timeout',
  'tx_too_late',
]);

const TRANSIENT_MESSAGE_PATTERNS = [
  /timeout/i,
  /timed out/i,
  /network error/i,
  /network request failed/i,
  /rate limit/i,
  /too many requests/i,
  /service unavailable/i,
  /temporarily unavailable/i,
  /econnreset/i,
  /socket hang up/i,
  /429/,
  /503/,
];

const USER_ERROR_CODES = new Set([
  'INSUFFICIENT_BALANCE',
  'insufficient_balance',
  'op_underfunded',
  'op_low_reserve',
  'op_bad_auth',
  'op_no_source_account',
  'op_not_supported',
  'op_src_no_trust',
  'op_no_destination',
  'op_malformed',
  'INVALID_PARAMS',
  'INVALID_ARGUMENT',
  'BAD_REQUEST',
]);

const USER_ERROR_MESSAGE_PATTERNS = [
  /insufficient balance/i,
  /insufficient funds/i,
  /underfunded/i,
  /invalid param/i,
  /invalid argument/i,
  /bad request/i,
  /malformed/i,
  /unauthorized/i,
  /bad auth/i,
];

function extractStatusCode(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const e = error as Record<string, unknown>;
  const candidates = [e.status, e.statusCode, (e.response as Record<string, unknown> | undefined)?.status];
  for (const c of candidates) {
    if (typeof c === 'number' && Number.isFinite(c)) return c;
  }
  return undefined;
}

function extractErrorCode(error: unknown): string | number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const e = error as Record<string, unknown>;
  const candidates = [e.code, e.errorCode, (e.response as Record<string, unknown> | undefined)?.code];
  for (const c of candidates) {
    if (typeof c === 'string' || typeof c === 'number') return c;
  }
  return undefined;
}

function extractMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    const e = error as Record<string, unknown>;
    if (typeof e.message === 'string') return e.message;
    if (typeof e.error === 'string') return e.error;
  }
  return '';
}

/**
 * Classifies an error as transient (retryable) or a user error (non-retryable).
 */
export function isTransientError(error: unknown): boolean {
  if (error instanceof StellarServiceError) {
    return error.transient;
  }

  const status = extractStatusCode(error);
  if (status !== undefined) {
    if (TRANSIENT_HTTP_STATUSES.has(status)) return true;
    // Other 4xx responses are client/user errors and should not be retried.
    if (status >= 400 && status < 500) return false;
  }

  const code = extractErrorCode(error);
  if (code !== undefined) {
    const codeStr = String(code);
    if (USER_ERROR_CODES.has(codeStr)) return false;
    if (TRANSIENT_ERROR_CODES.has(codeStr)) return true;
  }

  const message = extractMessage(error);
  if (message) {
    for (const pattern of USER_ERROR_MESSAGE_PATTERNS) {
      if (pattern.test(message)) return false;
    }
    for (const pattern of TRANSIENT_MESSAGE_PATTERNS) {
      if (pattern.test(message)) return true;
    }
  }

  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wraps an async operation with exponential-backoff retry for transient errors.
 * User errors are propagated immediately without retry.
 */
export async function withRetry<T>(
  operation: () => Promise<T>,
  options: {
    maxAttempts?: number;
    retryDelaysMs?: number[];
    onRetry?: OnRetryCallback;
  } = {},
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;

      const isLastAttempt = attempt >= maxAttempts;
      if (!isTransientError(error) || isLastAttempt) {
        throw error;
      }

      const delayMs = retryDelaysMs[Math.min(attempt - 1, retryDelaysMs.length - 1)] ?? 2000;

      if (options.onRetry) {
        try {
          options.onRetry({ attempt, maxAttempts, delayMs, error });
        } catch {
          // Never let a UI callback break retry logic.
        }
      }

      await sleep(delayMs);
    }
  }

  throw lastError;
}

export interface ContractCallParams {
  contractId: string;
  method: string;
  args?: xdr.ScVal[];
  sourceAccount: string;
  signer: Keypair;
  /** Optional fee override in stroops. */
  fee?: string;
  /** Optional timeout in seconds for the transaction. Defaults to 30. */
  timeoutSeconds?: number;
}

export class StellarService {
  private readonly server: SorobanRpc.Server;
  private readonly networkPassphrase: string;
  private readonly maxAttempts: number;
  private readonly retryDelaysMs: number[];
  private onRetry?: OnRetryCallback;

  constructor(config: StellarServiceConfig) {
    this.server = new SorobanRpc.Server(config.rpcUrl, { allowHttp: config.rpcUrl.startsWith('http://') });
    this.networkPassphrase = config.networkPassphrase ?? Networks.TESTNET;
    this.maxAttempts = config.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    this.retryDelaysMs = config.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    this.onRetry = config.onRetry;
  }

  /** Register or replace the retry-state callback used by the UI. */
  setOnRetry(callback: OnRetryCallback | undefined): void {
    this.onRetry = callback;
  }

  /**
   * Invokes a Soroban contract method with automatic retry on transient failures.
   */
  async callContract(params: ContractCallParams): Promise<unknown> {
    const { contractId, method, args = [], sourceAccount, signer, fee, timeoutSeconds = 30 } = params;

    return withRetry(
      async () => {
        const contract = new Contract(contractId);
        const account = await this.server.getAccount(sourceAccount);

        const tx = new TransactionBuilder(account, {
          fee: fee ?? BASE_FEE,
          networkPassphrase: this.networkPassphrase,
        })
          .addOperation(contract.call(method, ...args))
          .setTimeout(timeoutSeconds)
          .build();

        const prepared = await this.server.prepareTransaction(tx);
        prepared.sign(signer);

        const sendResponse = await this.server.sendTransaction(prepared);

        if (sendResponse.status === 'ERROR') {
          const errorResult = sendResponse.errorResult;
          const code = errorResult ? errorResult.result().switch().name : 'tx_failed';
          throw new StellarServiceError(`Contract call failed: ${code}`, {
            code,
            transient: isTransientError({ code }),
            cause: sendResponse,
          });
        }

        const result = await this.pollTransaction(sendResponse.hash);
        return result;
      },
      {
        maxAttempts: this.maxAttempts,
        retryDelaysMs: this.retryDelaysMs,
        onRetry: this.onRetry,
      },
    );
  }

  private async pollTransaction(hash: string, attempts = 10, intervalMs = 1000): Promise<unknown> {
    for (let i = 0; i < attempts; i++) {
      const response = await this.server.getTransaction(hash);

      if (response.status === SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
        if (response.returnValue) {
          return scValToNative(response.returnValue);
        }
        return null;
      }

      if (response.status === SorobanRpc.Api.GetTransactionStatus.FAILED) {
        throw new StellarServiceError('Transaction failed on network', {
          code: 'tx_failed',
          transient: false,
          cause: response,
        });
      }

      await sleep(intervalMs);
    }

    throw new StellarServiceError('Transaction confirmation timed out', {
      code: 'tx_timeout',
      transient: true,
    });
  }
}

export { Address, nativeToScVal, scValToNative, Transaction, Keypair };