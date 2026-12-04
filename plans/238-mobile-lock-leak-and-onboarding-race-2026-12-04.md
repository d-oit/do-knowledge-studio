# Plan 238 — Mobile lock leak and onboarding dismissal race (2026-12-04)

**Scope:** Fix the two mobile/tablet defects behind the nightly E2E failures
(2026-12-03/04): the at-rest lock leaving the last screen-reader announcement
(an entity name) readable while locked, and `waitForAppReady` dismissing the
onboarding gate from a single racy DOM sample. No persistence, export, or
search change; no ADR required.

## Waves

| Wave | Work | Status |
| ---- | ---- | ------ |
| 1 | Lock must end announcement disclosure: `clearAnnouncement()` in `@/lib/a11y/announcer` (module-level region handle) called from `lockWorkspace`; unit tests | Done |
| 2 | `dismissOnboardingGate` reads `ONBOARDING_COMPLETED_KEY` instead of sampling visibility once; flag absent → wait for the gate (5 s) then dismiss, flag present → nothing to do | Done |

## Evidence

- Wave 1 reproduced first (LESSON-041): local `[mobile]` run of
  `e2e/at-rest-encryption.spec.ts` failed at line 321 —
  `getByText('At-rest marker note 1162')` resolved to 1 element after lock.
  The element is the root-layout `role="status"` live region, which still held
  "Created At-rest marker note 1162". Desktop passed only because the sidebar's
  "Switched to Settings" announcement later overwrote the save announcement
  (probe: mobile region = save text, desktop region = nav text); the mobile
  drawer never announces, so the stale save message survived.
- Wave 2 evidence: nightly run 47010994974 (2 failed, 17 flaky) — mobile/tablet
  specs failed with the "Take the tour" dialog intercepting clicks long after
  `waitForAppReady` returned; the helper's one-frame visibility check races the
  gate's post-rAF render commit on a loaded runner.

## Verification

- `pnpm exec playwright test e2e/at-rest-encryption.spec.ts --project=mobile` →
  5 passed (was failing); `--project=chromium` at-rest + durability → 9 passed.
- `pnpm exec playwright test e2e/{recovery-warning,home,accessibility,chat-a11y,at-rest-encryption}.spec.ts
  --project=mobile` → 59 passed, 1 skipped (transport-blocked sync spec).
- `pnpm exec vitest run src/lib/a11y` → 6 passed (2 new: clear empties the
  region; no-op without a provider).
- `pnpm run lint`, `pnpm run typecheck`, `pnpm run typecheck:e2e` green.

## Notes

- Remaining open follow-ups from the 2026-12-04 analysis: nightly E2E job
  exceeds its 40-minute cap (cancelled run 47261559447); DOMPurify <3.5.0 high
  advisory via `jspdf` (GHSA-hrxw-jjj6-2g2j, app only uses jsPDF text APIs);
  service-worker update-check error noise when registration is blocked; the
  scheduled auto-backup helper stays unwired; saved searches need an ADR.
