import { Trade } from "@prisma/client";
import * as StellarSdk from "@stellar/stellar-sdk";
import { env } from "../config/env";
import { withRpcMetrics } from "../lib/metrics";
import { retryAsync } from "../lib/retry";
import { parseDecimalToStroops } from "../lib/money";
import { TraceContext } from "../middleware/correlationId.middleware";
import { appLogger } from "../middleware/logger";
import { shareToBps, type SellerShareInput } from "../schemas/domain/trade";

const DEFAULT_RPC_URL = "https://soroban-testnet.stellar.org";
const DEFAULT_TIMEOUT_SECONDS = 300;

type RpcServerFactory = (rpcUrl: string) => StellarSdk.rpc.Server;

let serverFactory: RpcServerFactory = (rpcUrl: string) =>
  new StellarSdk.rpc.Server(rpcUrl, { allowHttp: true });

export interface BuildCreateTradeTxInput {
  buyerAddress: string;
  sellerAddress: string;
  /** When set, the proceeds are split and `sellerAddress` is the first seller. */
  sellers?: SellerShareInput[];
  amountUsdc: string;
  buyerLossBps: number;
  sellerLossBps: number;
}


export interface BuildCreateTradeTxResult {
  tradeId: string;
  unsignedXdr: string;
}

export interface BuildDepositTxResult {
  unsignedXdr: string;
}
/** Vitest-only hook to avoid live Soroban RPC in unit tests. */
export function __setRpcServerFactoryForTests(factory: RpcServerFactory): void {
  serverFactory = factory;
}

export function __resetRpcServerFactoryForTests(): void {
  serverFactory = (rpcUrl: string) =>
    new StellarSdk.rpc.Server(rpcUrl, { allowHttp: true });
}

/** Encode a Soroban struct: a map with symbol keys in alphabetical order. */
function toScStruct(fields: Record<string, StellarSdk.xdr.ScVal>): StellarSdk.xdr.ScVal {
  return StellarSdk.xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map(
        (key) =>
          new StellarSdk.xdr.ScMapEntry({
            key: StellarSdk.xdr.ScVal.scvSymbol(key),
            val: fields[key],
          }),
      ),
  );
}

function getRpcUrl(): string {
  return env.STELLAR_RPC_URL || DEFAULT_RPC_URL;
}

function resolveNetworkPassphrase(
  configuredPassphrase?: string,
  configuredNetwork?: string,
): string {
  if (configuredPassphrase) {
    return configuredPassphrase;
  }

  switch (configuredNetwork?.toUpperCase()) {
    case "PUBLIC":
    case "MAINNET":
      return StellarSdk.Networks.PUBLIC;
    case "FUTURENET":
      return StellarSdk.Networks.FUTURENET;
    default:
      return StellarSdk.Networks.TESTNET;
  }
}

function getNetworkPassphrase(): string {
  return resolveNetworkPassphrase(
    process.env.STELLAR_NETWORK_PASSPHRASE ?? env.STELLAR_NETWORK_PASSPHRASE,
    process.env.STELLAR_NETWORK ?? env.STELLAR_NETWORK,
  );
}

function getRpcServer(rpcUrl: string): StellarSdk.rpc.Server {
  return serverFactory(rpcUrl);
}

async function getRpcAccount(
  server: StellarSdk.rpc.Server,
  accountId: string,
): Promise<StellarSdk.Account> {
  return withRpcMetrics("getAccount", () =>
    retryAsync(() => server.getAccount(accountId)),
  );
}

async function prepareRpcTransaction(
  server: StellarSdk.rpc.Server,
  transaction: StellarSdk.Transaction,
): Promise<StellarSdk.Transaction> {
  return withRpcMetrics("prepareTransaction", () =>
    retryAsync(() => server.prepareTransaction(transaction)),
  );
}

async function simulateRpcTransaction(
  server: StellarSdk.rpc.Server,
  transaction: StellarSdk.Transaction,
): Promise<StellarSdk.rpc.Api.SimulateTransactionResponse> {
  return withRpcMetrics("simulateTransaction", () =>
    retryAsync(() => server.simulateTransaction(transaction)),
  );
}

