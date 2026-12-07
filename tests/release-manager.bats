#!/usr/bin/env bash
# tests/release-manager.bats — BATS tests for scripts/release-manager.sh
#
# Covers the hermetic surface the release workflows depend on: bump
# derivation from conventional commits, the pending state (a version on main
# with no tag), the batch-threshold eligibility rule, JSON output shape,
# `prepare` rewriting the root manifest, and fail-closed argument handling.
# Every test uses a throwaway git repository; nothing reads the network.

bats_require_minimum_version 1.5.0

setup() {
  export SCRIPT="$BATS_TEST_DIRNAME/../scripts/release-manager.sh"
  export WORK="$BATS_TEST_TMPDIR/repo"
  # `prepare` writes a manifest, so every invocation is pointed at the
  # throwaway checkout; the real tree is never touched.
  export RELEASE_ROOT="$WORK"
  mkdir -p "$WORK"
  git -C "$WORK" init -q
  git -C "$WORK" config user.email "test@example.com"
  git -C "$WORK" config user.name "Test"
  seed_version 0.2.0
  commit "chore: init"
}

seed_version() {
  printf '{"name":"do-knowledge-studio","version":"%s"}\n' "$1" > "$WORK/package.json"
}

commit() {
  git -C "$WORK" add -A
  git -C "$WORK" commit -qm "$1" --allow-empty
}

derive() {
  bash "$SCRIPT" next --ref HEAD --format json
}

@test "chore-only history derives no bump" {
  run derive
  [ "$status" -eq 0 ]
  [ "$(jq -r '.bump' <<<"$output")" = "none" ]
  [ "$(jq -r '.release_worthy' <<<"$output")" = "0" ]
}

@test "a fix derives a patch and counts as release-worthy" {
  commit "fix: repair the importer"
  run derive
  [ "$status" -eq 0 ]
  [ "$(jq -r '.bump' <<<"$output")" = "patch" ]
  [ "$(jq -r '.next' <<<"$output")" = "0.2.1" ]
  [ "$(jq -r '.release_worthy' <<<"$output")" = "1" ]
}

@test "a feat derives a minor at 0.x" {
  commit "feat(studio): add a surface"
  run derive
  [ "$(jq -r '.bump' <<<"$output")" = "minor" ]
  [ "$(jq -r '.next' <<<"$output")" = "0.3.0" ]
}

@test "a breaking change derives a minor at 0.x and sets the flag" {
  commit "feat!: drop the legacy export shape"
  run derive
  [ "$(jq -r '.bump' <<<"$output")" = "minor" ]
  [ "$(jq -r '.breaking' <<<"$output")" = "true" ]
}

@test "a BREAKING CHANGE footer counts as breaking" {
  printf 'fix: adjust worker\n\nBREAKING CHANGE: the queue key changed\n' > "$BATS_TEST_TMPDIR/msg"
  git -C "$WORK" commit -q --allow-empty -F "$BATS_TEST_TMPDIR/msg"
  run derive
  [ "$(jq -r '.breaking' <<<"$output")" = "true" ]
}

@test "a docs-only commit is not release-worthy" {
  commit "docs: explain the pipeline"
  run derive
  [ "$(jq -r '.bump' <<<"$output")" = "none" ]
  [ "$(jq -r '.release_worthy' <<<"$output")" = "0" ]
}

@test "a non-conventional subject derives a patch" {
  commit "update things"
  run derive
  [ "$(jq -r '.bump' <<<"$output")" = "patch" ]
  [ "$(jq -r '.nonconventional' <<<"$output")" = "true" ]
}

@test "a bumped version with no tag reports pending, not another bump" {
  git -C "$WORK" tag v0.2.0
  seed_version 0.3.0
  commit "chore(release): 0.3.0"
  run derive
  [ "$(jq -r '.bump' <<<"$output")" = "pending" ]
  [ "$(jq -r '.next' <<<"$output")" = "0.3.0" ]
  [ "$(jq -r '.basis' <<<"$output")" = "v0.2.0" ]
}

@test "the newest tag is chosen by version order, not string order" {
  # Both tags exist so the two orderings disagree: descending version order
  # puts v0.10.0 first, while a plain descending string sort puts v0.9.0 first
  # ("9" > "1"). The assertion therefore fails if `-v:refname` is dropped.
  git -C "$WORK" tag v0.9.0
  git -C "$WORK" tag v0.10.0
  seed_version 0.11.0
  commit "chore(release): 0.11.0"
  run derive
  [ "$(jq -r '.basis' <<<"$output")" = "v0.10.0" ]
  [ "$(jq -r '.bump' <<<"$output")" = "pending" ]
}

@test "eligible needs the batch threshold unless forced" {
  run bash "$SCRIPT" eligible 2 patch
  [ "$status" -eq 0 ]
  [ "$output" = "false" ]

  run bash "$SCRIPT" eligible 3 patch
  [ "$output" = "true" ]

  run bash "$SCRIPT" eligible 1 minor --force
  [ "$output" = "true" ]

  run bash "$SCRIPT" eligible 3 none
  [ "$output" = "false" ]

  run bash "$SCRIPT" eligible 3 pending
  [ "$output" = "false" ]
}

@test "eligible rejects a non-numeric count" {
  run bash "$SCRIPT" eligible not-a-number patch
  [ "$status" -ne 0 ]
}

@test "prepare rewrites the root package.json version" {
  run env RELEASE_ROOT="$WORK" bash "$SCRIPT" prepare 0.4.0
  [ "$status" -eq 0 ]
  [[ "$output" == *"prepared 0.4.0"* ]]
  [ "$(jq -r '.version' "$WORK/package.json")" = "0.4.0" ]
  [ "$(jq -r '.name' "$WORK/package.json")" = "do-knowledge-studio" ]
}

@test "prepare rejects a malformed version" {
  run env RELEASE_ROOT="$WORK" bash "$SCRIPT" prepare "0.4"
  [ "$status" -ne 0 ]
  [[ "$output" == *"not a MAJOR.MINOR.PATCH version"* ]]
  [ "$(jq -r '.version' "$WORK/package.json")" = "0.2.0" ]
}

@test "an unknown command fails closed" {
  run bash "$SCRIPT" publish
  [ "$status" -ne 0 ]
  [[ "$output" == *"unknown argument"* ]]
}

@test "the built-in self-test passes" {
  run bash "$SCRIPT" --self-test
  [ "$status" -eq 0 ]
  [[ "$output" == *"SELF-TEST PASS"* ]]
}
