# ADR-010: Offline Sync Strategy for Mobile

- **Status:** Accepted
- **Date:** 2025-01-15
- **Deciders:** Mobile Platform Team, Backend Team
- **Related:** `docs/adr/adr-011-offline-sync.md`, `frontend/src/lib/offlineCache.ts`, `frontend/src/lib/offlineQueue.ts`

## Context

The mobile client must remain usable when the device is offline or on flaky networks (tunnels, elevators, airplane mode, captive portals). Users need to be able to browse cached data and perform write actions (e.g. creating a trade, acknowledging a notification) while disconnected, with those actions eventually reaching the server once connectivity returns.

Two broad strategies were considered:

1. **Client-side queue** — the mobile app persists pending write actions locally and replays them when connectivity is restored.
2. **Server-side buffering** — the client sends actions to an intermediary buffer service that holds them until the primary backend is reachable.

This ADR documents the chosen approach, the data model, ordering and conflict semantics, and the expiry policy for cached data.

## Decision

We adopt a **client-side offline queue** backed by `localStorage`, combined with a **stale-while-revalidate** read cache. The queue is the single source of truth for pending writes on the device; the server remains the single source of truth for committed state.

### Queue data model

Each pending write is a `QueuedAction` object with the following fields:

| Field | Type | Description |
| --- | --- | --- |
| `id` | `string` | Client-generated unique identifier (UUID) for the queued action. |
| `type` | `string` | Domain action type, e.g. `trade.create`, `notification.ack`. |
| `endpoint` | `string` | Target API path, e.g. `/api/v1/trades`. |
| `method` | `string` | HTTP method (`POST`, `PUT`, `PATCH`, `DELETE`). |
| `body` | `unknown` | JSON-serialisable request payload. |
| `idempotencyKey` | `string` | Stable key sent as the `Idempotency-Key` header on every replay attempt. |
| `correlationId` | `string` | Trace identifier propagated to the server for observability. |
| `createdAt` | `string` | ISO-8601 timestamp of enqueue time; used for ordering and expiry. |
| `attempts` | `number` | Number of delivery attempts made so far. |

The queue is persisted to `localStorage` under the key `amana-offline-queue` as a JSON array. Writes to storage are serialised through a single in-memory mutex to avoid interleaved read-modify-write races across tabs.

### Ordering guarantees

- **FIFO replay.** Actions are replayed in the exact order they were enqueued (`createdAt`, then insertion index as a tiebreaker).
- **Sequential execution.** Only one action is in flight at a time. The next action is not attempted until the current one is either acknowledged or definitively failed.
- **Stop/retain on failure.** If an action fails with a retryable error (network error, `5xx`, `429`), replay halts and the failing action — along with all subsequent actions — is retained in the queue. This preserves causal ordering: a dependent action is never delivered before its predecessor.
- **Non-retryable errors** (`4xx` other than `409`/`429`) are treated as terminal: the action is dequeued and surfaced to the user as a failed action, and replay continues with the next item.

### Conflict resolution

The server is authoritative (**server wins**).

- **Idempotency.** Every `QueuedAction` carries an `idempotencyKey` that is generated once at enqueue time and reused verbatim on every replay attempt. The server deduplicates on this key.
- **Already-processed responses.** A `409 Conflict` indicating the action was already processed (or a duplicate idempotency key response) is treated as **success**: the action is dequeued and the local cache is invalidated for the affected resources.
- **Cache invalidation.** On successful delivery of any action, the corresponding cache entries are invalidated so the next read fetches fresh server state.
- **Conflict matrix.** The full mapping of action type × response status → resolution behaviour is defined in `frontend/src/lib/offlineCache.ts`. Contributors changing sync semantics must update that matrix and this ADR together.

### Expiry policy

Read caching uses per-domain TTLs with **stale-while-revalidate** semantics: stale entries are served immediately while a background refresh is triggered.

| Domain | TTL |
| --- | --- |
| `trades_list` | 5 minutes |
| `trade_detail` | 10 minutes |
| `notifications` | 2 minutes |

- **Quota.** The cache is capped at **2 MB**. When the cap is exceeded, entries are evicted using **LRU** (least-recently-used) ordering.
- **Corrupt-entry recovery.** If a cache entry fails to parse or validate against its schema, it is discarded and treated as a cache miss. Corrupt queue entries are dropped individually without discarding the rest of the queue.

## Why client-side queue over server-side buffering

- **Offline-first UX.** The user gets immediate feedback and the action is durably recorded on-device, regardless of whether any server is reachable.
- **No server session state.** A server-side buffer would require per-device session state, sticky routing, and a new stateful service to operate and scale. The client-side queue keeps the backend stateless.
- **Idempotency-key dedupe.** Replay safety is achieved with standard `Idempotency-Key` handling on existing endpoints, requiring no new buffering infrastructure.
- **Flaky mobile networks.** Client-side replay naturally tolerates intermittent connectivity; the device retries when the network returns rather than relying on a server-side buffer to hold and re-drive the request.

## Rejected alternatives

- **Server-side buffering service.** Rejected: introduces stateful infrastructure, session affinity, and a new failure domain, while providing no UX benefit over a local queue.
- **Fire-and-forget with no queue.** Rejected: loses user actions on network failure and provides no ordering or retry guarantees.
- **Background Sync API only.** Rejected as the sole mechanism: browser support is inconsistent and it does not provide ordering or conflict semantics on its own. It may be used as an additional trigger to flush the queue.
- **Last-write-wins client merge.** Rejected: risks silently overwriting server state; server-wins with idempotency keys is simpler and auditable.

## Consequences

- **Positive:** offline writes are durable and ordered; backend remains stateless; replay is safe via idempotency keys; cache behaviour is predictable and bounded.
- **Negative:** the client owns retry/backoff and ordering logic; `localStorage` is per-origin and can be cleared by the user, so pending actions may be lost if storage is wiped; queue growth must be monitored against device storage limits.
- **Operational:** changes to the conflict matrix in `frontend/src/lib/offlineCache.ts` or to the `QueuedAction` schema require a corresponding update to this ADR.