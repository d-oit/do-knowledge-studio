# Plan 251 — WebKit `lock-survives-reload` disposition on current `main` (2026-12-13)

**Source**: GOAL.md open-work item 7 (first half): the at-rest
`lock-survives-reload` spec failed under the `mobile`/`tablet` (WebKit)
projects in the Plan 235/214 full runs. No tracked issue.
**Goal**: re-check the recorded failures against current `main` in clean
conditions and record a falsifiable disposition, so the item either closes or
carries a reproduction.

## Stage 1 — Local WebKit evidence (clean container, webkit-2388)

| Run | Command | Result |
| --- | --- | --- |
| mobile, default workers | `playwright test e2e/at-rest-encryption.spec.ts --project=mobile` | 5/5 passed (1.4 m), incl. `lock survives a reload` (12.0 s) |
| tablet, isolated | `… --project=tablet` (single test) | passed (13.2 s) |
| tablet, serial | `… --project=tablet --workers=1` | 5/5 passed (1.2 m) |
| tablet, default | `… --project=tablet` | 5/5 passed (1.0 m) |
| tablet, both specs | `… e2e/at-rest-encryption.spec.ts e2e/at-rest-encryption-durability.spec.ts --project=tablet` | 9/9 passed (durability 2.2 m concurrent) |

CI corroboration: the E2E job runs these specs on the `chromium` project only
(run 49099346690 log: no mobile/tablet at-rest lines), so local WebKit runs
are the only direct evidence, and they are green.

## Stage 2 — One reproduction attempt, attributed as self-inflicted cross-talk

The first two-spec tablet attempt appeared to fail (three 30 s timeouts, then
wedged workers). Attribution: the run overlapped an earlier tablet attempt
whose processes survived a shell timeout — two concurrent Playwright runs with
adopted servers and 55 leftover processes. After cleanup (`pkill`, orphaned
`y-webrtc/bin/server.js` on :4444 killed per attribution), the identical
invocation passed 9/9. This is the e2e-environment-hygiene lesson applied to
my own runs: classify the environment before the defect.

## Stage 3 — Disposition

- **Test-failure half of item 7: closed as not-reproducing on current
  `main`.** The recorded failures date from Plan 214 (2026-11-13) and Plan 235
  (2026-12-02); `main` has since landed #1344/#1345 (the second `role="note"`
  on Settings and its locator fix) and the #1346 storage work. Should a full
  run fail these specs again, classify against the same head with an isolated
  per-spec rerun before filing.
- **Wave-11 independent security review (Plan 214) stays open** — it is a
  review task, not a test failure, and needs its own plan.

## Post-merge amendment to Plan 250

The exact recorded `waitForPeer` failure path was re-run after #1351 merged
(seed + password joins + both `waitForPeer`s + the leave/rejoin path, ICE gate
bypassed): `waitForPeer` completed in **35 ms** and the rejoin path passed.
The plan 250 classification (environment, not app defect) is confirmed at the
exact wait that failed. Scratch spec deleted; tree clean at `fc61fabe`.

## Falsifiable exit criteria

- [x] WebKit mobile + tablet runs of the at-rest specs pass on current `main`
      (commands and results in Stage 1).
- [x] The one failed attempt is attributed to run overlap, with the cleanup
      commands recorded.
- [x] GOAL.md item 7 narrowed to the wave-11 review only.
