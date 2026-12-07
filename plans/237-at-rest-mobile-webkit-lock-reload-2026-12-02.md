# Plan 237 — At-rest `lock survives reload` on mobile/tablet WebKit (needs nightly evidence)

**Source**: Plan 235 closure full-suite runs (2026-12-02, local, all 4 projects):
`e2e/at-rest-encryption.spec.ts` → `lock survives a reload behind the unlock gate
and reopens the same library` fails on `mobile` (iPhone 13) and `tablet`
(iPad Pro 11), passes on `chromium` + `desktop-xl`. Chromium lock-through-reload
also passes standalone (Plan 214 wave 11 verification, 2026-11-29).

## Evidence (not hypothesis)

- PR CI never exercises this: `ci-and-labels.yml` runs
  `pnpm run test:e2e --project=chromium` on PRs/pushes; the `mobile`/`tablet`
  WebKit projects run only in the nightly sweep (`schedule` /
  `workflow_dispatch`). A green PR E2E says nothing about these projects.
- The container cannot reproduce: no root, Playwright WebKit needs
  `libjxl.so.0.8` + `libbacktrace.so.0` not shipped by Ubuntu 24.04
  (Plan 214 §E2E evidence). No `test-results/at-rest-*` traces survive locally.
- Candidate fragilities in the failing path (unranked, all WebKit-viewport-shaped):
  1. PBKDF2 600k in `enableEncryption` (45s timeout) / unlock gate hide (30s) —
     WebKit JIT may be slower than Chromium on the same host.
  2. `lockGate` dialog assertion on 390px/834px viewports (drawer/overlay geometry).
  3. Tour/onboarding overlay intercepting `navClick` (seen on tablet
     graph-gesture flake in the same runs; `waitForAppReady` dismisses the gate,
     but a re-appearing overlay after reload is not re-dismissed mid-spec).
- Plan 214 already records the nightly sweep green on 2026-11-26 (both at-rest
  specs × 8 WebKit instances). If nightly is still green, these local failures
  are container/viewport flakiness, not a regression.

## Blast radius

Docs + triage only. No app change. Depth: evaluate (nightly evidence first).

## Falsifiable next steps (exit criteria)

1. Read the latest nightly sweep (`schedule` on `main`): `mobile` + `tablet`
   instances of `e2e/at-rest-encryption.spec.ts`. Download the
   `playwright-artifacts` (traces + error-contexts) if any failed.
2. Exit criteria:
   - **Nightly green** → local failures are environmental. Close this plan;
     optional hardening: raise `enableEncryption` timeout on WebKit only, or
     re-dismiss the onboarding gate after `page.reload()` in the spec.
   - **Nightly red on the same test** → promote to a fix plan with the nightly
     trace attached; suspect order: (a) gate re-appearing after reload,
     (b) PBKDF2 timeout on WebKit, (c) dialog/viewport geometry. Each fix must
     be shown failing-before/passing-after on a WebKit run, not Chromium.
3. Do not "fix" by skipping WebKit or by lengthening timeouts blindly — a check
   that cannot fail on the broken path is worse than none (LESSON-046/047).

## Non-goals

- No at-rest crypto/codec changes (unit 47/47 + Chromium E2E green).
- No WebKit container work (needs root + system libs; use nightly).
- Wave 11 security sign-off stays open regardless (Plan 214).

## Nightly evidence (2026-11-30 schedule run 46421204242, E2E Tests FAILED)

- Same test red on nightly, both WebKit projects (initial + retry):
  - `302/303 [mobile] at-rest-encryption.spec.ts:310 lock survives a reload` (9.4s/10.3s).
  - `554/555 [tablet] at-rest-encryption.spec.ts:310 lock survives a reload` (10.4s/11.3s).
- Chromium on the same run green (`49 lock survives a reload`, 3.1s), so this is
  WebKit-mobile/tablet-specific, not a general regression.
- Collateral WebKit-only flakes in the same run (30s timeouts): mobile
  `accessibility sidebar aria-label`, `ai-harness navigates`, `graph-density
  selects node`; tablet `ai-harness send enables`, `graph-density`,
  `graph-queries`, `search-and-filter`. Pattern points at viewport/slowness, not
  crypto logic — but the at-rest pair fails fast (~10s, not 30s timeout), so it is
  a distinct assertion failure, not just slowness.
- Notable browser log in the window: `QuotaExceededError: The quota has been
  exceeded` on `canonical-storage.ts:318` via `at-rest-workspace.ts:276` (mobile).
  Whether this is the lock-reload failure or the neighbouring quota/full-store
  negative-path test needs the `playwright-artifacts` trace to disambiguate.
- **Exit criterion met for PROMOTE**: nightly red on the same test → open a fix
  plan with the nightly trace attached. Suspect order per plan: (a) gate
  re-appearing after reload, (b) PBKDF2 timeout on WebKit, (c) dialog/viewport
  geometry — plus (d) IndexedDB quota on WebKit (new signal above).

## Promotion (2026-12-07)

- Promoted to Plan 238 (`plans/238-at-rest-webkit-lock-live-region-locator-2026-12-07.md`).
- Nightly `46421204242` artifacts show the failure is at line 321 (pre-reload) with
  `status: Created At-rest marker note 1162` — the global Announcer live region —
  as the single match. No `QuotaExceededError` in any at-rest error-context from
  that run; quota treated as collateral, not cause.