function getEscrowContractId(): string {
  return env.AMANA_ESCROW_CONTRACT_ID;
}

/**
 * Builds an unsigned Soroban transaction XDR (base64) for `confirm_delivery(trade_id)`.
 * Caller should sign and submit via a wallet / RPC.
 */
export async function buildConfirmDeliveryTx(
  trade: Pick<Trade, "tradeId" | "status">,
  sourceAccountId: string,
): Promise<string> {
  if (trade.status !== "FUNDED") {
    throw new Error(
      `Trade must be FUNDED before confirm_delivery (current: ${trade.status})`,
    );
  }

  const server = getRpcServer(getRpcUrl());
  const account = await getRpcAccount(server, sourceAccountId);
  const contract = new StellarSdk.Contract(getEscrowContractId());
  const transaction = new StellarSdk.TransactionBuilder(account, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: getNetworkPassphrase(),
  })
    .addOperation(
      contract.call(
        "confirm_delivery",
        StellarSdk.xdr.ScVal.scvU64(
          StellarSdk.xdr.Uint64.fromString(trade.tradeId),
        ),
      ),
    )
    .setTimeout(30)
    .build();

  const prepared = await prepareRpcTransaction(server, transaction);
  return prepared.toXDR();
}

/**
 * Builds an unsigned Soroban transaction XDR (base64) for `release_funds(trade_id)`.
 */
export async function buildReleaseFundsTx(
  trade: Pick<Trade, "tradeId" | "status">,
  sourceAccountId: string,
): Promise<string> {
  if (trade.status !== "DELIVERED") {
    throw new Error(
      `Trade must be DELIVERED before release_funds (current: ${trade.status})`,
    );
  }

  const server = getRpcServer(getRpcUrl());
  const account = await getRpcAccount(server, sourceAccountId);
  const contract = new StellarSdk.Contract(getEscrowContractId());
  const transaction = new StellarSdk.TransactionBuilder(account, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: getNetworkPassphrase(),
  })
    .addOperation(
      contract.call(
        "release_funds",
        StellarSdk.xdr.ScVal.scvU64(
          StellarSdk.xdr.Uint64.fromString(trade.tradeId),
        ),
        StellarSdk.Address.fromString(sourceAccountId).toScVal(),
      ),
    )
    .setTimeout(30)
    .build();

  const prepared = await prepareRpcTransaction(server, transaction);
  return prepared.toXDR();
}

/**
 * Builds an unsigned Soroban transaction XDR (base64) for `initiate_dispute(trade_id, initiator, reason_hash)`.
 */
export async function buildInitiateDisputeTx(
  trade: { tradeId: string },
  initiatorAddress: string,
  reasonHash: string,
): Promise<string> {
  const server = getRpcServer(getRpcUrl());
  const account = await getRpcAccount(server, initiatorAddress);
  const contract = new StellarSdk.Contract(getEscrowContractId());
  const transaction = new StellarSdk.TransactionBuilder(account, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: getNetworkPassphrase(),
  })
    .addOperation(
      contract.call(
        "initiate_dispute",
        StellarSdk.nativeToScVal(BigInt(trade.tradeId), { type: "u64" }),
        StellarSdk.Address.fromString(initiatorAddress).toScVal(),
        StellarSdk.nativeToScVal(reasonHash, { type: "string" }),
      ),
    )
    .setTimeout(30)
    .build();

  const prepared = await prepareRpcTransaction(server, transaction);
  return prepared.toXDR();
}

export class ContractService {
  private readonly rpcServer: StellarSdk.rpc.Server;
  private readonly contractId: string;
  private readonly tokenContractId: string;
  private readonly networkPassphrase: string;

  constructor(
    rpcUrl: string = getRpcUrl(),
    contractId: string = getEscrowContractId(),
    tokenContractId: string = env.USDC_CONTRACT_ID,
    networkPassphrase: string = getNetworkPassphrase(),
  ) {
    this.rpcServer = getRpcServer(rpcUrl);
    this.contractId = contractId;
    this.tokenContractId = tokenContractId;
    this.networkPassphrase = networkPassphrase;
  }

