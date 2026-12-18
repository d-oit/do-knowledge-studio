#!/usr/bin/env bats
# tests/agent-guard.bats — PreToolUse payloads for scripts/agent-guard.sh
# (#1144). Since #1388 the assertions check the exact hook-contract codes:
# denials exit 2 (the only blocking code) with the reason on stderr, allowed
# operations exit 0, and unexpected runtime failures exit 1 so a crash is
# never mistaken for a policy denial. A regression back to exit 1 fails here.

bats_require_minimum_version 1.5.0

setup() {
  export GUARD="$BATS_TEST_DIRNAME/../scripts/agent-guard.sh"
}

guard() {
  # --separate-stderr: the hook surfaces stderr as the denial reason, so the
  # assertions must see exactly what Claude Code would show the agent.
  run --separate-stderr bash "$GUARD" <<<"$1"
}

@test "denies protected config edits with exit 2 and reason on stderr" {
  guard '{"tool_name":"Edit","tool_input":{"file_path":"biome.json"}}'
  [ "$status" -eq 2 ]
  [[ "$stderr" == *"agent-guard: DENIED"* ]]
  [[ "$stderr" == *"biome.json require"*"human approval"* ]]
  [[ "$stderr" == *"DKS_AGENT_GUARD_OFF=1"* ]]
  [ -z "$output" ]
}

@test "denies new eslint-disable suppressions with exit 2" {
  guard '{"tool_name":"Edit","tool_input":{"file_path":"src/a.ts","new_string":"// eslint-disable-next-line no-explicit-any"}}'
  [ "$status" -eq 2 ]
  [[ "$stderr" == *"DENIED"* ]]
  [[ "$stderr" == *"suppression"* ]]
}

@test "denies gh release create with exit 2" {
  guard '{"tool_name":"Bash","tool_input":{"command":"gh release create v1.2.3 --notes-file plans/notes.md"}}'
  [ "$status" -eq 2 ]
  [[ "$stderr" == *"DENIED"* ]]
  [[ "$stderr" == *"release"* ]]
}

@test "denies gh pr merge --admin with exit 2" {
  guard '{"tool_name":"Bash","tool_input":{"command":"gh pr merge 12 --squash --admin"}}'
  [ "$status" -eq 2 ]
  [[ "$stderr" == *"DENIED"* ]]
  [[ "$stderr" == *"--admin"* ]]
}

@test "denies pushing to main with exit 2" {
  guard '{"tool_name":"Bash","tool_input":{"command":"git push origin feat/x:main"}}'
  [ "$status" -eq 2 ]
  [[ "$stderr" == *"DENIED"* ]]
  [[ "$stderr" == *"main"* ]]
}

@test "denies npm installs with exit 2" {
  guard '{"tool_name":"Bash","tool_input":{"command":"npm install left-pad"}}'
  [ "$status" -eq 2 ]
  [[ "$stderr" == *"DENIED"* ]]
  [[ "$stderr" == *"npm"* ]]
}

@test "denies root tmp files with exit 2" {
  guard '{"tool_name":"Write","tool_input":{"file_path":"tmp-scratch.md"}}'
  [ "$status" -eq 2 ]
  [[ "$stderr" == *"DENIED"* ]]
  [[ "$stderr" == *"placement"* ]]
}

@test "configured hook invocation (direct exec) blocks with exit 2" {
  # .claude/settings.json registers the script directly, not via `bash`:
  # exercise exactly that command shape with a synthetic payload.
  [ -x "$GUARD" ]
  run --separate-stderr "$GUARD" <<<'{"tool_name":"Write","tool_input":{"file_path":"biome.json"}}'
  [ "$status" -eq 2 ]
  [[ "$stderr" == *"DENIED"* ]]
  [ -z "$output" ]
}

@test "configured hook invocation allows ordinary edits with exit 0" {
  run --separate-stderr "$GUARD" <<<'{"tool_name":"Edit","tool_input":{"file_path":"src/a.ts","new_string":"const x = 1"}}'
  [ "$status" -eq 0 ]
  [ -z "$stderr" ]
}

@test "unexpected runtime failure exits 1, not a denial code" {
  # Without cat/grep on PATH the guard cannot parse the payload: that is a
  # crash, not a policy decision, so it must exit 1 — not 2 and not 0.
  # /bin/bash is absolute: env resolves its argument through the new PATH.
  run --separate-stderr env PATH=/nonexistent /bin/bash "$GUARD" <<<'{"tool_name":"Bash","tool_input":{"command":"npm install left-pad"}}'
  [ "$status" -eq 1 ]
  [[ "$stderr" == *"unexpected runtime failure"* ]]
  [[ "$stderr" != *"DENIED"* ]]
}

@test "malformed tool_name degrades to content inspection instead of crashing open" {
  # A no-match grep under pipefail must not trip the ERR trap: the payload
  # below hides a forbidden command behind a malformed tool_name, and the
  # content rules must still catch it (PR #1404 review thread).
  guard '{"tool_name":null,"tool_input":{"command":"gh release create v9"}}'
  [ "$status" -eq 2 ]
  [[ "$stderr" == *"DENIED"* ]]
  [[ "$stderr" == *"release"* ]]
}

@test "allows reading biome.json" {
  guard '{"tool_name":"Read","tool_input":{"file_path":"biome.json"}}'
  [ "$status" -eq 0 ]
  [ -z "$stderr" ]
}

@test "allows normal gh pr merge" {
  guard '{"tool_name":"Bash","tool_input":{"command":"gh pr merge 12 --auto --squash --delete-branch"}}'
  [ "$status" -eq 0 ]
  [ -z "$stderr" ]
}

@test "allows pnpm installs" {
  guard '{"tool_name":"Bash","tool_input":{"command":"pnpm install"}}'
  [ "$status" -eq 0 ]
  [ -z "$stderr" ]
}

@test "allows nested plans files with tmp prefix" {
  guard '{"tool_name":"Write","tool_input":{"file_path":"plans/tmp-analysis.md"}}'
  [ "$status" -eq 0 ]
  [ -z "$stderr" ]
}

@test "human override bypasses the guard" {
  run --separate-stderr env DKS_AGENT_GUARD_OFF=1 bash "$GUARD" <<< '{"tool_name":"Bash","tool_input":{"command":"gh release create v9"}}'
  [ "$status" -eq 0 ]
  [[ "$stderr" == *"bypassed"* ]]
}
