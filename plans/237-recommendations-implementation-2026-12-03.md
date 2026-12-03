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
| 1 | Wire `QuickCapturePanel` into the shell for PWA share-target and bookmarklet entry (`?share=`), with E2E coverage | Open |
| 2 | Diagnose and fix the isolated `multi-device-sync` Beta-propagation failure (`waitForPeer` 30 s timeout) | Open |
| 3 | Enforce the 500-LOC gate in CI (add `check-file-size` to the quality gate; resolve current offenders) | Done |
| 4 | Clarify verified-backup scope in the backup UI so chat history and synthesis proposals are not assumed covered | Open |
| 5 | Saved-searches UI in Library | Deferred: persistence-envelope addition (graph views persist via the canonical envelope; saved searches must too), so it needs an ADR and a schema-version migration — follow-up, not part of this wave |

## Verification plan

- Wave 1: new Playwright spec drives `/?share=1` through Save to an Inbox note; unit tests for
  the parser and panel already exist and must keep passing.
- Wave 2: isolated `pnpm exec playwright test e2e/multi-device-sync.spec.ts --project=chromium`
  with a fresh signaling server (per the `e2e-environment-hygiene` skill) must pass.
- Wave 3: `node scripts/check-file-size.mjs` exits 0 and the CI quality gate runs it; a bats
  assertion proves the gate invokes the check (LESSON-046: a check that cannot fail is worse
  than none).
- Waves 4–5: lint, typecheck, unit tests, build, and targeted UI tests; docs consistency via
  `pnpm run docs:check`.

## Notes

- Backup scope is clarified in UI copy rather than changing the `.dksb` format; extending the
  format to chat/proposals is a separate ADR-worthy decision recorded as open follow-up.
- The scheduled auto-backup helper stays unwired in its current plain-JSON form; wiring it with
  the verified `.dksb` format is a follow-up.