  public async buildCreateTradeTx(
    input: BuildCreateTradeTxInput,
  ): Promise<BuildCreateTradeTxResult> {
    if (!this.contractId) {
      throw new Error("CONTRACT_ID is not configured");
    }

    const account = await getRpcAccount(this.rpcServer, input.buyerAddress);
    const contract = new StellarSdk.Contract(this.contractId);
    // Single conversion point for money — see src/lib/money.ts. The private
    // helper this replaces silently truncated anything past 7 decimals and
    // never range-checked i128.
    const amount = parseDecimalToStroops(input.amountUsdc);

    const transaction = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        input.sellers
          ? contract.call(
              "create_multi_seller_trade",
              StellarSdk.Address.fromString(input.buyerAddress).toScVal(),
              StellarSdk.xdr.ScVal.scvVec(
                input.sellers.map((seller) =>
                  toScStruct({
                    seller: StellarSdk.Address.fromString(seller.address).toScVal(),
                    share_bps: StellarSdk.nativeToScVal(shareToBps(seller.sharePercent), {
                      type: "u32",
                    }),
                  }),
                ),
              ),
              StellarSdk.nativeToScVal(amount, { type: "i128" }),
              // `LossRatio` holds whole percentages, not basis points.
              toScStruct({
                buyer_pct: StellarSdk.nativeToScVal(input.buyerLossBps / 100, { type: "u32" }),
                seller_pct: StellarSdk.nativeToScVal(input.sellerLossBps / 100, { type: "u32" }),
              }),
              // `expires_at: None`
              StellarSdk.xdr.ScVal.scvVoid(),
            )
          : contract.call(
              "create_trade",
              StellarSdk.Address.fromString(input.buyerAddress).toScVal(),
              StellarSdk.Address.fromString(input.sellerAddress).toScVal(),
              StellarSdk.nativeToScVal(amount, { type: "i128" }),
              StellarSdk.nativeToScVal(input.buyerLossBps, { type: "u32" }),
              StellarSdk.nativeToScVal(input.sellerLossBps, { type: "u32" }),
            ),
      )
      .setTimeout(DEFAULT_TIMEOUT_SECONDS)
      .build();

    const simulation = await simulateRpcTransaction(this.rpcServer, transaction);
    const tradeId = this.extractTradeId(simulation);
    const preparedTransaction =
      await prepareRpcTransaction(this.rpcServer, transaction);

