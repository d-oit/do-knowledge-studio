# Plan 237 — Recommendations implementation (2026-12-03)

**Scope:** Implement the recommendations from the 2026-12-03 improvement analysis: wire the
built-but-unmounted quick-capture pipeline, isolate the multi-device sync failure, wire the
500-LOC gate into CI, clarify backup scope in the UI, and add the saved-searches surface as a
follow-on. No persistence-layer, export-format, search-algorithm, or workflow change is
introduced, so no new ADR is required (entry points and views reuse the existing models from
#1093 and #1137).

## Waves

| Wave | Work | Status |
| ---- | ---- | ------ |
| 1 | Wire `QuickCapturePanel` into the shell for PWA share-target and bookmarklet entry (`?share=`), with E2E coverage | Done |
| 2 | Diagnose the isolated `multi-device-sync` Beta-propagation failure (`waitForPeer` 30 s timeout) | Done — transport, not sync code: sandbox Chromium gathers zero ICE candidates (NETLINK bind blocked), so no data channel can open; the suite now skips transport-dependent tests with that evidence and the exchange path must be exercised on a capable host/CI |
| 3 | Enforce the 500-LOC gate in CI (add `check-file-size` to the quality gate; resolve current offenders) | Done |
| 4 | Clarify verified-backup scope in the backup UI so chat history and synthesis proposals are not assumed covered | Done |
| 5 | Saved-searches UI in Library | Deferred: persistence-envelope addition (graph views persist via the canonical envelope; saved searches must too), so it needs an ADR and a schema-version migration — follow-up, not part of this wave |

## Verification plan

- Wave 1: `e2e/quick-capture.spec.ts` (3 tests) passes: share URL → capture panel → Save →
  Inbox note with params cleared; Discard clears without saving; no panel without payload.
  Panel/hydration unit tests (7) and the share-target/manifest tests pass.
- Wave 2: isolated rerun passes 1 (wrong-password) and skips 3 with the recorded ICE
  evidence; the pre-fix failure (Beta entity invisible after 30 s) was reproduced first.
- Wave 3: `node scripts/check-file-size.mjs` exits 0 (offenders split:
  `graph-canvas-overlays.tsx` extracted; snapshot validation moved into
  `RecoverySnapshotSchema` in `schema.ts`); the gate runs the check for src/packages scopes
  (`tests/quality-gate-file-size.bats` proves the fail and skip paths); the dead
  `restoreFromRecovery` re-export was removed from `store.ts` with recovery tests importing
  `recovery-helpers` directly; `pnpm dev` propagates failures via pipefail;
  `validate-skills.sh` runs once per gate; SCRIPTS.md and AGENTS.md claims match the scripts.
- Wave 4: backup description states corpus-only scope; studio suite (1,395 tests), lint, and
  `docs:check` pass.
- Full gate on the final tree: lint, typecheck, tests (3,765 app + 333 package), build — all
  green.

## Notes

- Backup scope is clarified in UI copy rather than changing the `.dksb` format; extending the
  format to chat/proposals is a separate ADR-worthy decision recorded as open follow-up.
- The scheduled auto-backup helper stays unwired in its current plain-JSON form; wiring it with
  the verified `.dksb` format is a follow-up.
- Nine files remain in the 450-warn band (warn only, under the 500 limit); splitting them is
  optional cleanup.
- Pre-existing, unrelated: an `unhandledRejection: OperationError` from y-webrtc's decrypt
  path appears in the wrong-password sync test output.
