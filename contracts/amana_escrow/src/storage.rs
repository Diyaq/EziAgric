//! Storage keys and low-level storage helpers.
//!
//! Every `DataKey` variant and the `NXTTRD` symbol are part of the on-chain
//! storage layout and must stay byte-for-byte identical across upgrades.
//! Append new variants at the end only.
//!
//! # Key naming convention
//!
//! `DataKey` is a `#[contracttype]` enum, so each variant is encoded in XDR
//! keyed by its **variant name** (not by its ordinal position). Variants that
//! address per-entity data carry a tuple payload identifying the entity:
//!
//! - `Trade(u64)` — keyed by trade id.
//! - `Evidence(u64, Address)` — keyed by trade id and submitting party.
//! - `MediatorRegistry(Address)` — keyed by mediator address.
//!
//! Because variants are keyed by name, **new variants must be appended at the
//! end of the enum** and existing variants must never be renamed, reordered,
//! or have their payload types changed; doing so would break the XDR encoding
//! of live on-chain state. The `NXTTRD` symbol (`NEXT_TRADE_ID`) is likewise a
//! fixed part of the storage layout and must not be renamed.
//!
//! # Storage tiers
//!
//! - **Instance** storage holds small, contract-wide configuration and
//!   counters (`Initialized`, `Admin`, `FeeBps`, `Paused`, ...). Its TTL is
//!   extended via [`EscrowContract::bump_instance_ttl`] using
//!   [`INSTANCE_TTL_THRESHOLD`] / [`INSTANCE_TTL_EXTEND_TO`].
//! - **Persistent** storage holds per-trade and per-entity records that must
//!   survive for the lifetime of the contract (`Trade`, `TradeHistory`,
//!   `DisputeData`, ...).
//! - **Temporary** storage is not used by this contract.
//!
//! Each variant's doc comment states the tier it lives in and, where
//! applicable, the TTL policy that applies to it.

use soroban_sdk::{Address, Env, Symbol, contracttype, symbol_short};

use crate::{EscrowContract, ReleaseSequence, Trade, TradeData, TradeEvent};

/// Storage key for the monotonic next-trade-id counter (symbol `NXTTRD`).
///
/// Part of the on-chain storage layout; must never be renamed.
pub(crate) const NEXT_TRADE_ID: Symbol = symbol_short!("NXTTRD");
/// Instance-storage TTL threshold (in ledgers) below which the instance entry
/// is extended. Used by [`EscrowContract::bump_instance_ttl`].
pub(crate) const INSTANCE_TTL_THRESHOLD: u32 = 50_000;
/// Instance-storage TTL target (in ledgers) the instance entry is extended to.
/// Used by [`EscrowContract::bump_instance_ttl`].
pub(crate) const INSTANCE_TTL_EXTEND_TO: u32 = 50_000;

