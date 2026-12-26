# Testing Guide

This guide explains how to set up your environment and run the full test suite for this project, including unit tests, integration tests, end-to-end (E2E) tests, and Soroban smart contract tests. It also covers the environment variables each suite needs and how to interpret common failures and CI output.

If you are new to the project, read [CONTRIBUTING.md](../CONTRIBUTING.md) first for general setup and workflow conventions.

---

## Table of Contents

1. [Prerequisites](#prerequisites)
2. [Quick Start](#quick-start)
3. [Test Suites Overview](#test-suites-overview)
4. [Environment Variables](#environment-variables)
5. [Test Databases](#test-databases)
6. [Running Unit Tests](#running-unit-tests)
7. [Running Integration Tests](#running-integration-tests)
8. [Running E2E Tests](#running-e2e-tests)
9. [Running Soroban Contract Tests](#running-soroban-contract-tests)
10. [Interpreting CI Output](#interpreting-ci-output)
11. [Troubleshooting Common Failures](#troubleshooting-common-failures)
12. [Tips and Best Practices](#tips-and-best-practices)

---

## Prerequisites

Before running any tests, make sure you have the following installed:

| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | LTS (see `.nvmrc`) | Use `nvm use` to match the pinned version |
| npm / pnpm | As pinned in `package.json` | Do not mix package managers |
| Docker | Latest stable | Required for integration and E2E databases |
| Rust toolchain | Stable | Required for Soroban contract tests |
| `stellar` CLI | Latest | Required for Soroban contract tests |
| `cargo-nextest` | Optional | Faster Rust test runner |

Install project dependencies once:

```bash
npm install
```

If you are working on contracts, also install the Soroban toolchain:

```bash
rustup target add wasm32-unknown-unknown
cargo install --locked stellar-cli --features opt
```

---

## Quick Start

Run the fast feedback loop (unit tests only):

```bash
npm run test:unit
```

Run everything (requires Docker and the Rust toolchain):

```bash
npm run test:all
```

> **Note:** `test:all` starts ephemeral databases via Docker Compose and tears them down afterwards. Make sure Docker is running before invoking it.

---

## Test Suites Overview

| Suite | Command | What it covers | External dependencies |
| --- | --- | --- | --- |
| Unit | `npm run test:unit` | Pure functions, services, and components in isolation | None |
| Integration | `npm run test:integration` | API routes, database access, and module boundaries | PostgreSQL, Redis |
| E2E | `npm run test:e2e` | Full user flows through the running application | PostgreSQL, Redis, app server |
| Contract | `npm run test:contracts` | Soroban smart contracts in the local test sandbox | Rust, `stellar` CLI |

Each suite is described in detail below.

---

## Environment Variables

Tests read configuration from environment variables. Copy the example file and adjust as needed:

```bash
cp .env.test.example .env.test
```

The table below lists the variables required by each suite. Variables marked **required** must be set; others have sensible defaults.

| Variable | Suite(s) | Required | Default | Description |
| --- | --- | --- | --- | --- |
| `NODE_ENV` | All | Yes | `test` | Must be `test` so test-specific config loads |
| `DATABASE_URL` | Integration, E2E | Yes | — | PostgreSQL connection string for the test database |
| `REDIS_URL` | Integration, E2E | Yes | `redis://localhost:6379/1` | Redis connection string for the test instance |
| `JWT_SECRET` | Integration, E2E | Yes | — | Secret used to sign test tokens |
| `API_BASE_URL` | E2E | Yes | `http://localhost:3000` | Base URL of the app server under test |
| `SOROBAN_RPC_URL` | Contract | No | Local sandbox | RPC endpoint for the Soroban test sandbox |
| `SOROBAN_NETWORK_PASSPHRASE` | Contract | No | `Standalone Network ; February 2017` | Network passphrase for the sandbox |
| `STELLAR_SECRET_KEY` | Contract | No | Generated per run | Test account secret; generated automatically if unset |
| `LOG_LEVEL` | All | No | `error` | Set to `debug` when investigating failures |
| `CI` | All | No | unset | Set to `true` in CI to enable stricter output and retries |

> **Security note:** Never commit `.env.test` or any file containing real secrets. Use throwaway credentials for local test databases.

---

## Test Databases

Integration and E2E tests require real databases. The project ships a Docker Compose file that provisions them:

```bash
docker compose -f docker-compose.test.yml up -d
```

This starts:

- **PostgreSQL** on `localhost:5432` (database `app_test`)
- **Redis** on `localhost:6379` (database index `1`)

To reset the databases between runs:

```bash
npm run db:test:reset
```

To stop and remove the containers:

```bash
docker compose -f docker-compose.test.yml down -v
```

### Database isolation

- Integration tests run inside a transaction that is rolled back after each test, so they do not leave state behind.
- E2E tests truncate all tables before each test file. Do not point `DATABASE_URL` at a database you care about.

---

## Running Unit Tests

Unit tests are fast, require no external services, and are the first thing to run while developing.

```bash
npm run test:unit
```

Run a single file:

```bash
npm run test:unit -- path/to/file.test.ts
```

Run in watch mode:

```bash
npm run test:unit -- --watch
```

Unit tests should not touch the network, the filesystem, or a database. If a test needs any of those, it belongs in the integration suite.

---

## Running Integration Tests

Integration tests exercise API routes, database queries, and module boundaries against real PostgreSQL and Redis instances.

1. Start the test databases:

   ```bash
   docker compose -f docker-compose.test.yml up -d
   ```

2. Ensure `.env.test` contains a valid `DATABASE_URL`, `REDIS_URL`, and `JWT_SECRET`.

3. Run the suite:

   ```bash
   npm run test:integration
   ```

Run a single file:

```bash
npm run test:integration -- path/to/file.integration.test.ts
```

If you see connection errors, confirm the containers are healthy:

```bash
docker compose -f docker-compose.test.yml ps
```

---

## Running E2E Tests

E2E tests drive the full application through real user flows. They require the databases **and** a running application server.

1. Start the databases:

   ```bash
   docker compose -f docker-compose.test.yml up -d
   ```

2. Build and start the app in test mode (the test runner can also do this for you):

   ```bash
   npm run build
   npm run start:test
   ```

3. In a second terminal, run the E2E suite:

   ```bash
   npm run test:e2e
   ```

Run a single spec:

```bash
npm run test:e2e -- path/to/flow.e2e.test.ts
```

To run E2E tests headed (with a visible browser) for debugging:

```bash
HEADED=1 npm run test:e2e
```

> **Tip:** E2E tests are the slowest suite. Run them before opening a PR if you changed API routes, authentication, or database schema.

---

## Running Soroban Contract Tests

Soroban contracts are tested in a local test sandbox using the `stellar` CLI and the Rust test harness. No live network is required.

### Setup

```bash
rustup target add wasm32-unknown-unknown
cargo install --locked stellar-cli --features opt
```

### Run the contract tests

From the repository root:

```bash
npm run test:contracts
```

This command:

1. Builds the contract WASM artifacts.
2. Starts a local Soroban sandbox.
3. Runs the Rust test suite against the sandbox.
4. Tears the sandbox down.

To run the Rust tests directly:

```bash
cargo test --manifest-path contracts/Cargo.toml
```

To run a single contract's tests:

```bash
cargo test --manifest-path contracts/Cargo.toml -p <contract-name>
```

### Sandbox environment variables

The sandbox uses these variables when set; otherwise it generates defaults:

- `SOROBAN_RPC_URL` — RPC endpoint of the sandbox.
- `SOROBAN_NETWORK_PASSPHRASE` — network passphrase.
- `STELLAR_SECRET_KEY` — funded test account secret.

If a contract test fails with an authorization or funding error, delete any cached sandbox state and rerun:

```bash
rm -rf .soroban-sandbox
npm run test:contracts
```

---

## Interpreting CI Output

CI runs the same suites you run locally. Understanding the output helps you reproduce failures quickly.

### Where to look

1. Open the failed workflow run in the **Actions** tab.
2. Expand the failing job (for example, `test-integration` or `test-contracts`).
3. Scroll to the step that failed — the step name matches the suite.
4. Look for the first error, not the last. Later errors are often cascading failures.

### Reading the summary

Each job prints a summary block near the end:

```
Tests:       142 passed, 3 failed, 145 total
Duration:    38.2s
Failed files:
  - src/api/users.integration.test.ts
  - src/api/orders.integration.test.ts
```

Use the failed file list to reproduce locally with the single-file commands above.

### Common CI-only failures

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Tests pass locally but fail in CI | Timezone, locale, or ordering differences | Use explicit UTC dates and deterministic ordering in tests |
| `ECONNREFUSED` in integration job | Service container not ready | Wait for health checks; the CI config already does this — check for flaky startup |
| Timeout in E2E job | App server slow to boot | Increase the readiness timeout in the E2E config |
| Contract job fails at build step | Missing `wasm32-unknown-unknown` target | Ensure the CI workflow installs the target; verify locally with `rustup target list --installed` |
| Snapshot mismatch | Intentional change not committed | Run `npm run test:unit -- -u` to update snapshots, then review the diff |

### Reproducing CI locally

Set `CI=true` to match CI behavior (stricter output, retries disabled):

```bash
CI=true npm run test:all
```

---

## Troubleshooting Common Failures

This section maps common error messages to their root causes and fixes.

### `Error: connect ECONNREFUSED 127.0.0.1:5432`

**Root cause:** PostgreSQL test container is not running or not ready.

**Fix:**

```bash
docker compose -f docker-compose.test.yml up -d
docker compose -f docker-compose.test.yml ps   # wait for "healthy"
```

Verify `DATABASE_URL` in `.env.test` points to `localhost:5432`.

### `Error: connect ECONNREFUSED 127.0.0.1:6379`

**Root cause:** Redis test container is not running.

**Fix:** Same as above — start the Docker Compose stack and confirm Redis is healthy.

### `error: password authentication failed for user`

**Root cause:** `DATABASE_URL` credentials do not match the container configuration.

**Fix:** Reset `.env.test` from `.env.test.example` and restart the containers with `down -v` followed by `up -d`.

### `relation "..." does not exist`

**Root cause:** Migrations have not been applied to the test database.

**Fix:**

```bash
npm run db:test:migrate
```

### `Jest did not exit one second after the test run has completed`

**Root cause:** An open handle (database connection, timer, or server) was not closed.

**Fix:** Ensure tests close connections in `afterAll`. Run with `--detectOpenHandles` to locate the culprit:

```bash
npm run test:unit -- --detectOpenHandles
```

### `Timeout - Async callback was not invoked within the 5000 ms timeout`

**Root cause:** A test is waiting on a network call, a slow query, or a missing mock.

**Fix:** Check that external calls are mocked in unit tests. For integration tests, confirm the database is responsive. Increase the timeout only as a last resort.

### `Snapshot ... does not match stored snapshot`

**Root cause:** Component or output changed without updating the snapshot.

**Fix:** Review the diff carefully, then update:

```bash
npm run test:unit -- -u
```

Commit the updated snapshot file with your change.

### `Cannot find module '...'`

**Root cause:** Dependencies are out of date or the module path is wrong.

**Fix:**

```bash
rm -rf node_modules && npm install
```

Also check that the import path matches the file's actual location and casing (CI is case-sensitive).

### `error[E0463]: can't find crate for 'std'` (contract tests)

**Root cause:** The `wasm32-unknown-unknown` target is not installed.

**Fix:**

```bash
rustup target add wasm32-unknown-unknown
```

### `HostError: Error(Auth, InvalidAction)` (contract tests)

**Root cause:** The test account is not authorized or not funded in the sandbox.

**Fix:** Clear sandbox state and rerun:

```bash
rm -rf .soroban-sandbox
npm run test:contracts
```

### `E2E: page.goto: net::ERR_CONNECTION_REFUSED`

**Root cause:** The application server is not running or not listening on `API_BASE_URL`.

**Fix:** Start the server with `npm run start:test` and confirm `API_BASE_URL` in `.env.test` matches the port it listens on.

### `Flaky test: passes on retry`

**Root cause:** Race condition, shared state, or timing dependency.

**Fix:** Do not rely on retries to mask flakiness. Isolate state between tests, avoid arbitrary sleeps, and wait on explicit conditions. If you cannot fix it immediately, open an issue with the failing test name and CI run link.

---

## Tips and Best Practices

- **Run the fastest suite first.** Unit tests give feedback in seconds; save integration, E2E, and contract tests for before you push.
- **Keep tests deterministic.** Use fixed dates in UTC, seed random generators, and avoid depending on test execution order.
- **One behavior per test.** Small, focused tests make failures easy to diagnose.
- **Clean up after yourself.** Close connections, stop servers, and reset databases in `afterAll` hooks.
- **Use `LOG_LEVEL=debug`** when a failure is not obvious from the error message alone.
- **Reproduce CI failures locally** with `CI=true` before pushing a fix.
- **Do not commit `.env.test`** or any generated sandbox state.

If you are still stuck after working through this guide, open a discussion or comment on the relevant issue with the failing command, the full error output, and your environment details (OS, Node version, Docker version).

---

## Related Documentation

- [CONTRIBUTING.md](../CONTRIBUTING.md) — general contribution workflow and PR requirements
- [README.md](../README.md) — project overview and *Required PR CI Gates*
- `.env.test.example` — template for test environment variables
- `docker-compose.test.yml` — test database services