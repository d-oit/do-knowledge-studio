---
name: e2e-environment-hygiene
description: "Diagnose the E2E environment before trusting a Playwright run: installed browsers, orphaned servers on shared ports, wedged processes, isolated reruns separating real defects from cross-talk. Trigger on 'E2E failed', 'flaky', 'port in use', 'sync spec timeout'."
category: quality
version: 1.0.0
compatibility: Repository-specific to do-knowledge-studio (Playwright + Next.js dev server + y-webrtc signaling). Needs process inspection (ps, lsof) and the ability to kill only processes you can attribute.
---

# E2E Environment Hygiene

> The rule: **a Playwright failure is a signal about the environment until the
> environment is proven clean.** A suite that fails because a browser was
> never installed, a wedged dev server holds the port, or another worktree's
> signaling server owns 4444 looks identical in the report to a real defect.

This skill distills LESSON-064 (the quality gate launched browsers it never
installed; a cold cache failed every E2E spec in 2 ms) and Plan 235's closure
runs: a dev server wedged on :3000 with zero CPU, an orphaned
`y-webrtc/bin/server.js` from this repo's own earlier run holding 4444 with a
6-hour elapsed time, and a sync failure initially blamed on cross-talk.

## Pre-flight (before the first run of a session)

1. **Browsers installed?** `pnpm exec playwright install` (or check
   `~/.cache/ms-playwright`). A 2 ms failure per spec is not a test result;
   it is a missing binary. A cold cache must be fixed, not debugged.
2. **Ports free?** Check the ports this repo's runs share:
   - `:3000` \u2014 the Next.js dev server (`next dev -p 3000`). A leftover server
     from an earlier run keeps serving a stale build; a zero-CPU process
     holding the port is a wedge, not a service.
   - `:4444` \u2014 the default y-webrtc signaling server that Playwright spawns
     for `multi-device-sync`. Any other holder (including an orphaned
     `y-webrtc/bin/server.js` from a prior run, PPID 1) causes cross-talk.
3. **Attribute before you kill.** `ps -o pid,ppid,etime,cmd -p <pid>` and
   `lsof -i :<port>` (or `ss -ltnp`). Kill only processes you can attribute to
   this repo's own earlier runs. Never kill a server you cannot identify.
4. **Fresh server per full run.** If a prior session's server may be wedged,
   stop it and let Playwright (or the run script) start a fresh one.

## Diagnosing a failure

Classify in this order:

1. **Environment** \u2014 missing browser, port conflict, unreachable dev server,
   stale build. Fix the environment and rerun; the test told you nothing.
2. **Flake** \u2014 passed on retry, or passes in isolation. Record it as flaky
   with the spec name; do not file a defect from a flake alone.
3. **Real defect** \u2014 fails in isolation with a fresh server and an
   attributable timeout/assertion error. Only now file the follow-up.

### The isolated rerun rule

Before filing a defect when any shared resource was in play (signaling
server, dev server, another worktree's run), rerun the single spec in
isolation:

```bash
pnpm exec playwright test e2e/multi-device-sync.spec.ts
```

Plan 235 proves why: a cross-worktree/interference theory for a sync failure
was **disproved** by the isolated rerun \u2014 the port holder was this repo's own
orphaned signaling server, and after it was killed the spec still failed with
a fresh server. Real defect, not cross-talk. The reverse also happens: kill
the orphan and the failure disappears \u2014 that one was the environment.

### Read the trace, name the wait

A timeout is not evidence until you know what it was waiting for. Read the
Playwright trace/artifact directory named in the output (e.g.
`test-results/multi-device-sync-independ-...`) and record the exact wait that
expired ("Peers connected" not visible in 45 s inside `waitForPeer`), not
"sometimes times out".

## Reporting

- State the classification: environment / flake / real defect \u2014 with the
  command that distinguishes them.
- Name pre-existing failures separately from ones your change could have
  caused, with the evidence (same failure on main, same failure before your
  change, or a shared-resource attribution).
- A full-suite run with failures needs an explicit disposition per failure
  before any "green" claim: fixed, filed (with the plan record), or pre-
  existing (with the prior plan that recorded it).

## Anti-patterns

- ❌ Debugging test internals before checking that the browsers are installed
- ❌ Filing a sync/flake defect without an isolated rerun and a freed port
- ❌ `kill -9` on an unidentified PID that owns a port you want
- ❌ "Pre-existing, unrelated" without naming where it was recorded

## Related

- `test-runner` \u2014 running suites and reading failures
- `verify-before-asserting` \u2014 a documented finding is a hypothesis until a
  command proves it (LESSON-055)
- `pwa-offline-sync` \u2014 the service-worker surface the offline specs drive
- `agents-docs/LESSONS.md` \u2014 LESSON-064