/// Storage keys for all contract state.
///
/// See the [module-level documentation](self) for the naming convention and
/// storage-tier rules. New variants must be appended at the end only.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DataKey {
    /// The `Trade` record for the given trade id, stored in **Persistent**
    /// storage as a versioned `TradeData` envelope.
    Trade(u64),
    /// Ordered list of TradeEvent records for a given trade, appended on each state transition.
    /// Stored in **Persistent** storage.
    TradeHistory(u64),
    /// Whether the contract has been initialized. Stored in **Instance**
    /// storage; TTL extended via `bump_instance_ttl`.
    Initialized,
    /// Address of the contract admin. Stored in **Instance** storage; TTL
    /// extended via `bump_instance_ttl`.
    Admin,
    /// Address of the cNGN token contract. Stored in **Instance** storage; TTL
    /// extended via `bump_instance_ttl`.
    CngnContract,
    /// Platform fee in basis points. Stored in **Instance** storage; TTL
    /// extended via `bump_instance_ttl`.
    FeeBps,
    /// Address of the treasury receiving platform fees. Stored in **Instance**
    /// storage; TTL extended via `bump_instance_ttl`.
    Treasury,
    /// Legacy single-mediator slot — used by set_mediator() / require_mediator().
    /// Stored in **Instance** storage; TTL extended via `bump_instance_ttl`.
    Mediator,
    /// Per-address registry slot. Stores `true` when an address is an approved mediator.
    /// Used by add_mediator() / remove_mediator() / is_mediator().
    /// Stored in **Persistent** storage.
    MediatorRegistry(Address),
    /// Pending cancellation request for the given trade. Stored in
    /// **Persistent** storage.
    CancelRequest(u64),
    /// Stores the most-recent evidence hash submitted by each party (legacy).
    /// Stored in **Persistent** storage.
    Evidence(u64, Address),
    /// Stores the DisputeRecord created by initiate_dispute() for a given trade.
    /// Stored in **Persistent** storage.
    DisputeData(u64),
    /// Evidence records submitted before content hashes existed, stored as
    /// `EvidenceRecordV0`. Read-only since `EvidenceListV2` (#1053).
    /// Stored in **Persistent** storage.
    EvidenceList(u64),
    /// Stores the single VideoProofRecord for a trade (one per trade, immutable once set).
    /// Stored in **Persistent** storage.
    VideoProof(u64),
    /// Stores the single DeliveryManifestRecord for a trade.
    /// Stored in **Persistent** storage.
    Manifest(u64),
    /// Address of the source token contract (e.g., NGN) used for path payments.
    /// Stored in **Instance** storage; TTL extended via `bump_instance_ttl`.
    SourceToken,
    /// Stores active path payment intents pending conversion.
    /// Stored in **Persistent** storage.
    PathPaymentIntent(u64),
    /// Stores release sequencing timestamps for a trade.
    /// Stored in **Persistent** storage.
    ReleaseSequence(u64),
    /// Aggregate number of trades ever created. Stored in **Instance** storage;
    /// TTL extended via `bump_instance_ttl`.
    TotalTrades,
    /// Aggregate number of disputes ever initiated. Stored in **Instance**
    /// storage; TTL extended via `bump_instance_ttl`.
    TotalDisputes,
    /// Aggregate number of disputes ever resolved. Stored in **Instance**
    /// storage; TTL extended via `bump_instance_ttl`.
    TotalResolved,
    /// Cumulative platform fees accrued from trade completions and dispute
    /// resolutions. Admin may withdraw any portion via `withdraw_fees()`.
    /// Stored in **Instance** storage; TTL extended via `bump_instance_ttl`.
    AccruedFees,
    /// Monotonic storage-schema version, written at initialize() and read via
    /// get_schema_version(). Enables forward-compatible migrations without
    /// disturbing any existing key. Appended last so the XDR encoding of every
    /// pre-existing variant is unchanged (variants are keyed by name).
    /// Stored in **Instance** storage; TTL extended via `bump_instance_ttl`.
    SchemaVersion,
    /// Cumulative amount clawed back from a given trade by the admin.
    /// Used to prevent over-clawback: all partial clawbacks summed must not
    /// exceed the original escrowed amount.
    /// Stored in **Persistent** storage.
    ClawbackTotal(u64),
    /// Stores the timelock configuration (delay periods for different operation types).
    /// Stored in **Instance** storage; TTL extended via `bump_instance_ttl`.
    TimelockConfig,
    /// Stores a queued privileged operation awaiting execution after a delay.
    /// Stored in **Persistent** storage.
    TimelockOperation(u64),
    /// Monotonic counter for timelock operation IDs. Stored in **Instance**
    /// storage; TTL extended via `bump_instance_ttl`.
    NextTimelockId,
    /// Global pause flag — when true, all state-changing entrypoints are blocked.
    /// Stored in **Instance** storage; TTL extended via `bump_instance_ttl`.
    Paused,
    /// Per-address guardian registry. Stores `true` when the address is an authorized guardian.
    /// Stored in **Persistent** storage.
    GuardianRegistry(Address),
    /// Allowlisted asset contract address for multi-asset escrow support.
    /// Stored in **Persistent** storage.
    AllowedAsset(Address),
    /// Per-asset decimal precision (u32), stored alongside AllowedAsset.
    /// Stored in **Persistent** storage.
    AssetDecimals(Address),
    /// Admin-configured `ExtensionPolicy`. Absent until an admin sets one, in
    /// which case the DEFAULT_MAX_* constants apply (#194).
    /// Stored in **Instance** storage; TTL extended via `bump_instance_ttl`.
    ExtensionPolicy,
    /// Number of deadline extensions already applied to a trade (#194).
    /// Absent means zero. Stored in **Persistent** storage.
    ExtensionCount(u64),
    /// A trade's first deadline, captured on its first extension. The lifetime
    /// cap is measured from here so that repeated small extensions cannot
    /// outflank a limit that one large extension would hit (#194).
    /// Stored in **Persistent** storage.
    OriginalDeadline(u64),
    /// Admin-configured `QuorumConfig`. Absent until an admin sets one, in
    /// which case quorum is disabled and every dispute uses the single-mediator
    /// path (#195). Stored in **Instance** storage; TTL extended via
    /// `bump_instance_ttl`.
    QuorumConfig,
    /// Accumulated `QuorumState` for a disputed trade (#195).
    /// Stored in **Persistent** storage.
    DisputeVotes(u64),
    /// Per-mediator vote weight. Absent means `DEFAULT_MEDIATOR_WEIGHT` (#195).
    /// Stored in **Persistent** storage.
    MediatorWeight(Address),
    /// Deployment-time enablement switch for `admin_clawback` (Issue #113).
    /// Absent (post-upgrade default) is treated as enabled to preserve
    /// existing behavior; an admin can explicitly disable/re-enable via
    /// `set_clawback_enabled()` to stage a rollout or freeze the feature.
    /// Stored in **Instance** storage; TTL extended via `bump_instance_ttl`.
    ClawbackEnabled,
    /// Pending `PartialDeliveryProposal` for a trade (#349). Absent when no
    /// partial delivery has been proposed or once it has been settled.
    /// Stored in **Persistent** storage.
    PartialDelivery(u64),
    /// Admin-configured maximum trade amount. Absent means use MAX_TRADE_VALUE.
    /// Stored in **Instance** storage; TTL extended via `bump_instance_ttl`.
    MaxTradeAmount,
    /// Admin-configured cNGN stake a mediator must lock to be registered and to
    /// rule on disputes (#1042). Absent means zero, i.e. no stake required.
    /// Stored in **Instance** storage; TTL extended via `bump_instance_ttl`.
    MediatorStakeAmount,
    /// cNGN currently locked in the contract as a mediator's stake (#1042).
    /// Absent means zero. Stored in **Persistent** storage.
    MediatorStake(Address),
    /// All evidence records for a trade, including content hashes (#1053).
    /// Supersedes `EvidenceList`, whose entries keep their original layout and
    /// are carried over on the trade's next submission.
    /// Stored in **Persistent** storage.
    EvidenceListV2(u64),
    /// `Vec<SellerShare>` of a trade opened with `create_multi_seller_trade`
    /// (#1044). Absent for single-seller trades, whose only payee is
    /// `Trade::seller`. Stored in **Persistent** storage.
    TradeSellers(u64),
}

