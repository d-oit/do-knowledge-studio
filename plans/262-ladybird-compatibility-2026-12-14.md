# Plan 262 — Ladybird compatibility assessment: opt-in smoke suite + report (Issue #1204)

**Source**: issue #1204 — an exploratory, opt-in compatibility assessment for
the Ladybird browser engine. It must not become a required CI gate, a
supported-browser promise, or a Chromium replacement.

**Supersedes** the plan-235 runner (2026-11-30). That attempt spawned a
WebDriver binary directly; the 2026.50.x alpha ships no prebuilt Linux driver
binaries — the WebDriver server is built from source and run separately, and
it speaks WebDriver, not CDP, so Playwright cannot drive it. One suite, one
report: this plan replaces `scripts/ladybird-smoke.mjs`,
`e2e/ladybird-smoke.spec.ts`, `src/lib/testing/ladybird.ts` (+ test), and
`docs/ladybird.md`.

## Blast radius

Low. Opt-in automation and documentation only — no application code, no
Playwright config, no CI workflow, no quality-gate change. Depth: docs-level
(Evaluate only; the suite itself is the instrument, not an app change).

## Waves

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Opt-in WebDriver smoke suite | Done | `scripts/ladybird/smoke.mjs` (+ `probes.mjs`): six classified checks over a small W3C WebDriver subset; clean skip without `LADYBIRD_DRIVER_URL`; classified failure on a bogus URL |
| 2 | Compatibility report | Done | This file: API matrix with [research]/[verified-in-suite] citations, service-worker impact analysis, gaps, go/no-go |
| 3 | Verification | Done | All gates green (zero warnings); skip + bogus-URL + LESSON-041 inversion recorded below |

See `scripts/ladybird/README.md` for the exact build/run commands.

---

# Ladybird compatibility report (2026-12-14)

## Method and citation vocabulary

- **[research]** — parent research dated 2026-12-14 against the Ladybird
  alpha 2026.50.2 release notes and docs. Evidence-to-verify, not gospel.
- **[verified-in-suite]** — the suite's own code measures or exercises it.
- **[skipped-in-sandbox]** — the sandbox this ran in has no Ladybird binary;
  engine results are pending a real driver run. The runner's skip and failure
  paths are verified locally regardless.

## API matrix

| Capability | Ladybird state (alpha 2026.50.2) | App dependency | Citation |
| --- | --- | --- | --- |
| IndexedDB | Implemented; storage moved to a Hub backend shared by documents and workers, persists across restarts for the default session, quota enforced, cleared with site data | Core corpus persistence (`dks-canonical`) | [research]; round-trip probed by `storage-apis` + `entity-persistence` [skipped-in-sandbox] |
| Web Workers | Supported; run as threads inside WebContent with separate JS VMs/heaps | Client-side search engine | [research]; API presence probed, exercised via `library-search` [skipped-in-sandbox] |
| Service Workers | Not implemented ("Run Service Worker is not implemented") | Offline shell + semantic-model cache | [research]; presence probed by `storage-apis` [skipped-in-sandbox] |
| WebRTC | 2026.49.0 added camera access and WebRTC video send/receive + OPFS; data channels not confirmed | P2P sync (y-webrtc needs `RTCDataChannel`) | [research]; out of suite scope (needs two peers) |
| SVG | Rendering exists; 2026.49.2 fixed several SVG/layout crashes — expect crash-sensitivity | Graph view | [research]; probed by `graph-svg` [skipped-in-sandbox] |
| Downloads | Supported (pause/resume, restart persistence) | JSON/MD/HTML export | [research]; WebDriver has no download API, so `export-json` records a partial |
| WebDriver | Built from source (`cd Build/release && ninja WebDriver`), run as `bin/ladybird-driver --headless --listen-address <addr> --port <n>`; headless also via session capability `ladybird:headless`; supports POST /session, timeouts, navigate, /execute/sync, /execute/async (for post-navigation app work; avoid fixed sleeps), GET /session/{id}/screenshot (base64 PNG), DELETE /session. No CDP — Playwright cannot drive it | The suite itself | [research]; the client speaks exactly this subset [verified-in-suite] |

## What exactly breaks without service workers

Checked the registration path and `src/lib` directly:

