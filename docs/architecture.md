# Architecture Overview

EziAgric (also called Amana in the code) is an escrow platform for agricultural
trade. A buyer's cNGN is locked in a smart contract until delivery is confirmed
or a dispute is settled. This page explains how the four packages in this
repository fit together. For finer detail, follow the links to the
[diagram pages](./architecture/README.md) and [ADRs](./adr).

**The one rule to remember:** the contract decides where money goes. The
backend database is a searchable copy of contract state plus the private data
that does not belong on a public ledger.

## Components

```mermaid
flowchart TB
    users["Buyer · Seller · Driver · Mediator · Admin"]

    subgraph repo["This repository"]
        web["frontend/<br/>Next.js web app"]
        mobile["mobile/<br/>Expo app"]
        api["backend/<br/>Express API, event listener, jobs"]
        contract["contracts/amana_escrow<br/>Soroban escrow contract"]
    end

    wallet["Stellar wallet<br/>Freighter / Albedo / LOBSTR"]
    pg[("PostgreSQL<br/>via Prisma")]
    supabase[("Supabase<br/>profiles, phone OTPs")]
    redis[("Redis<br/>auth challenges, cache, queues")]
    ipfs[("IPFS via Pinata<br/>evidence files")]
    horizon["Stellar Horizon<br/>path-payment quotes"]

    users --> web
    users --> mobile
    web -- "REST + JWT" --> api
    mobile -- "REST + JWT" --> api
    web -- "unsigned XDR" --> wallet
    mobile -- "unsigned XDR" --> wallet
    wallet -- "signed transaction" --> contract
    api -- "build and simulate transactions,<br/>read state (Soroban RPC)" --> contract
    contract -. "events, polled over Soroban RPC" .-> api
    api --> pg
    api --> supabase
    api --> redis
    api --> ipfs
    api --> horizon
```

The arrows between the wallet and the contract are logical: signed transactions
reach the contract through a Stellar RPC node.

## Packages

| Package | Owns | Does not own |
|---|---|---|
| `contracts/` | Escrowed funds, trade status, loss ratios, dispute rulings, fees | Anything private or only needed for display |
| `backend/` | Off-chain data, transaction building, event processing, notifications | Users' signing keys, or the final say on who gets paid |
| `frontend/` | Web experience for every role, including mediators and admins | Business rules that are enforced on-chain |
| `mobile/` | Phone experience: trading, delivery evidence, offline use | Business rules that are enforced on-chain |

### `contracts/`: the source of truth

The Rust escrow contract lives in `contracts/amana_escrow/src`. It holds the
cNGN, enforces which party may take each step, splits losses using the agreed
ratio and deducts the platform fee. Every state change emits an event. See
[contract modules](./architecture/contract-modules.md) and the
[contract overview](./eziagric_contract_overview.md).

### `backend/`: API and projection

A Node.js/TypeScript service with three jobs:

- **API** (`backend/src/app.ts`): signs users in with a wallet challenge, serves
  trade data, pins evidence to IPFS, and builds unsigned transactions for users
  to sign.
- **Event listener** (`backend/src/services/eventListener.service.ts`): polls
  Soroban RPC for contract events, skips those already handled, and updates
  PostgreSQL.
- **Background jobs** (`backend/src/jobs`): trade expiry, reconciliation,
  exports and notifications.

The API contract is `backend/src/docs/openapi.yaml`; prose docs are in
[docs/api](./api/overview.md).

### `frontend/`: web app

A Next.js App Router application. It covers the marketplace, trade creation and
tracking, and the mediator and admin screens. It calls the backend over REST and
asks the user's wallet to sign transactions. It never handles a private key.

### `mobile/`: phone app

An Expo (React Native) application using the same API. It adds what people need
in the field: camera capture of delivery evidence, QR scanning of wallet
addresses, push notifications, biometric checks, and cached trades for poor
connections ([offline sync](./adr/adr-011-offline-sync.md)).

## Trade lifecycle

Every on-chain step follows the same pattern: a client asks the API for a
transaction, the user signs it, and the database is updated only after the
contract emits the matching event.

