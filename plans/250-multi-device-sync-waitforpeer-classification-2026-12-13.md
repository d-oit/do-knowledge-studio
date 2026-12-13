# Plan 250 — `multi-device-sync` `waitForPeer` timeout: classification + signaling precondition guard (2026-12-13)

**Source**: GOAL.md open-work item 6 (filed by Plan 236): the core sync
exchange spec times out waiting for "Peers connected" (`waitForPeer`, 45 s)
with a fresh Playwright-spawned signaling server; Plan 235's follow-up
disproved cross-talk.
**Goal**: classify the failure with a reproduction attempt, and harden the
suite so the next occurrence is diagnosable in seconds instead of a 45 s
per-`waitForPeer` mystery.

## Stage 1 — Reproduction and classification

Environment: clean container, fresh `pnpm exec playwright test
e2e/multi-device-sync.spec.ts` (Playwright spawns the signaling server on
:4444 and the dev server with `NEXT_PUBLIC_YJS_SIGNALING_SERVERS=ws://127.0.0.1:4444`).

1. Isolated rerun: **15 skipped / 1 passed** — the ICE-gathering probe skips
   every data-channel test in this container (zero candidates), so
   `waitForPeer` never runs here. Same skip pattern as the current CI E2E
   runs (checked run 49099346690: only the wrong-password test runs there).
2. Scratch two-page probe (both origins, shared password, local signaling):
   **both badges show "Peers connected" within 3 s** — without any ICE.
   y-webrtc's source explains why: a signaling `announce` adds the peer to
   `webrtcConns` and emits `peers` *before* any RTCPeerConnection opens
   (`y-webrtc.js`, `execMessage` → `emitPeerChange`).

**Classification: not an app defect in a clean environment.** The
join → password → announce → `peers` event → badge chain works end to end.
The recorded timeouts match an environment where the two pages never share a
signaling endpoint. The most plausible cause: Playwright's
`reuseExistingServer: !process.env.CI` adopted a stale dev server on :3000
that was started without `NEXT_PUBLIC_YJS_SIGNALING_SERVERS`, so the app kept
pointing at the default public endpoint (`wss://y-webrtc-eu.fly.dev`) while
the freshly spawned local server sat idle — or the public endpoint was
unreachable from that machine. Both are invisible to `waitForPeer`, which
just times out.

## Stage 2 — Harness guard

`e2e/helpers/sync.ts` gains `probeSignalingExchange(browser)`: two throwaway
pages on the suite's two origins join a probe room with the same password and
must both show "Peers connected" within 15 s. Because the badge lights from
the announce alone, this works without ICE and tests exactly the
precondition every `waitForPeer` depends on. `multi-device-sync.spec.ts`'s
`beforeAll` runs it after the ICE probe; the three exchange/stress tests skip
with `SIGNALING_UNREACHABLE_SKIP_REASON` (naming the stale-adopted-server and
dead-spawn causes) when it fails.

## Stage 3 — Verification (LESSON-041)

- Clean config: probe returns **true** (10.1 s standalone run), suite green
  (1 passed / 3 skipped, unchanged skip pattern).
- Sabotaged config (`NEXT_PUBLIC_YJS_SIGNALING_SERVERS=ws://127.0.0.1:4999`,
  nothing listening): probe returns **false** (25.6 s standalone run) and the
  full spec run skips the exchange tests with the new precondition.
- Scratch files removed; `playwright.config.ts` restored (`git checkout`).

## Post-merge confirmation (2026-12-13, Plan 251)

The exact recorded failure path was re-run after #1351 merged (seeded
devices, password joins, both `waitForPeer`s, then the leave/rejoin path,
ICE gate bypassed): `waitForPeer` completed in 35 ms and the rejoin path
passed — the classification is confirmed at the exact wait that failed.

## Falsifiable exit criteria

- [x] Clean isolated run of `e2e/multi-device-sync.spec.ts` exits 0 with the
      same skip pattern as before (no new failures).
- [x] Sabotaged-signaling run makes `probeSignalingExchange` return false
      (watched fail), clean run returns true.
- [x] `pnpm run typecheck:e2e` and `pnpm run lint` green.
- [x] GOAL.md item 6 moved to the resolved section with this classification.