// ---------------------------------------------------------------------------
// Internal storage helpers (not exported as contract functions)
// ---------------------------------------------------------------------------

impl EscrowContract {
    /// Extends the TTL of the contract's instance storage entry to
    /// [`INSTANCE_TTL_EXTEND_TO`] ledgers when it falls below
    /// [`INSTANCE_TTL_THRESHOLD`].
    pub(crate) fn bump_instance_ttl(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
    }

    /// Panics with "contract is paused" when the global pause flag is set.
    /// Call this at the top of every state-changing entrypoint.
    pub(crate) fn assert_not_paused(env: &Env) {
        let paused: bool = env
            .storage()
            .instance()
            .get(&DataKey::Paused)
            .unwrap_or(false);
        assert!(!paused, "contract is paused");
    }

    /// Builds a default `ReleaseSequence` for a trade, seeding the timestamps
    /// already known from the `Trade` record.
    pub(crate) fn default_release_sequence(trade: &Trade) -> ReleaseSequence {
        ReleaseSequence {
            trade_id: trade.trade_id,
            created_at: trade.created_at,
            funded_at: trade.funded_at,
            manifest_submitted_at: None,
            delivered_at: trade.delivered_at,
            disputed_at: None,
            released_at: None,
            resolved_at: None,
            cancelled_at: None,
            expired_at: None,
        }
    }

    /// Loads (or initializes) the persistent `ReleaseSequence` for a trade,
    /// applies `updater` with the current ledger timestamp, and saves it back.
    pub(crate) fn update_release_sequence(env: &Env, trade: &Trade, updater: fn(&mut ReleaseSequence, u64)) {
        let key = DataKey::ReleaseSequence(trade.trade_id);
        let mut sequence: ReleaseSequence = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| Self::default_release_sequence(trade));
        updater(&mut sequence, env.ledger().timestamp());
        env.storage().persistent().set(&key, &sequence);
    }

    /// Load a trade from persistent storage, unpacking the versioned `TradeData` envelope.
    pub(crate) fn load_trade(env: &Env, key: &DataKey) -> Trade {
        let data: TradeData = env
            .storage()
            .persistent()
            .get(key)
            .expect("Trade not found");
        match data {
            TradeData::V0(t) => t,
        }
    }

    /// Save a trade to persistent storage, wrapping it in the `TradeData::V0` envelope.
    pub(crate) fn save_trade(env: &Env, key: &DataKey, trade: &Trade) {
        env.storage()
            .persistent()
            .set(key, &TradeData::V0(trade.clone()));
    }

    /// Appends a TradeEvent to the persistent history for trade_id.
    ///
    /// The history is stored under [`DataKey::TradeHistory`] in persistent
    /// storage and grows by one entry per state transition.
    pub(crate) fn record_trade_event(env: &Env, trade_id: u64, event_type: &str, actor: Address, data: &str) {
        let key = DataKey::TradeHistory(trade_id);
        let mut history: soroban_sdk::Vec<TradeEvent> = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| soroban_sdk::Vec::new(env));
        history.push_back(TradeEvent {
            event_type: soroban_sdk::String::from_str(env, event_type),
            timestamp: env.ledger().timestamp(),
            actor,
            data: soroban_sdk::String::from_str(env, data),
        });
        env.storage().persistent().set(&key, &history);
    }
}
