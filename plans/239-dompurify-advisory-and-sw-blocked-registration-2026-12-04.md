# Plan 239 — DOMPurify advisory override and blocked service-worker registration (2026-12-04)

**Scope:** Close two follow-ups from the 2026-12-04 analysis: the high
DOMPurify advisory (GHSA-hrxw-jjj6-2g2j) that turned main's Security Scan red
after Plan 238 merged, and the repeated "Service worker registration failed"
error noise when a browser blocks registration. No app-code behavior change
beyond the registration guard.

## Waves

| Wave | Work | Status |
| ---- | ---- | ------ |
| 1 | Override `dompurify@<3.5.0: ^3.5.0` in `pnpm-workspace.yaml` (same pattern as the `ws` override, GHSA comment included); jspdf 4.2.1 declares `^3.3.1`, so 3.5.1 satisfies it | Done |
| 2 | Guard `ServiceWorkerRegistration` against `register()` resolving `undefined` (browsers block service workers and still resolve): return before update-checking instead of throwing into the chain's own catch and logging a misleading registration failure; unit test added | Done |
| 3 | Clear the Codacy gate: reproduce the cloud engine locally (`codacy-analysis analyze --tool ESLint8`, analysis-cli 0.34.0 + bundled ESLint 8.57.1), identify the new issue as `@typescript-eslint/no-unnecessary-condition` on the `!registration` guard (DOM types claim `register()` never resolves `undefined`), widen the handler parameter to `ServiceWorkerRegistration | undefined` so the guard is a real condition; also deduplicate the ready-then handlers and drop the redundant `clearInterval` guard so file complexity trends below baseline | Done |

## Verification

- `pnpm audit --prod` → "No known vulnerabilities found"; `pnpm why dompurify`
  → single version 3.5.1 via jspdf.
- `pnpm exec vitest run src/components/studio/service-worker-registration.test.tsx`
  → 13 passed (new: blocked registration resolves undefined → no update call,
  no error log).
- jsPDF-path unit tests (`use-export-handlers`, `export-helpers`,
  `export-busy-state`) → 68 passed.
- Codacy: the complexity metric moved from +2 to −2 after the refactor; the
  remaining new issue (`no-unnecessary-condition`) is fixed and was verified
  gone via the local ESLint8 engine before pushing.

## Pre-existing (filed, not new to this PR)

- `ESLint8_@typescript-eslint_use-unknown-in-catch-callback-variable` at the
  two `.catch((error) => …)` sites in `service-worker-registration.tsx`
  (pre-dates this PR). Fixing means typing the callback `unknown` and adjusting
  the log payload; filed here as a follow-up rather than expanded mid-PR.
- `biome.json` carries an `a11y.noNoninteractiveElementInteractions` key that
  Biome 1.9.4 (and newer) rejects on deserialize, so the Codacy Biome engine
  cannot run that config; the ESLint engines carry the load. Moving the key to
  its owning tool's config is a separate cleanup.

## Notes

- The app never calls jsPDF's `html()` renderer (text APIs only), so the
  advisory was audit-blocking rather than exploitable; the override keeps the
  resolution patched regardless of future callers.
- Still open: nightly E2E job's 40-minute cap (Plan 238's fixes remove the
  retry storm; sharding remains if the cap is still hit), unwired scheduled
  auto-backup, saved searches ADR, 11 files in the 450-line warn band.
