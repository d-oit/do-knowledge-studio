# Plan 292 — Sync-scope review follow-ups (PR #1509 post-merge)

Status: **Open** — filed from the mandatory post-CI adversarial review of PR #1509
(Plan 290 wave 5, squash `8a4523d778429c150c09e76a7c711b20a59301d2`, merged
2026-12-30). Review found 0 P1 and 6 P2; this plan tracks the actionable items.
Declined-as-documented-design findings (P2-2, P2-3 design, P2-5 design) are
recorded in Plan 290 and ADR 064 and are not re-litigated here.

## Source

Post-merge review of `8a4523d7` (code-review-assistant, adversarial probing).
Each finding below was verified against the code before filing.

## Work items

### F1 — Merge-input filter uses the default empty clock (from P2-1, pre-existing)

`mergeIntoYjs` filters its merge input with `isTombstoned(entity.id)` /
`isTombstoned(claim.id, 'claims')` at `src/lib/sync/bridge.ts:77,81`, omitting the
record clock, so the clock defaults to `{}`. Every other call site passes
`readRecordClock(...)` (bridge.ts:158,169). Because any non-empty tombstone clock
dominates `{}`, a record whose tombstone was later overtaken (scope widened, or a
`__delete` conflict resolved 'local') is wrongly excluded from the merge input and
its canonical edit can fail to reach the Y.Doc/peers silently.

- Fix: pass `readRecordClock('entities', entity.id)` / `readRecordClock('claims', claim.id)`
  at bridge.ts:77,81 to match the other call sites.
- Test: fail-first (LESSON-041) — a record with an overtaken tombstone must still
  merge; observe the test fail with the default-clock filter, then pass after the fix.
- Note: pre-existing before PR #1509; fixed here per "never ignore pre-existing issues."

### F2 — Guard `getDeviceId()` throws in reconciliation/subscribe paths (from P2-4)

`getDeviceId()` (`src/lib/sync/device-identity.ts:30-40`) calls
`crypto.randomUUID()` and `localStorage.setItem()` unguarded; both can throw
(non-secure context, private mode/quota). The new `reconcileDocToScope` path reaches
`addTombstone` → `getDeviceId()` inside the Zustand subscribe callback
(bridge.ts:390-403); a throw there propagates into the caller's `setState` and skips
the `previousEntities`/`previousScopeIds`/`previousClaims` bookkeeping, so the next
change diffs against a stale base.

- Fix: make the synchronous `getDeviceId()` path fail-closed/guarded consistent with
  the async `restoreDeviceIdentity` contract (reject and reset for retry), and isolate
  the subscribe-callback bookkeeping so a throw cannot skip it.
- Also isolate `subscribeDeviceIdentityRecovery` listeners per-call: the notification
  loop in `restoreDeviceIdentity` runs inside the `try`, so a throwing subscriber
  resets a successful recovery (`recovery = null`) and re-throws (P3).
- Test: fail-first — a throwing `getDeviceId`/listener must not corrupt bookkeeping
  or reset a successful recovery.

### F3 — Fail-open `catch` in scope resolution (from P2-3, sharpest part)

`src/lib/sync/scope.ts` returns `DEFAULT_SYNC_SCOPE` (`all`) from a `catch` on
store-access error, converting any exception into share-everything at the declared
application-layer boundary — the opposite of the fail-closed posture used elsewhere
in this feature.

- Fix: on store-access error, fail closed (treat as most-restrictive / local-only)
  rather than defaulting to `all`; surface the error instead of silently widening.
- Test: fail-first — a throwing store access must not resolve to `all`.

### F4 — Threat-model documentation for forgeable tombstones (from P2-6, pre-existing)

The shared tombstones map is peer-writable; a malicious room peer can forge a
canonical-delete tombstone and remove records from a peer's canonical corpus. This
predates PR #1509 (delete tombstones always synced); the `purpose: 'scope'`
refinement reduces blast radius for hides but does not authenticate deletes.

- Fix: document this explicitly in the sync threat model (room password is the only
  gate) and cross-reference #1456 (peer authentication). No code change required for
  this plan; documentation only.

### F5 — Tighten E2E header wording (from P2-5)

The `e2e/sync-scope-isolation.spec.ts` header ("private entities never enter peer
room updates") overstates what is enforced: only records whose origin is
local-or-null are ever hidden, and scope hides propagate room-wide by design.

- Fix: correct the header comment to state the actual enforced boundary
  (application-layer hide of local-origin records; peers retain canonical copies).
  Comment-only change.

## Out of scope (declined as documented design — see Plan 290 / ADR 064)

- P2-2 `__syncOrigin` authentication/stickiness — tracked in #1456 (peer auth).
- P2-3 session-only scope + disclosed opt-in `all` default — recorded design.
- P2-5 room-wide hide propagation — inherent to the shared-doc boundary; the
  hide-on-every-inbound alternative was explicitly rejected (Plan 290 mutation table).

## Close criteria

- [ ] F1 fix landed with a fail-first test observed failing then passing.
- [ ] F2 fix landed; a throwing `getDeviceId`/listener no longer corrupts bookkeeping
  or resets a successful recovery (fail-first observed).
- [ ] F3 fix landed; store-access error no longer resolves to `all` (fail-first observed).
- [ ] F4 threat-model documentation merged and cross-referenced to #1456.
- [ ] F5 E2E header wording corrected.
- [ ] `pnpm run lint && pnpm run typecheck && pnpm run test` green; `node
  scripts/check-doc-consistency.mjs` and `pnpm run docs:check` green; INDEX updated.
