# Escrow Contract Incident Response Runbook

**Audience:** On-call engineers, contracts engineers, incident commander
**Scope:** The deployed escrow contract (`contracts/amana_escrow`)
**Goal:** Contain a critical contract bug, protect escrowed funds and restore service safely.

**Funds at risk right now?** Go straight to [§5 Pause](#5-pause-procedure), then come back
to triage. A pause can be undone. A drained escrow cannot.

---

## 1. Overview

| Step | Target (SEV-1) | Owner |
| --- | --- | --- |
| Acknowledge and assign severity (§2, §3) | 10 min | On-call engineer |
| Page the responders (§4) | 10 min | On-call engineer |
| Pause or accept the risk of not pausing (§5) | 15 min | Guardian, on the incident commander's call |
| First stakeholder message (§7) | 30 min | Communications lead |
| Fix, verify, unpause (§6) | Depends on the bug | Contracts engineer |
| Post-incident review (§8) | 5 working days | Incident commander |

## 2. Detection indicators

Any one of these is enough to open an incident.

| Indicator | Where it shows up |
| --- | --- |
| On-chain and database balances disagree | Alert `reconciliation_drift_critical` (page) or `reconciliation_drift_warning` (ticket) |
| Reconciliation did not run, so drift is unknown | Alert `reconciliation_job_failure` |
| Contract events never reached the backend | Alert `outbox_critical_gaps` |
| Admin transactions fail repeatedly | Alert `admin_soroban_tx_failure` |
| The staging create, deposit and release probe fails | Alert `synthetic_probe_failure` |
| The contract's token balance is lower than the open trades plus accrued fees | Block explorer, contract token balance |
| Payouts to an address that is not a party to the trade, or two payouts for one trade | Block explorer, contract transfers |
| A "cNGN conservation invariant violated" panic | Transaction simulation or failure logs |
| Admin, clawback or upgrade events nobody on the team started | Contract events, `get_queued_operation` |
| A report from a user, auditor or security researcher | Support or direct contact |

Alert definitions live in `backend/src/config/alertRegistry.ts`.

**Record before you act:** the contract ID, network, first suspicious transaction hash,
affected trade IDs, the ledger sequence and who noticed. Copy them into the incident channel.

## 3. Severity classification

Pick the highest level that fits. When unsure, go one level up and downgrade later.

| Level | Definition | Examples | Pause? |
| --- | --- | --- | --- |
| **SEV-1** | Funds are being lost or can be taken by anyone | Wrong payout recipient, missing authorization check, leaked admin key | Yes, immediately |
| **SEV-2** | Funds are safe for now, but stuck or miscalculated | `release_funds` always fails, wrong fee or loss split | Yes, unless the incident commander decides otherwise |
| **SEV-3** | One feature is broken and has a workaround | Evidence cannot be submitted, one trade is stuck | No |
| **SEV-4** | No user impact | Wrong view output, event field typo | No. File an issue |

A leaked guardian key is SEV-2: a guardian can pause and unpause but cannot move funds.
A leaked admin key is always SEV-1.

## 4. Escalation path

1. **On-call engineer** acknowledges, sets the severity and opens an incident channel.
2. **Contracts engineer** confirms the bug. Page straight away for SEV-1 and SEV-2.
3. **Incident commander** (platform lead by default) owns every decision from here,
   including pausing and unpausing. The commander does not also debug.
4. **Guardian key holder** signs the pause. **Admin key holder** signs remediation.
5. **Communications lead** sends the messages in §7.
6. **Project leads, legal and the auditor** for any SEV-1, or any confirmed loss.

If someone does not answer within 10 minutes, page the next person on the list. For a SEV-1,
any guardian may pause without waiting for the incident commander.

Keep names and phone numbers in the team's private on-call rota, not in this public file.

| Role | Primary | Backup |
| --- | --- | --- |
| Incident commander | _see on-call rota_ | _see on-call rota_ |
| Contracts engineer | _see on-call rota_ | _see on-call rota_ |
| Guardian key holder | _see on-call rota_ | _see on-call rota_ |
| Admin key holder | _see on-call rota_ | _see on-call rota_ |
| Communications lead | _see on-call rota_ | _see on-call rota_ |

**Do not discuss an unfixed vulnerability in a public issue, pull request or chat.**

## 5. Pause procedure

### Which entrypoint to call

| Entrypoint | Signer | Status |
| --- | --- | --- |
| `pause_contract` | Admin | Tracked in a companion issue. **Not in the contract source at the time of writing** |
| `pause(guardian)` | A registered guardian | Available, in `contracts/amana_escrow/src/admin.rs` |

Use `pause_contract` once a deployed version includes it. Until then, use `pause`. To see what the
deployed contract supports, list its functions:

```bash
stellar contract invoke --id "$CONTRACT_ID" --source "$SIGNER" --network "$NETWORK" -- --help
```

When `pause_contract` ships, confirm its signer and the entrypoints it blocks, then update this
section.

### Steps

1. Check the current state. `true` means the contract is already paused.

   ```bash
   stellar contract invoke --id "$CONTRACT_ID" --source "$SIGNER" --network "$NETWORK" \
     -- is_paused
   ```

2. Pause with a guardian key:

   ```bash
   stellar contract invoke --id "$CONTRACT_ID" --source "$GUARDIAN" --network "$NETWORK" \
     -- pause --guardian "$GUARDIAN_ADDRESS"
   ```

   If no guardian is available, the admin can register one, including its own address, and
   then pause:

   ```bash
   stellar contract invoke --id "$CONTRACT_ID" --source "$ADMIN" --network "$NETWORK" \
     -- add_guardian --guardian "$ADMIN_ADDRESS"
   ```

3. Run `is_paused` again and confirm it returns `true`.
4. Post the pause transaction hash and time in the incident channel.

The routes in `backend/src/routes/admin.pause.routes.ts` do not pause the contract. They only
record a pause that was already made on-chain, and the app does not mount them at the time of writing.

### What a pause does not stop

A pause blocks new trades, funding, release, `cancel_trade` and partial-delivery settlement. These
entrypoints **still work while paused**:

| Still open | Moves funds out? | What to do if it is the buggy path |
| --- | --- | --- |
| `refund`, `claim_expiry_refund` | Yes, to the buyer | No on-chain switch. Needs an upgrade |
| `resolve_dispute`, `cast_dispute_vote`, `resolve_dispute_by_fallback` | Yes, to both parties | `remove_mediator` stops new rulings. The fallback path stays open |
| `admin_clawback` | Yes | `set_clawback_enabled(false)` |
| `execute_clawback` | Yes | `cancel_queued_operation`. The switch above does not cover it |
| `withdraw_fees` | Yes, to the treasury | Admin only. Agree not to call it |
| `deposit_with_path`, `finalize_path_payment` | No, takes funds in | Disable the path payment flow in the app |
| `confirm_delivery`, `extend_deadline`, `cancel_by_buyer`, `initiate_dispute`, `escalate_partial_delivery`, manifest and evidence | No | Usually safe to leave open |

If the bug is in an open path, tell the incident commander at once. The pause alone is not
containment.

### If the admin key is compromised

A pause does not stop the admin. From a trusted admin signer, cancel every queued operation
you do not recognize with `cancel_queued_operation`, and call `set_clawback_enabled(false)`.
An attacker with the same key can reverse both, so treat this as a race and involve the project leads
immediately. There is no entrypoint to replace the admin: it needs an upgrade.

## 6. Remediation steps

1. **Preserve evidence.** Export the affected transactions, contract events and backend logs.
   Save `get_trade`, `get_trade_sellers` and `get_trade_history` for each affected trade.
2. **Find the scope.** List every trade that could hit the bug, with its status and amount.
   Compare the contract's token balance with the sum of open trades plus accrued fees.
3. **Reproduce** on a local network or testnet with a failing contract test.
4. **Fix and review.** Use a private branch while the bug is exploitable. Two reviewers,
   at least one of them a contracts engineer. Follow
   `contracts/amana_escrow/docs/upgrade-considerations.md` for storage compatibility.
5. **Rehearse on testnet.** Deploy the current version, create trades in every status, upgrade,
   and confirm they still settle.
6. **Upgrade.** Admin only, and timelocked:
   1. Upload the new WASM and have a second engineer verify its hash.
   2. Call `queue_upgrade(new_wasm_hash)` and note the returned `operation_id`.
   3. Wait for the timelock, **7 days by default**. Plan communication around this.
   4. Call `execute_upgrade(operation_id)`. The pause flag survives the upgrade.
7. **Recover funds if needed.** For trades in `Funded` or `Disputed` status, `queue_clawback`
   followed by `execute_clawback` moves escrowed funds after 24 hours by default. This needs
   written approval from the incident commander and a project lead.
8. **Verify before unpausing:**
   - [ ] The contract test for the bug passes on the deployed version
   - [ ] The contract balance matches open trades plus accrued fees
   - [ ] No unknown queued operations remain
   - [ ] Reconciliation reports no critical drift
   - [ ] A contracts engineer and the incident commander both approve
9. **Unpause** with a guardian key, then confirm `is_paused` returns `false`:

   ```bash
   stellar contract invoke --id "$CONTRACT_ID" --source "$GUARDIAN" --network "$NETWORK" \
     -- unpause --guardian "$GUARDIAN_ADDRESS"
   ```

10. **Watch closely** for 24 hours. Run one small trade end to end first. If any indicator from
    §2 returns, pause again.
11. **Clean up.** Remove temporary guardians with `remove_guardian` and rotate any exposed key.
    See the [secret rotation runbook](secret-rotation.md).

## 7. Stakeholder communication template

Send the first message within 30 minutes for a SEV-1, then an update every 60 minutes, or every
4 hours for a SEV-2, even when nothing changed. State only confirmed facts. Do not describe the vulnerability until
it is fixed.

**First notice (users, partners, status page)**

```text
Subject: EziAgric escrow paused while we investigate an issue

At [TIME, TIMEZONE] we found an issue with the EziAgric escrow contract and
[paused new trades, deposits and payouts / are investigating].

What this means for you:
- [Funds already in escrow: confirmed status, or "we are confirming the status"]
- [What you cannot do right now]
- [What you need to do, or "You do not need to do anything"]

We will never ask for your secret key or recovery phrase.

Next update: [TIME, TIMEZONE]
Questions: [SUPPORT CONTACT]
```

**Progress update**

```text
Subject: Update [N]: EziAgric escrow issue

Status: [Investigating / Cause found / Fix being tested / Upgrade scheduled]
Since the last update: [CONFIRMED FACTS]
Affected trades: [NUMBER, or "still being confirmed"]
Expected resolution: [TIME, or "not known yet"]
Next update: [TIME, TIMEZONE]
```

**Resolved**

```text
Subject: Resolved: EziAgric escrow is available again

The escrow contract was restored at [TIME, TIMEZONE]. It was paused for [DURATION].

What happened: [ONE OR TWO PLAIN SENTENCES]
Impact: [TRADES AND AMOUNTS AFFECTED]
What we did for affected users: [ACTION]
What we changed: [FIX AND PREVENTION]

A full report will be published by [DATE].
```

**Internal status (incident channel)**

```text
SEV-[N] | Contract: [ID] | Network: [NETWORK] | Paused: [yes/no]
Commander: [NAME] | Contracts: [NAME] | Comms: [NAME]
Impact: [TRADES, AMOUNT AT RISK]
Known: [FACTS]   Unknown: [OPEN QUESTIONS]
Next action: [ACTION, OWNER, TIME]
```

## 8. After the incident

Hold a blameless review within 5 working days. Record the timeline, root cause, impact, what
slowed the response and follow-up issues with owners. Update this runbook with what you learned.

## 9. Review and sign-off

At least one contracts engineer must review this runbook before the team relies on it. Review
it again whenever the pause, clawback or upgrade entrypoints change.

| Reviewer | Role | Date | Approved |
| --- | --- | --- | --- |
| _pending_ | Contracts engineer | _pending_ | ☐ |
