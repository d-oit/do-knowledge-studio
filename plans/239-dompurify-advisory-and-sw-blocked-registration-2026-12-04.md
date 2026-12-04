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

## Verification

- `pnpm audit --prod` → "No known vulnerabilities found"; `pnpm why dompurify`
  → single version 3.5.1 via jspdf.
- `pnpm exec vitest run src/components/studio/service-worker-registration.test.tsx`
  → 13 passed (new: blocked registration resolves undefined → no update call,
  no error log).
- jsPDF-path unit tests (`use-export-handlers`, `export-helpers`,
  `export-busy-state`) → 68 passed.

## Notes

- The app never calls jsPDF's `html()` renderer (text APIs only), so the
  advisory was audit-blocking rather than exploitable; the override keeps the
  resolution patched regardless of future callers.
- Still open: nightly E2E job's 40-minute cap (Plan 238's fixes remove the
  retry storm; sharding remains if the cap is still hit), unwired scheduled
  auto-backup, saved searches ADR, 11 files in the 450-line warn band.
