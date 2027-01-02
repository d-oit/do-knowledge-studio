# Plan 303 — Static-analysis hotspots need a local guard (Codacy, LESSON-071)

**Status**: In progress — PR open
**Trigger**: PR #1516 (#1493) paid four CI round trips for static-analysis findings that had already been written down as prose in `agents-docs/GIT-WORKFLOW.md`.
**Lesson**: LESSON-071

## What went wrong

| Round | Finding | Where it was caught | Cost |
| --- | --- | --- | --- |
| 1 | Two `Generic Object Injection Sink` (computed header keys), one void-expression arrow shorthand | Codacy, post-push | commit gate + ~10 min CI |
| 2 | Exception text reflected into a response body | CodeQL, post-push | same |
| 3 | `Semgrep … node-ssrf` on the proxy's `fetch` | Codacy, post-push | same, and it could not be suppressed |
| 4 | Proxy rewrite regressions (`content-encoding` dropped; `http.request` rejecting a header array) | The e2e spec — which needs a production build and a browser | two manual runs plus a port conflict |

Three distinct root causes:

1. **Prose, not a check.** The Codacy playbook table lists these patterns and
   their fixes, but nothing fails locally, and `pnpm lint` does not load the
   ESLint8/Opengrep engines Codacy runs.
2. **No suppression available at the time.** Reads on the PR succeeded while
   `pull-request --ignore-issue` and both `--reanalyze` forms 404'd. A
   write-scoped token later showed the bulk sweep answering normally while
   `--reanalyze` still 404s — so the endpoint, not just the token, matters.
   Either way the finding that is false *by construction* had to become a code
   change, and that is what the fixture carried.
3. **No fast test of the fixture.** Its only consumer needs `next build`,
   `next start` and a browser, so a mechanics change could not be validated in
   seconds.

## What this plan delivers

- **`scripts/check-static-analysis-hotspots.mjs`** — three narrow detectors,
  each matching the exact shape a real PR was flagged on:
  | Rule | Shape | Fix it points at |
  | --- | --- | --- |
  | `void-arrow-shorthand` | `=> (cond ? reject(e) : resolve())` | braced body with explicit settle calls |
  | `wire-derived-object-key` | `bag[name] = …` where `name` is an `Object.entries` loop variable | `Object.fromEntries`, `Headers.set`, or Node's flat name/value list |
  | `request-url-to-http-client` | `fetch(\`${BASE}${url.pathname}\`)` | constant `hostname`/`port` + `path` |
- **`--self-test`** — each detector must flag its own sample and ignore a benign
  one. It runs in the gate *before* the scan, so a regex that silently stops
  matching fails the build instead of passing everything (LESSON-046/047).
- **Changed-lines scope** (`git diff <base>` of the working tree, not
  `base...HEAD`), mirroring Codacy's "new issues" semantics. The first version
  compared commits and reported a clean tree with three planted defects staged —
  a vacuous check; it now covers staged changes, which is what pre-commit sees.
- **Wiring**: `scripts/lib/language-checks.sh` runs self-test then scan, so the
  pre-commit hook and the CI Quality Gate both cover it without a second
  configuration.
- **Documentation**: `agents-docs/GIT-WORKFLOW.md` links the executable check
  from the prose table; LESSON-071 records the credential diagnosis and the
  process change.

## Evidence

- **Fail-first**: a probe file containing all three shapes
  (`src/lib/tmp-hotspot-probe/probe.ts`, staged then removed) made the scan exit
  `1` with one finding per rule at the right line; removing it returned `0`
  (`✓ No static-analysis hotspots in changed lines against origin/main`).
- **Self-test fails when a detector is broken**: the first walkthrough showed
  three self-test failures (rules 1 and 2 did not match their own samples),
  which is how the arrow regex was found to be too broad and the multi-line
  sample handling wrong. Both fixed; `✓ Hotspot detectors self-test passed (3 rules)`.
- `bash -n scripts/lib/language-checks.sh` clean; `node scripts/check-doc-consistency.mjs`
  green (LESSON-071 is in both `LESSONS.md` and `lessons.jsonl`).

## Known backlog (not fixed here)

`--all` reports **5 pre-existing** `wire-derived-object-key` instances:
`src/lib/logging/logger.ts:146`, `src/lib/studio/custom-types.ts:175`,
`src/lib/sync/causality.ts:66,69`, `src/lib/sync/tombstones.ts:161`.

They are real instances of the shape Codacy flags (key from `Object.entries`,
written with a computed key), and none of them is *new*, so the gate does not
block them. Two are credential/clock maps where the `Record` write is the
natural idiom, so fixing them is a judgement call per site rather than a sweep:
`logger.ts` and `custom-types.ts` can move to `Object.fromEntries`, while
`causality.ts`/`tombstones.ts` are accumulating counters in a hot path where a
`Map` would be the honest structure. Filed as F1 so the next change in those
files pays the cost knowingly.

## Follow-ups

- **F1** — Clear the 5 pre-existing `wire-derived-object-key` instances listed
  above, then switch the gate's `--all` mode into a second gate step so the
  backlog cannot regrow.
- **F2** — A Codacy **write-scoped account token** (`CODACY_API_TOKEN`) for the
  agent environment, so a genuine false positive can be suppressed instead of
  restructured. Until then, use UI triage or an approved `.codacy.yml` entry.
- **F3** — A fast node test for the deploy fixture (stub upstream, no browser),
  so a mechanics change is verified in a second rather than through the
  production-build e2e path.
