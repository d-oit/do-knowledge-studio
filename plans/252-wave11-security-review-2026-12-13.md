# Plan 252 — Wave-11 independent security review of at-rest encryption (2026-12-13)

**Source**: GOAL.md open-work item 7 (second half) and
[Plan 214 §Next steps](214-at-rest-encryption-1162-2026-11-24.md) (criteria 8
and "Next steps" 2): an independent security-review sign-off remains before
ADR 048 can be marked field-verified.
**Scope**: the ADR 048 module family — `src/lib/studio/at-rest-*.{ts}`,
`canonical-storage-at-rest.ts`, `use-at-rest-session.ts`,
`workspace-lock-gate.tsx`, `workspace-encryption-panel.tsx` (~3.1k LOC) —
reviewed against the claims in `plans/ADRs/048-at-rest-encryption.md`.

## Stage 1 — Independent audit

The audit was delegated to a separate agent (independent of the code's author
sessions) with the ADR as the claim sheet. Result: **36 ADR claims verified
with code citations; 0 Critical, 0 High; 2 Medium (drift + new), 3 Low,
3 Info**. Both Medium findings were spot-verified in the code by the reviewing
session before any remediation was written.

## Stage 2 — Findings and dispositions

| ID | Severity | Finding | Disposition |
| --- | --- | --- | --- |
| F1 | Medium (drift) | Disable wrote the plaintext canonical record **before** verifying revisions (`at-rest-workspace.ts`), contradicting ADR 048's "refuses before writing anything if a single revision cannot be decrypted"; a failed restore could leave readable corpus bytes flagged as encrypted | **Fixed**: `decryptStoredRevisions()` now runs (and refuses) before `writeCanonicalPlaintextRecord`; the failure-path restore also re-encrypts the already-decrypted revisions |
| F4 | Medium (new) | Plain unlock installed the session key **before** `persist.rehydrate()`; the gate unmounts, views mount with locked (empty) state, and a store write in that window would encrypt the empty workspace over the real ciphertext | **Fixed**: an `unlockInFlight` flag in `at-rest-session.ts` is set around the whole `finishUnlock` body; `canonical-storage-write.ts` refuses canonical writes while it is set (same warning-latch pattern as the locked-workspace refusal); `finishUnlock` additionally verifies the rehydrated entity count against the decrypted record (mirroring the interrupted-setup check) and locks the workspace on mismatch |
| F5 | Low | Enable swallowed a read failure of the stored record (`catch → existing = null`), so encryption could proceed on an assumed-empty workspace | **Fixed**: a failed canonical read aborts enable with the reason surfaced; unlock already refused correctly |
| F2 | Low | `at-rest-crypto.ts` header still described the module as "deliberately NOT wired in" / ADR Proposed | **Fixed**: header corrected to accepted-and-implemented |
| F3 | Low | Orphaned fragment "corpus or key material." in ADR 048 Migration §7 | **Fixed**: fragment removed |
| F6 | Info | The panel kept the passphrase in the DOM after a failed submit | **Fixed**: both passphrase fields are cleared on failure as well as success |
| F7 | Info | `withAtRestWriteLock` silently degrades to no lock when `navigator.locks` is missing, while the migration lock refuses | **Fixed (log)**: the degraded path now warns once per session; the exclusive migration lock keeps refusing because correctness there depends on serialization |
| F8 | Info | KDF-parameter refusal reused reason `'format'` instead of a distinct code, though ADR 048 promises a distinct reason | **Fixed**: new `'kdf'` failure reason with its own UI message |

## Stage 3 — Remediation evidence (LESSON-041)

Every behavioural fix is pinned by a test that was observed failing with the
defect re-injected, then passing after the fix (`src/lib/studio/
at-rest-security-review.test.ts`):

- **F1**: with the old write-order restored and the failure-path restore
  blocked, the canonical record on disk is plaintext — test fails on the
  `isAtRestEnvelope` assertion; with the fix, no plaintext is ever written.
