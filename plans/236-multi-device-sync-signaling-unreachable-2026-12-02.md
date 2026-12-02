# Plan 236 — Multi-device sync `waitForPeer` signaling-unreachable (local-only, needs isolated rerun)

**Source**: Plan 235 closure run + isolated rerun (2026-12-02). Failing spec:
`e2e/multi-device-sync.spec.ts` → `exchanges creates, updates, deletes, reloads,
and offline tombstones across origins` (chromium). `waitForPeer` times out after
45s (`Peers connected` never visible).

## Evidence (not hypothesis)

- Trace `test-results/multi-device-sync-independ-f823f-e-tombstones-across-origins-chromium/error-context.md`:
  - `Room active`, `Leave` visible (join itself succeeded).
  - Diagnostics: `Signaling: Unreachable`, `Peers discovered: 0 peers`,
    `ICE state: Not negotiated yet`, plus `The signaling server could not be reached.`
  - So the timeout is downstream of signaling, not of ICE/NAT.
- `playwright.config.ts` spawns `node node_modules/y-webrtc/bin/server.js`
  (HTTP `okay` + WS upgrade, `PORT=4444`) and passes
  `NEXT_PUBLIC_YJS_SIGNALING_SERVERS=ws://127.0.0.1:4444` to the app server —
  but only when Playwright spawns the app server. With
  `reuseExistingServer: true` (local non-CI), a pre-existing dev server is
  adopted with whatever env it started with.
- `src/lib/sync/discovery.ts`: `ws://` is accepted only for loopback hosts
  (`localhost`, `127.0.0.1`, `[::1]`), otherwise rejected; the validated list is
  snapshotted at module import (`SIGNALING_SERVERS`), i.e. at dev-server start.
- Plan 235's isolated rerun killed the orphaned `y-webrtc/bin/server.js`
  (PID 1498799, this repo's own earlier E2E run) and confirmed port 4444 free,
  then reran only the spec — but did **not** restart the dev server on `:3000`.
  A stale dev server started without the signaling env would serve the default
  public `wss://y-webrtc-eu.fly.dev`, matching the observed `Unreachable`.
- PR CI (`--project=chromium`) passes E2E on the same heads, so this has never
  been observed with two freshly spawned servers.

## Blast radius

Test-only investigation. No app change until the rerun proves a real defect.
Depth: reproduce → evaluate. No shadow/canary (no app change yet).

## Falsifiable repro (exit criterion)

1. Kill everything on both ports: `fuser -k 3000/tcp 4444/tcp` (or equivalent),
   confirm both free.
2. `rm -rf test-results/multi-device-sync-clean-*`.
3. Run with no reusable servers:
   `CI=1 pnpm exec playwright test e2e/multi-device-sync.spec.ts --project=chromium`
   (`CI=1` forces `reuseExistingServer: false` for both webServers).
4. Exit criteria:
   - **Pass** → the failure was a stale-server environment issue. Close this
     plan; consider a 5-line hardening (log effective `SIGNALING_SERVERS` host
     in the diagnostics panel, or fail `joinSyncRoom` fast with
     `signaling hosts: …` when `signalingReachable` is false after Join).
   - **Fail with `Signaling: Unreachable`** → real defect: capture the new
     error-context + signaling server stdout (`Signaling server running on
     localhost: 4444` present?), then open a fix plan against `discovery.ts` /
     `doc.ts` provider wiring.

## Non-goals

- No TURN relay work (ICE never started; candidate type `Not negotiated yet`).
- No spec timeout bumps (45s is already generous; masking a dead signal helps nothing).
- No changes to `y-webrtc/bin/server.js` (vendored).

## Resolution (2026-12-02)

- **CLOSED as environmental.** Clean isolated rerun on `triage-236-237-sync-atrest-1202`
  (killed `:3000`, confirmed `:4444` free, `CI=1 pnpm exec playwright test
  e2e/multi-device-sync.spec.ts --project=chromium` so Playwright spawned both
  servers fresh): **3 passed, 1 skipped** (`E2E_EXIT:0`), including the previously
  failing `exchanges creates, updates, deletes, reloads, and offline tombstones`
  (15.5s). No `Signaling: Unreachable`.
- Root cause confirmed: stale dev server on `:3000` without
  `NEXT_PUBLIC_YJS_SIGNALING_SERVERS=ws://127.0.0.1:4444` (adopted via
  `reuseExistingServer: true`), serving default `wss://y-webrtc-eu.fly.dev`.
- Optional hardening left open (not done here): log effective signaling host in
  diagnostics, or fail `joinSyncRoom` fast when `signalingReachable` is false.
