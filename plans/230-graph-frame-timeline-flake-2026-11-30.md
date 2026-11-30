# Plan 230 — graph frame-timeline flake: 141.7 ms vs the 120 ms floor (2026-11-30)

**Source**: `e2e/graph-frame-timeline.spec.ts` (default 5k case),
ceilings in `e2e/helpers/graph-perf.ts`
(`PAN_P50_CEILING_MS = 120`, `ZOOM_P50_CEILING_MS = 120`).
**Background**: Plans 207 (harness), 210 (stall attribution), 211 (node-core
LOD); figures in `plans/perf-baselines.md`.

## What happened

During the session's final verification, the frame-timeline guard failed once
with pan p50 **141.7 ms against the 120 ms ceiling**, then passed clean on
rerun ("ALL CLEAN"). No code changed between the two runs — the signature of
a one-off flake, not a regression.

## Why this is recorded (not explained away)

- Plan 207 deliberately set the ceilings as **regression floors with ~2×
  headroom over baseline**, not the 30 fps product target (33.3 ms), precisely
  because no runner in this project has a GPU. A floor that flakes invites
  exactly the learned helplessness Plan 207 wanted to avoid.
- `plans/perf-baselines.md` already documents that the CI runner does **not**
  reproduce quiet-machine gains: the E2E job runs every project in parallel
  on a small runner, so the timeline can measure CPU contention rather than
  the app. A 141.7 ms pan p50 on a loaded runner is consistent with that
  known effect, but "consistent with" is not "proven to be".
- Run-to-run noise is quantified in the baselines (5k pan p50 33–75 ms
  across runner classes); 141.7 ms sits above that band, so it deserves one
  note, not a shrug.

## Falsifiable exit criteria

1. If the spec stays green on the next three consecutive CI runs of the
   `chromium` project, close this as a one-off with those run links appended
   below.
2. If it recurs, attribute before tuning (Plan 210 method): one run with the
   CDP trace / `longtask` observer to separate main-thread app work from
   runner contention. Only then decide between:
   - accepting a wider floor (documented in `perf-baselines.md`, with the
     DOM-shape guard in the spec as the real regression signal), or
   - treating it as a genuine perf regression and fixing the app.
3. Do **not** tighten the ceiling toward 33.3 ms here — that needs a
   GPU-backed runner (Plan 207, known gap).

## Evidence log

- [ ] Next three green `chromium` frame-timeline runs (links):
- [ ] Recurrence, if any (run link + trace summary):