- **F4**: with the `unlockInFlight` guard removed, a canonical write during
  the unlock window succeeds (corrupting state in a real run) — test fails;
  with the guard, the write is refused with a named error and the on-disk
  envelope is untouched.
- **F5**: with the read failure swallowed again, enable proceeds instead of
  refusing — test fails on `result.ok`.
- **F8**: with reason `'format'` restored, the test fails on the expected
  `'kdf'` reason.

Full unit suite green (312 files / 3961 tests + workspace packages), lint and
typecheck clean with zero warnings.

Verification note: one full-suite run recorded a single failure in
`use-auto-backup.test.tsx` ("unlock archives restored records once") that did
not reproduce in isolation, on a full-suite rerun, on the earlier full run
with the same source changes, or on the final local `test:coverage` run
(3984 tests, exit 0) — a load-order flake on slow runners, not attributed to
these changes; the same spec and #1353's new `home.spec.ts:82` also failed on
CI runners independent of this work. Filed here as follow-ups: (1) the
auto-backup unlock spec's default 1 s `waitFor` budget needs a determinism
pass for CI load; (2) `e2e/home.spec.ts:82` (landed by #1353) needs triage on
its own head.

## Stage 4 — Sign-off

- The two Medium findings were real drift/defects, now fixed with fail-first
  tests; the Lower findings are either fixed or dispositioned above.
- No Critical or High findings; all 36 verifiable ADR claims hold on current
  `main`.
- **Plan 214 criterion 8 and Next steps 2: security-review sign-off complete.**
  ADR 048 is eligible to be marked field-verified once the field run (Next
  steps 3, a real profile with the user's own corpus) is performed — that run
  is out of scope for an agent session and remains with the user.

## Stage 5 — Mandatory post-CI code review (code-review-assistant)

An independent adversarial review of the merged diff (commit `b64bb590`)
confirmed F1/F4/F5/F6/F7/F8 logic and found no cross-tab hole, but raised one
P1 and two P2s, all addressed in the follow-up commit on this plan:

- **P1 — the F4 wiring was untested (mutation-verified).** The original F4
  test only exercised the write-path guard by setting the flag manually;
  deleting `setAtRestUnlockInFlight(true)` from `finishUnlock` left the suite
  green. Added two tests driving the real `unlockWorkspace` path: a canonical
  write issued inside the live window (via a wrapped `rehydrate`) is refused,
  and a rehydrate that does not load the corpus re-locks the workspace
  (`hasAtRestSessionKey() === false`, disk untouched). Both observed failing
  with the respective defect re-injected, then passing.
- **P2 — a failed disable could silently leave plaintext revisions.** If the
  failure-path re-encryption fails, the outcome now says so explicitly
  (`revisionExposure` replaces the generic error and
  `setLastWorkspaceEncryptionError` records it for the remounted panel).
- **P2 — `finishInterruptedSetup` had the same key-before-rehydrate window**,
  protected only incidentally by the hydration-refusal latch. It now runs
  under the same `setAtRestUnlockInFlight` suppression with a `finally` clear.
- **P3 hardening applied**: the unlock-window refusal no longer updates
  `latestEnvelope` (the retry entry point cannot re-offer stale emptiness),
  the unlock-window refusal has its own warning latch, a failed unlock resets
  the storage-status reason to the true locked state, a duplicated comment was
  removed, and the test file's dead references were dropped.

## Files touched

`at-rest-workspace.ts` (F1, F5), `at-rest-session.ts` (F4 flag, F7 warn),
`at-rest-unlock.ts` (F4 set/verify/clear), `canonical-storage-write.ts`
(F4 refusal), `canonical-storage-at-rest.ts` + `at-rest-crypto.ts` (F8),
`hydration.ts` (shared `countPersistedEntities` helper),
`workspace-encryption-panel.tsx` (F6), `plans/ADRs/048-at-rest-encryption.md`
(F3), new `at-rest-security-review.test.ts`.
