# Plan 238 — At-rest `lock survives reload` WebKit failure is a live-region locator, not crypto

**Promoted from**: Plan 237 (nightly `46421204242` E2E Tests FAILED, same test red on both WebKit projects, Chromium green).

## Nightly evidence (attached, not hypothesized)

- Run: `46421204242` (`schedule` on `main`, 2026-11-30), artifacts in `playwright-artifacts`.
- Failing assertion is **line 321, before any reload**:
  `e2e/at-rest-encryption.spec.ts:310` → `await expect(page.getByText(MARKER_NAME)).toHaveCount(0)` after `lockWorkspace()`.
- All four instances fail identically (initial + retry, mobile + tablet):
  `Expected: 0, Received: 1, Timeout: 5000ms`, `14 × locator resolved to 1 element`.
- Page snapshot at failure proves the lock worked:
  - `dialog "This workspace is locked"` visible with passphrase field + `Unlock workspace`.
  - The single match is `status [ref=e2]: Created At-rest marker note 1162` — the global `Announcer` live region (`src/lib/a11y/announcer.tsx`, `role="status"`, `sr-only`), written by `editor-view.tsx:268` via `announce.entityCreated`.
  - No library list is rendered behind the gate. The corpus *is* gone; the assertion counts screen-reader text.
- `QuotaExceededError` (`canonical-storage.ts:318` via `at-rest-workspace.ts:276`) does **not** appear in any at-rest `error-context.md` or `playwright-report/data/*.md` from this run (verified by grep over the downloaded artifacts). Treat as collateral from the neighbouring quota negative-path test, not this failure's cause.

## Root cause (test-only)

`page.getByText(MARKER_NAME)` matches the `Announcer` live region, which intentionally retains its last message (`Created …` until the next `announce(viewSwitched, …)` overwrites it). The assertion therefore measures announcement timing — which differs by viewport/engine (drawer nav, 50 ms `SCREEN_READER_DELAY_MS` batching, WebKit slowness: Chromium passes in 3.1s, WebKit fails at ~9–10s) — instead of measuring whether the library rendered. Same over-broad locator at lines 321, 329, and 426 (wrong-passphrase spec).

## Blast radius

Test-only. No app/crypto/storage change. Depth: reproduce → evaluate → adversarial. No shadow/canary (no app change).

## Fix

Scope all three lock assertions to rendered content, excluding the live region. Minimal candidate (keeps intent, kills the live-region match):

```ts
/** Rendered marker text, excluding the screen-reader live region. */
const markerInContent = (page: Page) => page.locator('#main-content').getByText(MARKER_NAME);

// lines 321, 329, 426:
await expect(markerInContent(page)).toHaveCount(0);
```

Keep the positive reopen assertion (`first()).toBeVisible()`) as-is or scope it the same way for symmetry; do not change timeouts, do not skip WebKit, do not touch `announcer.tsx`, `at-rest-workspace.ts`, or `canonical-storage.ts`.

Optional follow-up (not this plan): make `Announcer.announce` cancel its pending `setTimeout` before scheduling the next one, so a rapid Created→Switched sequence can never leave stale text. Correctness nicety, not required for this fix.

## Verification (2026-12-07)

- Fix applied on `triage-236-237-sync-atrest-1202`: `markerInContent(page)` scoped to `#main-content`, all three lock assertions (lines 321, 329, 426) replaced.
- `pnpm run lint` clean, `pnpm run typecheck` clean.
- `CI=1 pnpm exec playwright test e2e/at-rest-encryption.spec.ts --project=chromium` (fresh servers): **5 passed** including `:321 lock survives a reload (2.7s)`.
- WebKit not run locally: port `:3000` is held by an unrelated `do-epub-studio` vite process (left untouched), and system deps for WebKit (`install-deps` list: glib/mesa/xvfb) need root. Notably the bundled WebKit now ships its own `sys/lib` (`libjxl.so.0.8`, `libbacktrace.so.0`), so the old Plan 214/237 container blocker may be stale — nightly remains the source of truth.

## Falsifiable exit criteria

1. Apply the scoping fix on this branch. — DONE (see Verification).
2. `CI=1 pnpm exec playwright test e2e/at-rest-encryption.spec.ts --project=chromium` → green (no regression on the fast path).
3. Nightly sweep (`schedule` / `workflow_dispatch` on `main`) → `[mobile]` + `[tablet]` instances of `at-rest-encryption.spec.ts:310` green, including retry. Chromium stays green.
4. Close Plan 237 on nightly green; if nightly stays red with a *different* snapshot (no `status: Created …`, real library content behind the gate), open a new app-side plan against `workspace-lock-gate.tsx` / `use-at-rest-session`.

## Non-goals

- No at-rest crypto/codec changes (unit 47/47 + Chromium E2E green).
- No timeout bumps, no WebKit skips (a check that cannot fail on the broken path is worse than none — LESSON-046/047).
- No WebKit container work (needs root + system libs; use nightly).
- Wave 11 security sign-off stays open regardless (Plan 214).