    return {
      tradeId,
      unsignedXdr: preparedTransaction.toXDR(),
    };
  }

  public async buildDepositTx(
    trade: Pick<Trade, "tradeId" | "buyerAddress" | "amountUsdc">,
  ): Promise<BuildDepositTxResult> {
    if (!this.contractId) {
      throw new Error("CONTRACT_ID is not configured");
    }

    if (!this.tokenContractId) {
      throw new Error("TOKEN_CONTRACT_ID is not configured");
    }

    const account = await getRpcAccount(this.rpcServer, trade.buyerAddress);
    const contract = new StellarSdk.Contract(this.contractId);

    // The current escrow contract pulls the buyer's token during `deposit()`,
    // so the prepared Soroban transaction is a single deposit invocation.
    const transaction = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        contract.call(
          "deposit",
          StellarSdk.nativeToScVal(BigInt(trade.tradeId), { type: "u64" }),
        ),
      )
      .setTimeout(DEFAULT_TIMEOUT_SECONDS)
      .build();

    const preparedTransaction =
      await prepareRpcTransaction(this.rpcServer, transaction);

    return {
      unsignedXdr: preparedTransaction.toXDR(),
    };
  }
  /**
   * Builds an unsigned Soroban XDR for `submit_manifest(trade_id, driver_name_hash, driver_id_hash)`.
   * Hashes are hex strings (SHA-256) of the sensitive fields.
   */
  public async buildSubmitManifestTx(input: {
    tradeId: string;
    sellerAddress: string;
    driverNameHash: string;
    driverIdHash: string;
  }): Promise<{ unsignedXdr: string }> {
    if (!this.contractId) throw new Error("CONTRACT_ID is not configured");

    const account = await getRpcAccount(this.rpcServer, input.sellerAddress);
    const contract = new StellarSdk.Contract(this.contractId);

    const transaction = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        contract.call(
          "submit_manifest",
          StellarSdk.nativeToScVal(BigInt(input.tradeId), { type: "u64" }),
          StellarSdk.nativeToScVal(input.driverNameHash, { type: "string" }),
          StellarSdk.nativeToScVal(input.driverIdHash, { type: "string" }),
        ),
      )
      .setTimeout(DEFAULT_TIMEOUT_SECONDS)
      .build();

    const prepared = await prepareRpcTransaction(this.rpcServer, transaction);
    return { unsignedXdr: prepared.toXDR() };
  }

  /**
   * Builds an unsigned Soroban XDR for a manifest declaration pinned to IPFS.
   */
  public async buildSubmitTradeManifestTx(input: {
    tradeId: string;
    sellerAddress: string;
    ipfsHash: string;
  }): Promise<{ unsignedXdr: string }> {
    if (!this.contractId) throw new Error("CONTRACT_ID is not configured");

    const account = await getRpcAccount(this.rpcServer, input.sellerAddress);
    const contract = new StellarSdk.Contract(this.contractId);

    const transaction = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        contract.call(
          "submit_trade_manifest",
          StellarSdk.nativeToScVal(BigInt(input.tradeId), { type: "u64" }),
          StellarSdk.Address.fromString(input.sellerAddress).toScVal(),
          StellarSdk.nativeToScVal(input.ipfsHash, { type: "string" }),
        ),
      )
      .setTimeout(DEFAULT_TIMEOUT_SECONDS)
      .build();

    const prepared = await prepareRpcTransaction(this.rpcServer, transaction);
    return { unsignedXdr: prepared.toXDR() };
  }

  /**
   * Builds an unsigned Soroban XDR for a single scheduled partial release.
   */
  public async buildReleaseMilestoneTx(input: {
    tradeId: string;
    sourceAddress: string;
    milestoneIndex: number;
  }): Promise<{ unsignedXdr: string }> {
    if (!this.contractId) throw new Error("CONTRACT_ID is not configured");

    const account = await getRpcAccount(this.rpcServer, input.sourceAddress);
    const contract = new StellarSdk.Contract(this.contractId);

    const transaction = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        contract.call(
          "release_milestone",
          StellarSdk.nativeToScVal(BigInt(input.tradeId), { type: "u64" }),
          StellarSdk.nativeToScVal(input.milestoneIndex, { type: "u32" }),
          StellarSdk.Address.fromString(input.sourceAddress).toScVal(),
        ),
      )
      .setTimeout(DEFAULT_TIMEOUT_SECONDS)
      .build();

    const prepared = await prepareRpcTransaction(this.rpcServer, transaction);
    return { unsignedXdr: prepared.toXDR() };
  }

  /**
   * Builds an unsigned Soroban XDR for `initiate_dispute(trade_id, initiator, reason_hash)`.
   */
  public async buildInitiateDisputeTx(input: {
    tradeId: string;
    initiatorAddress: string;
    reasonHash: string;
  }): Promise<{ unsignedXdr: string }> {
    if (!this.contractId) throw new Error("CONTRACT_ID is not configured");

    const account = await getRpcAccount(this.rpcServer, input.initiatorAddress);
    const contract = new StellarSdk.Contract(this.contractId);

    const transaction = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        contract.call(
          "initiate_dispute",
          StellarSdk.nativeToScVal(BigInt(input.tradeId), { type: "u64" }),
          StellarSdk.Address.fromString(input.initiatorAddress).toScVal(),
          StellarSdk.nativeToScVal(input.reasonHash, { type: "string" }),
        ),
      )
      .setTimeout(DEFAULT_TIMEOUT_SECONDS)
      .build();

    const prepared = await prepareRpcTransaction(this.rpcServer, transaction);
    return { unsignedXdr: prepared.toXDR() };
  }

  /**
   * Builds an unsigned Soroban XDR for
   * `submit_evidence(trade_id, caller, cid, content_hash, description_hash)`.
   * `contentHash` is the SHA-256 hex digest of the pinned file.
   */
  public async buildSubmitEvidenceTx(input: {
    tradeId: string;
    callerAddress: string;
    cid: string;
    contentHash: string;
    descriptionHash?: string;
  }): Promise<{ unsignedXdr: string }> {
    if (!this.contractId) throw new Error("CONTRACT_ID is not configured");

    const account = await getRpcAccount(this.rpcServer, input.callerAddress);
    const contract = new StellarSdk.Contract(this.contractId);

    const transaction = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        contract.call(
          "submit_evidence",
          StellarSdk.nativeToScVal(BigInt(input.tradeId), { type: "u64" }),
          StellarSdk.Address.fromString(input.callerAddress).toScVal(),
          StellarSdk.nativeToScVal(input.cid, { type: "string" }),
          StellarSdk.xdr.ScVal.scvBytes(Buffer.from(input.contentHash, "hex")),
          StellarSdk.nativeToScVal(input.descriptionHash ?? "", { type: "string" }),
        ),
      )
      .setTimeout(DEFAULT_TIMEOUT_SECONDS)
      .build();

    const prepared = await prepareRpcTransaction(this.rpcServer, transaction);
    return { unsignedXdr: prepared.toXDR() };
  }

  /**
   * Builds, signs and submits a Soroban transaction invoking `expire_trade(trade_id)`.
   * Used by the trade expiry background job to release funds for trades past
   * their evidence deadline. Throws on any failure so callers can log per-trade errors.
   */
  public async expireTrade(input: {
    tradeId: string;
    sourceAddress: string;
  }): Promise<StellarSdk.rpc.Api.SendTransactionResponse> {
    if (!this.contractId) throw new Error("CONTRACT_ID is not configured");

    const account = await getRpcAccount(this.rpcServer, input.sourceAddress);
    const contract = new StellarSdk.Contract(this.contractId);

    const transaction = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        contract.call(
          "expire_trade",
          StellarSdk.nativeToScVal(BigInt(input.tradeId), { type: "u64" }),
        ),
      )
      .setTimeout(DEFAULT_TIMEOUT_SECONDS)
      .build();

    const simulation = await simulateRpcTransaction(this.rpcServer, transaction);
    if ("error" in simulation && typeof simulation.error === "string") {
      throw new Error(
        `Failed to simulate expire_trade transaction: ${simulation.error}`,
      );
    }

    const prepared = await prepareRpcTransaction(this.rpcServer, transaction);
    prepared.sign(StellarSdk.Keypair.fromSecret(input.sourceAddress));

    const sendResult = await withRpcMetrics("sendTransaction", () =>
      retryAsync(() => this.rpcServer.sendTransaction(prepared)),
    );

    if (sendResult.status === "ERROR") {
      throw new Error(
        `Failed to submit expire_trade transaction: ${JSON.stringify(sendResult.errorResult ?? sendResult)}`,
      );
    }

    return sendResult;
  }

  /**
   * Log an admin Soroban call with its tracing IDs, so a single admin request
   * can be followed from the HTTP log line through to the contract invocation
   * it produced (#21).
   */
  private logAdminSorobanCall(
    contractFunction: string,
    trace: TraceContext | undefined,
    details: Record<string, unknown>,
  ): void {
    appLogger.info(
      {
        contractFunction,
        contractId: this.contractId,
        correlationId: trace?.correlationId,
        requestId: trace?.requestId,
        ...details,
      },
      "admin_soroban_call",
    );
  }

  /**
   * Builds an unsigned Soroban XDR for `add_mediator(mediator_address)`.
   * Admin-only contract call; `adminAddress` is the source/signing account.
   */
  public async buildAddMediatorTx(input: {
    adminAddress: string;
    mediatorAddress: string;
    trace?: TraceContext;
  }): Promise<{ unsignedXdr: string }> {
    if (!this.contractId) throw new Error("CONTRACT_ID is not configured");

    this.logAdminSorobanCall("add_mediator", input.trace, {
      adminAddress: input.adminAddress,
      mediatorAddress: input.mediatorAddress,
    });

    const account = await getRpcAccount(this.rpcServer, input.adminAddress);
    const contract = new StellarSdk.Contract(this.contractId);

    const transaction = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        contract.call(
          "add_mediator",
          StellarSdk.Address.fromString(input.mediatorAddress).toScVal(),
        ),
      )
      .setTimeout(DEFAULT_TIMEOUT_SECONDS)
      .build();

    const prepared = await prepareRpcTransaction(this.rpcServer, transaction);
    return { unsignedXdr: prepared.toXDR() };
  }

  /**
   * Builds an unsigned Soroban XDR for `remove_mediator(mediator_address)`.
   * Admin-only contract call; `adminAddress` is the source/signing account.
   */
  public async buildRemoveMediatorTx(input: {
    adminAddress: string;
    mediatorAddress: string;
    trace?: TraceContext;
  }): Promise<{ unsignedXdr: string }> {
    if (!this.contractId) throw new Error("CONTRACT_ID is not configured");

    this.logAdminSorobanCall("remove_mediator", input.trace, {
      adminAddress: input.adminAddress,
      mediatorAddress: input.mediatorAddress,
    });

    const account = await getRpcAccount(this.rpcServer, input.adminAddress);
    const contract = new StellarSdk.Contract(this.contractId);

    const transaction = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        contract.call(
          "remove_mediator",
          StellarSdk.Address.fromString(input.mediatorAddress).toScVal(),
        ),
      )
      .setTimeout(DEFAULT_TIMEOUT_SECONDS)
      .build();

    const prepared = await prepareRpcTransaction(this.rpcServer, transaction);
    return { unsignedXdr: prepared.toXDR() };
  }

  /**
   * Builds an unsigned Soroban XDR for `update_fee_bps(new_fee_bps)`.
   * Admin-only contract call; `adminAddress` is the source/signing account.
   * Contract enforces `new_fee_bps` in [MIN_FEE_BPS, MAX_FEE_BPS] on-chain.
   */
  public async buildUpdateFeeBpsTx(input: {
    adminAddress: string;
    feeBps: number;
    trace?: TraceContext;
  }): Promise<{ unsignedXdr: string }> {
    if (!this.contractId) throw new Error("CONTRACT_ID is not configured");

    this.logAdminSorobanCall("update_fee_bps", input.trace, {
      adminAddress: input.adminAddress,
      feeBps: input.feeBps,
    });

    const account = await getRpcAccount(this.rpcServer, input.adminAddress);
    const contract = new StellarSdk.Contract(this.contractId);

    const transaction = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        contract.call(
          "update_fee_bps",
          StellarSdk.nativeToScVal(input.feeBps, { type: "u32" }),
        ),
      )
      .setTimeout(DEFAULT_TIMEOUT_SECONDS)
      .build();

    const prepared = await prepareRpcTransaction(this.rpcServer, transaction);
    return { unsignedXdr: prepared.toXDR() };
  }

  private extractTradeId(
    simulation: StellarSdk.rpc.Api.SimulateTransactionResponse,
  ): string {
    if ("error" in simulation && typeof simulation.error === "string") {
      throw new Error(
        `Failed to simulate create_trade transaction: ${simulation.error}`,
      );
    }

    if (!("result" in simulation) || !simulation.result) {
      throw new Error("Trade simulation did not return a tradeId");
    }

    return String(StellarSdk.scValToNative(simulation.result.retval));
  }

  /** Static delegate so tests can mock via ContractService.buildConfirmDeliveryTx */
  static buildConfirmDeliveryTx = buildConfirmDeliveryTx;

  /** Static delegate so tests can mock via ContractService.buildReleaseFundsTx */
  static buildReleaseFundsTx = buildReleaseFundsTx;

  /** Instance delegate for tests that call via service instance */
  buildConfirmDeliveryTx = buildConfirmDeliveryTx;

  /** Instance delegate for tests that call via service instance */
  buildReleaseFundsTx = buildReleaseFundsTx;
}
