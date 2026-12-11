# 245 — Vercel preview full e2e (2026-12-09)

## Target

- Preview: `https://do-knowledge-studio-bjr8kepsx-doits-projects-c6e102e7.vercel.app`
- Deployment `dpl_BvAKHEyY79mZ485egBPLn3vqkzc`, commit `141ab923`
  (`feat/plan-244-custom-type-properties`, PR #1292), Ready.
- Protection bypass via Vercel CLI (`automation-bypass` secret in `/tmp/.vpb`,
  mode 600). Never pasted or committed; forwarded as
  `x-vercel-protection-bypass` via `VERCEL_BYPASS_FILE`.

## Results

- Full preview run before fixes: **981 passed, 21 failed, 30 skipped,
  1 did not run**, 18.9m, exit 1 (`/tmp/e2e-preview.log`).
- Local production-build baseline: 1004 passed / 2 failed / 27 skipped.

### Failure groups (before fix)

1. Offline views, 7 tests (chromium): `waitForServiceWorkerControl` timeout on
   the remote deployment. Environment limitation — the offline contract stays a
   local `PLAYWRIGHT_PRODUCTION=1` concern.
2. CSP violations, 4 projects: Vercel injects
   `https://vercel.live/_next-live/feedback/feedback.js`, blocked by the app
   `script-src`. Preview infrastructure, not app behavior.
3. At-rest durability fresh profile, 4 projects: spec hardcoded
   `browser.newContext({ baseURL: 'http://localhost:3000' })` with no local
   server in preview mode. Harness bug, fixed here.
4. Multi-device sync wrong-password, 1 test: hardcoded `SYNC_ORIGIN_A/B`
   loopback origins. Preview-incompatible by design (distinct origins are the
   point), excluded in preview mode.
5. Semantic-search eval, 4 projects: zero results for
   "a diagram of how concepts connect". Passed locally; needs triage, left
   failing intentionally (no threshold weakening).
6. Accessibility tablet home: `text-amber-600` (`#e17100`, 10px) on `#ffffff`
   = 3.19:1 vs required 4.5:1. Real defect, also failed locally. Fixed here.

## Changes (this plan)

- `playwright.config.ts`: `PREVIEW_URL` preview mode (remote `baseURL`,
  production treatment, bypass header from `VERCEL_PROTECTION_BYPASS` /
  `VERCEL_BYPASS_FILE`, app `webServer` skipped, signaling server kept);
  `PREVIEW_INCOMPATIBLE_SPECS` excludes `multi-device-sync` + `offline-views`
  in preview mode only. Defaults unchanged.
- `e2e/helpers/preview.ts` (new): `previewBaseUrl`, `isPreviewRun`,
  `previewBypassValue`, `previewExtraHeaders`, `freshContextOptions`.
- `e2e/at-rest-encryption-durability.spec.ts`: fresh profile uses
  `freshContextOptions('http://localhost:3000')` — inherits preview baseURL +
  bypass header in preview mode.
- `e2e/csp-violations.spec.ts`: ignores `vercel.live` feedback script in both
  the live `securitypolicyviolation` hook and the final assertion, preview
  runs only.
- `editor-claims-panel.tsx`: disputed badge `text-amber-600` →
  `text-amber-700` (5.02:1 on white); verified badge `text-emerald-600` →
  `text-emerald-700` (5.48:1, same caption-size risk).
- `library-health-panel.tsx`: error icon `text-amber-600` → `text-amber-700`.
- `ai-harness-chat.tsx`: cooldown notice `text-amber-600` → `text-amber-700`
  (same 10–11px small-text defect class as the flagged caption; the notice is
  conditional so axe did not flag it, but it carries the same 3.19:1 ratio).

## Evidence

- Reproduced tablet contrast failure in isolation before the fix
  (`--project=tablet -g "home page has no critical"`, exit 1), then passed
  after (2 passed, exit 0).
- `tsc -p tsconfig.e2e.json` clean; `eslint` on all touched files clean.
- Preview spot checks after fix: `e2e/csp-violations.spec.ts` (chromium)
  1 passed; `at-rest-encryption-durability -g "encrypted backup restores"`
  (chromium) 1 passed.
- `src/lib/__tests__/e2e-harness.test.ts` 7/7 passed (earlier in session;
  rerun if config changes again before commit).

## Follow-ups

- Triage `semantic-search-eval` zero-result on preview (model/network
  difference vs local?). Do not weaken thresholds to green it.
- Consider a preview scheduled full run once the eval question is answered;
  offline + multi-device sync stay local-only by design.
- Standing rules: no release/merge/push without explicit human ask; Codacy
  zero tolerance; warnings are errors.

## Rerun after harness fixes (2026-12-09)

- Full preview rerun with `PREVIEW_URL` + `VERCEL_BYPASS_FILE=/tmp/.vpb`:
  **989 passed, 5 failed, 28 skipped**, 16.1m, exit 1
  (`/tmp/e2e-preview-rerun.log`). Down from 21 failed before the fixes.
- Fixed by the harness changes and confirmed on preview: CSP violations,
  at-rest durability fresh-profile origins, offline-views + multi-device-sync
  exclusions. No failures remain in those groups.
- Remaining failures:
  - `semantic-search-eval`, all 4 projects: `no results for "a diagram of
    how concepts connect"` (relevant `e4`). Other 15 queries score
    recall@5=0.813 / mrr=0.771; `nodes and edges diagram` still ranks `e4`
    top. Lexical fallbacks vary run to run (6–13/16), so the failing query
    is the one designed for lexical mismatch: BM25 tokens
    (`diagram`, `concepts`, `connect` after stopword/length filtering) have
    zero overlap with the `e4` document text, so a lexical fallback returns
    an empty grid and the spec's non-empty assertion fails. The spec is
    working as a degradation detector for the preview semantic path, not a
    ranking threshold — left failing intentionally, no threshold weakened.
    Remaining amber-600/emerald-600 hits are icons, hover-only states, or
    badge backgrounds, not flagged small text.
  - `accessibility` tablet light-theme home: still `text-amber-600`
    (`#e17100`, 10px) on `#ffffff` = 3.19:1. The preview deployment
    (`141ab923`) predates the working-tree `amber-600` → `amber-700` fix,
    so the remote app still serves the old span
    (`<span class="flex items-center gap-1 text-caption font-medium
    text-amber-600 ...">`). Verifiable on preview only after a redeploy;
    no commit/push/merge done without an explicit human ask.

## Closeout (2026-12-11)

- The `amber-600` → `amber-700` a11y fix landed on `main` via #1302 and the
  post-merge E2E run is green (the "verifiable after redeploy" item is
  resolved: the next preview deployment serves the fixed palette).
- The `semantic-search-eval` preview failure remains **intentional** (lexical
  mismatch degradation detector — see above); do not weaken thresholds.
- Harness changes committed and verified this session: `tsc -p
  tsconfig.e2e.json` clean, `eslint` clean on touched files,
  `e2e-harness.test.ts` 7/7, local default-mode chromium axe smoke 2 passed
  (defaults unchanged).

## semantic-search-eval triage resolved (2026-12-11)

Reran the eval against the current READY `main` deployment
(`do-knowledge-studio-hijgb1xix-doits-projects-c6e102e7.vercel.app`, via
`PREVIEW_URL` + `VERCEL_BYPASS_FILE`): **1 passed, 32.3s** — recall@5=1.000,
mrr=0.846, `lexical fallbacks: 0/16`, and the previously failing query
`a diagram of how concepts connect` ranks `e3 e4` with recall=1.000 (semantic
path answered, no fallback). Log: `/tmp/eval-preview.log`.

**Root cause of the earlier failure**: the old target (`dpl_BvAKHEyY79mZ485egBPLn3vqkzc`,
commit `141ab923`) was a stale feature-branch deployment predating the harness
and palette fixes; the zero-result was environmental degradation on that
deployment, not app behavior. No threshold touched; the spec's non-empty
assertion stays as the degradation detector it is.
