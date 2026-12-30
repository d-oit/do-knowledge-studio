# Plan 293 — Deterministic answer/citation quality evaluation (#1462)

Status: **In review** — PR #1511 on `feat/1462-answer-citation-eval`.

## Goal

Deliver the issue #1462 acceptance criteria: a deterministic, offline,
credential-free answer/citation evaluation pipeline that detects unsupported
answers, source confusion, context omissions, and failure to abstain — separate
from the existing rank-only retrieval metrics.

## Delivered (PR #1511)

New module `src/lib/ai/eval/` plus a `pnpm eval:answers` script:

- `fixtures.ts` — versioned fixture domain (`FIXTURE_VERSION = 1.0.0`): required/
  forbidden evidence ids, a same-name distractor (`e-alpha-archive`), contradictory
  claims (verified + disputed), an untrusted-injection entity, and an
  insufficient-evidence case. Six labelled cases.
- `metrics.ts` — pure metrics modelling the three stages separately: retrieval
  inclusion (`requiredContextCoverage`), assembly/budget (`assemblyOmissions`), and
  response source usage (`citationCorrectness`, `unknownCitationRate`,
  `forbiddenCitationCount`, `abstentionCorrectness`). Explicit denominator/
  empty-set semantics (empty required set scores 0, matching `recallAtK`).
- `scripted-provider.ts` — deterministic provider emitting good / wrong-source /
  unsupported / abstain / injection answers with structured citations. Pure
  function of (case, included context, corpus); no network, no credentials.
- `harness.ts` — end-to-end: BM25 retrieve → budget-truncate → scripted answer →
  validate citations against the approved mapping → metrics; plus `renderReport`.
- `harness.test.ts` — 19 tests: fixture integrity, metric denominator/empty-set
  unit tests, end-to-end case assertions, fail-first guards.
- `package.json` — `eval:answers` runs the harness offline via vitest (the repo's
  established eval pattern; scripts are plain `.mjs` and cannot import TS, and
  `tsx` is not a direct dependency).

## Verification evidence

- `pnpm run eval:answers` — 19/19 offline, no credentials, no `dks` server.
- Fail-first (LESSON-041): mutating `citationCorrectness` to always return 1 made
  exactly 4 tests fail (metric unit test + wrong-source + unsupported + injection);
  restored → 19/19 pass.
- `case-omission` proves a retrieved-but-budget-excluded required id is reported as
  an assembly omission (`omissions=[e-budget]`) with `citationCorrectness=1.0` — not
  a citation failure.
- `npx eslint src/lib/ai/eval/` clean (0 warnings); `pnpm run typecheck:test` exit 0.
- `npx vitest run src/lib/ai/ src/lib/search/` — 460 passed, 3 skipped; existing
  lexical/semantic/fused retrieval evals unchanged (21 passed, 3 skipped).
- All non-test files ≤ 212 LOC (500 hard rule).

## Boundary

This is regression detection for context and source behavior, not a factual-truth
oracle. No LLM judging, no live-network dependency, no universal AI score. The
scripted provider is deterministic, so the harness measures the metrics and the
validation mapping — not uncontrolled model quality. Baseline numbers are the
current fixture measurements; any later improvement claim must name the fixture
revision and configuration it was measured against.

## Close criteria

- [ ] PR #1511 fresh CI/Codacy green, mandatory post-CI review complete, zero
  unresolved threads, then squash-merge without `--admin`.
- [ ] On merge, move this plan to Completed and cite the squash SHA.
- [ ] Issue #1462 closed with the delivery summary.