```mermaid
sequenceDiagram
    autonumber
    actor Buyer
    actor Seller
    actor Mediator
    participant App as Web / mobile app
    participant API as Backend
    participant C as Escrow contract
    participant IPFS

    rect rgb(235, 245, 235)
        Note over Buyer,C: Create
        Buyer->>App: enter trade details
        App->>API: POST /trades
        API-->>App: tradeId + unsigned transaction
        Buyer->>C: sign and submit create_trade
        C-->>API: trade created event (CREATED)
    end

    rect rgb(235, 240, 250)
        Note over Buyer,C: Fund
        App->>API: POST /trades/:id/deposit
        API-->>App: unsigned transaction
        Buyer->>C: sign and submit deposit
        Note over C: cNGN locked in escrow
        C-->>API: trade funded event (FUNDED)
    end

    rect rgb(250, 245, 230)
        Note over Seller,IPFS: Evidence
        Seller->>App: dispatch goods, submit manifest
        App->>API: POST /trades/:id/manifest
        App->>API: POST /evidence/video
        API->>IPFS: pin file
        IPFS-->>API: content ID (CID)
        Note over API: CID stored with the trade
    end

    rect rgb(245, 235, 245)
        Note over Buyer,C: Settle
        alt Goods accepted
            Buyer->>C: confirm_delivery, then release_funds
            C->>Seller: amount minus platform fee
            C-->>API: funds released event (COMPLETED)
        else Disputed
            Buyer->>C: initiate_dispute (either party may)
            C-->>API: dispute event (DISPUTED)
            Mediator->>C: resolve_dispute after reviewing evidence
            C->>Seller: share set by the ruling and loss ratio, minus fee
            C->>Buyer: refund of the remainder
            C-->>API: dispute resolved event (COMPLETED)
        end
    end
```

Because the database follows events, the API can briefly lag behind the chain
after a transaction is submitted. Partial delivery, cancellation, expiry and
mediator quorum are covered in
[trade lifecycle](./architecture/trade-lifecycle.md) and
[dispute flow](./architecture/dispute-flow.md).

## Where data lives

| Data | Location | Why |
|---|---|---|
| Balances, status, loss ratios, rulings | Contract | Must not be changeable by the platform |
| Searchable trade list, commodity details, manifests, notes | PostgreSQL | Needs filtering and joins; may contain personal data |
| Profiles and phone verification | Supabase | Private account data |
| Evidence files | IPFS | A CID changes if the file changes, so tampering is detectable |
| Sign-in challenges, cache, job queues | Redis | Short-lived |

The reasoning is recorded in
[ADR-003](./adr/ADR-003-offchain-vs-onchain-data-partitioning.md).

## Technology choices

### Why Soroban

- Escrow only works if neither party, nor the platform, can move the money
  outside the agreed rules. A smart contract enforces that.
- Soroban runs on Stellar, where cNGN is available as an asset, so funds can be
  held in a naira-denominated token.
- Stellar path payments let a buyer pay in one asset while escrow receives
  another ([ADR-001](./adr/ADR-001-stellar-path-payment-architecture.md)).
- Contracts are written in Rust, whose types and integer arithmetic suit money
  handling.

**Trade-off:** on-chain storage costs money and cannot be searched, which is why
the backend keeps its own copy.

### Why Supabase

- It is hosted PostgreSQL, so account data uses the same database technology as
  the rest of the backend, without running another server.
- Row Level Security can block client roles from private tables. Those tables
  are closed to the public key; only the backend, using the service role key,
  can read them.

**Trade-off:** the service role key bypasses Row Level Security, so it must stay
on the server and be [rotated regularly](./runbooks/secret-rotation.md). Trade
data goes through Prisma instead, which provides typed queries, transactions and
migrations.

### Why Expo

- One TypeScript codebase serves Android and iOS, in the same language as the
  web app and backend.
- Its maintained modules cover the device features we rely on: camera, secure
  storage, biometrics, notifications and SQLite for offline data.
- EAS builds and config plugins let contributors work without maintaining
  native projects by hand.

**Trade-off:** native modules must match the Expo SDK version, and some changes
need a new app build rather than a JavaScript reload.

## Where to go next

- [System context](./architecture/system-context.md) and
  [containers](./architecture/containers.md) for more detailed diagrams
- [Event schema](./event-schema.md) for contract events
- [Data dictionary](./data-dictionary.md) for database tables
- [API overview](./api/overview.md) for endpoints and authentication
- The root [README](../README.md) for local setup
