# Plan 265 — Agent guard: PreToolUse denials must exit 2 (#1388) (2026-12-18)

**Source**: issue #1388 — `scripts/agent-guard.sh`'s `block()` exited 1 with a
reason on stderr, but the PreToolUse hook contract treats exit 2 as the only
blocking code; any other non-zero status is a non-blocking error. A synthetic
Write against `biome.json` printed DENIED yet the tool call proceeded, leaving
the AGENTS.md hard rules advisory.

## Evidence

- `block()` ended with `exit 1`, and the script header documented
  "exits 1 … to block, 0 to allow".
- `tests/agent-guard.bats` asserted only `[ "$status" -ne 0 ]`, so any
  non-zero code — a crash included — satisfied the suite.

## Fix

- `block()` exits **2**; the header now documents the three codes: `0` allow,
  `2` deny, `1` unexpected runtime failure.
- `set -Euo pipefail` plus an `ERR` trap: genuine runtime failures (missing
  commands, unreadable stdin) print "unexpected runtime failure" and exit
  `1`, so a crash is never mistaken for a policy denial.
- **Payload-driven paths may never reach that crash exit** (PR #1404 review
  and CI): the `TOOL` probe uses `grep -m 1` fed from a herestring (a payload
  padded with enough `tool_name` matches could otherwise SIGPIPE-kill `grep`
  into the trap, and a pipe-fed `-m 1` races its producer's exit code under
  `pipefail` — CI's SC2337) and `|| true` (under `pipefail` a no-match `grep`
  fails the pipeline and would fire the trap). A present-but-malformed
  `tool_name` therefore degrades to an empty `TOOL` and full content
  inspection — the pre-existing graceful behavior — instead of a fail-open
  crash.
- Allowed operations and the explicit `DKS_AGENT_GUARD_OFF=1` override still
  exit `0`.
- Bats assertions are exact now: `run --separate-stderr`, denials expect
  `-eq 2` with the reason on stderr and empty stdout, allows expect `-eq 0`
  with empty stderr, and two tests invoke the guard exactly as
  `.claude/settings.json` configures it (direct execution with synthetic
  JSON), not only via `bash <script>`.

## Verification (LESSON-041 fail-first)

- `bats tests/agent-guard.bats`: 16/16 green; `shellcheck -S style` clean.
- Regression proof: `block()` temporarily reverted to `exit 1` → the 8
  exact-code tests failed; restored → suite green again.
- Review-driven regressions pinned by tests: a malformed `tool_name` hiding a
  forbidden command must still block (it crashed open before the `|| true`
  fix), and the runtime-failure path must stay exit 1.
- CI: the quality gate installs bats and runs `bats tests/`
  (`scripts/lib/language-checks.sh`), so the configured-hook-command test and
  the exact `-eq 2` assertions gate every PR touching the script.

## Close criteria

- [x] Protected config edit and prohibited release command each return 2 with a reason on stderr (bats tests 1 and 3).
- [x] Ordinary edits, allowed checks and the explicit override return 0 (bats tests 9, 11–15).
- [x] The configured hook command runs with synthetic JSON in CI, and a change back to exit 1 fails the suite (regression run above).

## Outcome

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Blocking exit codes + exact Bats contract, fail-first verified | Done | `block()` exits 2, ERR-trapped runtime failures exit 1, header corrected; 16/16 bats green after a demonstrated exit-1 regression |
| 2 | PR #1404 review remediation | Done | P2: `TOOL` probe bounded with `grep -m 1` (SIGPIPE crash-bypass) and `|| true` (malformed `tool_name` crashed open under `pipefail` instead of degrading to content inspection); both pinned by new bats tests; declined: exit 2 from the `ERR` trap — issue #1388 requires runtime failures to stay distinct from policy denials, and only genuine infrastructure failures (unreadable stdin) can still reach that exit |
