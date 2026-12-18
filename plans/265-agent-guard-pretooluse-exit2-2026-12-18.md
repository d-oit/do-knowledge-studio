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
- `set -Euo pipefail` plus an `ERR` trap: runtime failures (missing commands,
  unreadable stdin) print "unexpected runtime failure" and exit `1`, so a
  crash is never mistaken for a policy denial. (A no-match `grep` inside the
  `TOOL` probe pipeline is a non-last pipeline command and cannot trigger the
  trap; a present-but-malformed `tool_name` deliberately lands on the same
  exit 1.)
- Allowed operations and the explicit `DKS_AGENT_GUARD_OFF=1` override still
  exit `0`.
- Bats assertions are exact now: `run --separate-stderr`, denials expect
  `-eq 2` with the reason on stderr and empty stdout, allows expect `-eq 0`
  with empty stderr, and two tests invoke the guard exactly as
  `.claude/settings.json` configures it (direct execution with synthetic
  JSON), not only via `bash <script>`.

## Verification (LESSON-041 fail-first)

- `bats tests/agent-guard.bats`: 15/15 green; `shellcheck -S style` clean.
- Regression proof: `block()` temporarily reverted to `exit 1` → the 8
  exact-code tests failed; restored → suite green again.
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
| 1 | Blocking exit codes + exact Bats contract, fail-first verified | Done | `block()` exits 2, ERR-trapped runtime failures exit 1, header corrected; 15/15 bats green after a demonstrated exit-1 regression |
