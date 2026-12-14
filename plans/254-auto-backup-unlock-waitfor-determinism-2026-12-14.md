# Plan 254 — Auto-backup unlock spec's 1 s waitFor budget too tight under CI load (2026-12-14)

**Source**: follow-up (1) recorded in
[Plan 252](252-wave11-security-review-2026-12-13.md): `use-auto-backup.test.tsx`
("unlock archives restored records once", #1328) failed on CI runner
[run 49142869074](https://github.com/d-oit/do-knowledge-studio/actions/runs/49142869074)
while never reproducing locally — not in isolation, not on a full-suite rerun,
not on the final 3984-test `test:coverage` run.

**Classification**: test determinism defect (flaky budget), not a product
defect — the same unlock→archive chain underpins the at-rest security work in
Plans 251–253 and passed there.

## Evidence from the CI log

The runner's failing instance took **1459 ms** against the local ~50–140 ms,
and the failure is the testing-library default **1000 ms `waitFor` timeout**
at `use-auto-backup.test.tsx:247` (then-line numbering, pre-PR-1359; the
wait sits at ~:255 after the merge) with `fixtures.written` still empty
(`AssertionError: expected [] to have a length of 1 but got +0`), raised from
`waitFor`'s `checkCallback`. The write was slow, not absent: the test's total
runtime (1459 ms ≈ 1000 ms waitFor + ~460 ms setup/crypto) matches the
unlock→archive chain completing just after the budget expired.

## Why the budget is tight

After `unlockWorkspace(PASSPHRASE)` resolves, the session subscriber fires
`runOnce`, which awaits Web Locks (the test's serialized mock), real
fake-indexeddb storage access for the backup directory, and the runner's
archive write before `fixtures.written` grows. Under CI load each of those
macrotask hops slows multiplicatively; the default 1 s `waitFor` budget —
tuned for DOM settling, not for a crypto+storage chain — expires first.

## Fix

The unlock spec's post-unlock `waitFor` now uses an explicit, named
`ASYNC_CHAIN_WAIT_MS = 5_000` budget instead of the testing-library default,
documented as covering the Web Locks + cryptography + fake-indexeddb chain.
The budget stays far below any plausible CI-runner stall so a genuine hang
still fails fast; only the load-dependent completion window is absorbed.

## Evidence (LESSON-041 fail-first)

The 1 s default was shown to be the defect by simulating CI load: a scratch
1200 ms delay injected into the mocked `writeArchive` (the last hop of the
chain, calibrated to the runner's observed ~1.1–1.4 s completion) made the
unlock spec fail exactly like CI — at the default budget, `written` empty,
~1.38 s runtime, while all other specs stayed green. With the raised budget
and the same 1200 ms delay in place, the spec passed (write landed at
~1.2 s). The delay instrumentation was then removed; the committed diff
carries only the named constant and the explicit timeout. Final clean run:
6/6 green (~411 ms for the unlock spec).

## Outcome

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Triage the Plan 252 follow-up from the CI log | Done | Real CI failure located (run 49142869074): default 1000 ms `waitFor` timeout at `use-auto-backup.test.tsx:247` (then-line numbering) with the write completing ~1.1–1.4 s under load |
| 2 | Determinism pass on the budget, fail-first verified | Done | `ASYNC_CHAIN_WAIT_MS = 5_000` on the unlock spec's post-unlock `waitFor`; simulated-load fail→pass cycle recorded; 6/6 clean |
| 3 | Mandatory post-merge code review + remediation | Done | P2: all completion `waitFor`s on the shared runOnce chain moved onto `ASYNC_CHAIN_WAIT_MS` (they still ran on the default 1 s budget); P2: unlock spec given an explicit 15 s per-test timeout so the named budget is the binding constraint (Vitest's 5 s default test timeout otherwise capped it); P3: `:247` line citations marked as pre-merge numbering |

Closes follow-up (1) of Plan 252; follow-up (2) (`e2e/home.spec.ts:82`) was
closed by [Plan 253](253-resume-draft-wipe-strictmode-2026-12-14.md).