- `src/components/studio/service-worker-registration.tsx` (mounted from
  `src/app/layout.tsx`) is feature-detected: `!("serviceWorker" in
  navigator)` → early return. Ladybird boots without errors; registration is
  a silent no-op, not a defect.
- `public/sw.js` never registers → no precache (`dks-static-v6` + manifest)
  → **no offline shell**: a reload without network cannot boot the app. The
  corpus is intact (IndexedDB) but unreachable offline.
- The semantic-model cache (`dks-model-v1`, mirrored in
  `src/lib/studio/pwa-cache.ts`) never forms → the ~25 MB embedding model
  re-downloads every session (cost + latency), and offline semantic search
  fails.
- The update lifecycle (`registration.update()`, hourly + visibility/online
  re-checks in the registration component) is inert.

Precisely: the core persistence contract does **not** depend on a service
worker (Zustand + IndexedDB), so the corpus survives and loads online; the
offline shell contract (load the app with no network) does **not** hold on
Ladybird.

## Suite results in this sandbox

The sandbox has no Ladybird binary, so the honest outcome is a recorded skip;
the runner's own behaviour is verified:

```text
$ node scripts/ladybird/smoke.mjs
skipped: Ladybird driver not configured (set LADYBIRD_DRIVER_URL)
$ echo $?
0
```

```text
$ LADYBIRD_DRIVER_URL=http://127.0.0.1:9779 node scripts/ladybird/smoke.mjs
{
  "status": "done",
  "appUrl": "http://127.0.0.1:3000/",
  "checks": [
    { "id": "session", "classification": "ALPHA-UNSTABLE",
      "detail": "connect ECONNREFUSED 127.0.0.1:9779",
      "commands": ["POST /session -> error (8ms)"] },
    { "id": "storage-apis", "classification": "ALPHA-UNSTABLE",
      "detail": "not run: driver or session unavailable", "commands": [] },
    … entity-persistence / library-search / graph-svg / export-json: same record …
  ],
  "counts": { "ALPHA-UNSTABLE": 6 }
}
$ echo $?
1
```

LESSON-041 (a test you have not seen fail is not evidence): with the skip
guard temporarily inverted, the unset-env run failed with exit 1
(`LADYBIRD_DRIVER_URL is not a valid URL: undefined`); restored, it skips
cleanly again. The guard is load-bearing.

Engine results land in `test-results/ladybird/results.json` +
`first-boot.png` when the suite runs against a real driver (macOS/Linux host
with the built alpha).

## Known gaps and risks

1. **Service workers absent** → offline shell and model cache out (above).
2. **Data channels unconfirmed** → the app's P2P sync is at risk; unmeasured
   here (needs two peers). Treat sync as unsupported on Ladybird until
   measured.
3. **SVG crash-sensitivity** → the graph view may crash the alpha; the suite
   records `ALPHA-UNSTABLE` when a session dies mid-check.
4. **Driver built from source** → the main adoption cost; no prebuilt Linux
   driver binaries documented [research].
5. **Alpha instability generally** → sessions can die mid-run; every check is
   classified individually so one crash does not mask app defects.

## Go / no-go recommendation

**Keep — as an opt-in experiment only.**

- No-go for: a required CI gate, a supported-browser promise, or replacing
  Chromium for e2e.
- The core local-first persistence (IndexedDB) is implemented on Ladybird and
  can be verified on real hardware via the suite; the offline shell contract
  fails without service workers, and P2P sync is unmeasured.
- Revisit adoption only when Ladybird ships service-worker support (or the
  offline contract is re-scoped) and the suite runs green against a stable
  alpha on both platforms.

## Falsifiable close criteria

- [x] `node scripts/ladybird/smoke.mjs` without env → one skip line, exit 0.
- [x] Bogus `LADYBIRD_DRIVER_URL` → `ALPHA-UNSTABLE` classified record, exit 1.
- [x] LESSON-041 inversion: skip guard broken → unset-env run exits 1; restored → exit 0.
- [x] `pnpm run lint && pnpm run typecheck && pnpm run typecheck:test && pnpm run test && pnpm run build` — zero warnings.
- [x] `./scripts/quality_gate.sh` green.
- [ ] Suite executed against a real Ladybird driver — needs a macOS/Linux
      host with the built alpha; impossible in this sandbox. Recorded as the
      open follow-up.
