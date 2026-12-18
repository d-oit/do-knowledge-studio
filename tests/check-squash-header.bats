#!/usr/bin/env bats
# tests/check-squash-header.bats — BATS tests for the projected squash-merge
# header check (Issue #1393). The script must validate the header GitHub's
# squash merge will create — the PR title plus the " (#N)" suffix — against
# the repository's commitlint.config.cjs, reading the title as data from the
# environment and failing closed on missing input.

bats_require_minimum_version 1.5.0

setup() {
  export SCRIPT="$BATS_TEST_DIRNAME/../scripts/check-squash-header.mjs"
  # The script reads commitlint.config.cjs from REPO_ROOT (default: the
  # checkout it lives in), so every case below runs against the real config.
  export REPO_ROOT="$BATS_TEST_DIRNAME/.."
}

# A conventional title whose projected header with PR number 3 (" (#3)", five
# characters) is exactly 120 + $1 characters long.
title_for_boundary() {
  printf 'fix: %s' "$(printf '%*s' "$((110 + $1))" '' | tr ' ' 'a')"
}

@test "rejects the replayed #1392 title whose squash header is 137 characters" {
  run env \
    PR_TITLE="fix(ai): provider response errors, tool limits, export version, editor dirty check, selection card a11y (plan 264 wave 4 batch A)" \
    PR_NUMBER=1392 \
    node "$SCRIPT"
  [ "$status" -eq 1 ]
  [[ "$output" == *"137/120 chars"* ]]
  [[ "$output" == *"header-max-length"* ]]
  [[ "$output" == *"(#1392)\""* ]]
}

@test "accepts a projected header of exactly 120 characters" {
  run env PR_TITLE="$(title_for_boundary 0)" PR_NUMBER=3 node "$SCRIPT"
  [ "$status" -eq 0 ]
  [[ "$output" == *"120/120 chars"* ]]
}

@test "rejects a projected header of 121 characters" {
  run env PR_TITLE="$(title_for_boundary 1)" PR_NUMBER=3 node "$SCRIPT"
  [ "$status" -eq 1 ]
  [[ "$output" == *"121/120 chars"* ]]
  [[ "$output" == *"header-max-length"* ]]
}

@test "a shortened title clears the check without a push" {
  # The check reads the live PR title, so editing the title re-runs it with
  # the shortened value — no push and no new commit is involved.
  run env \
    PR_TITLE="$(title_for_boundary 30)" \
    PR_NUMBER=3 \
    node "$SCRIPT"
  [ "$status" -eq 1 ]

  run env PR_TITLE="fix: shorten the over-long pull request title" PR_NUMBER=3 node "$SCRIPT"
  [ "$status" -eq 0 ]
}

@test "accepts a docs title" {
  run env PR_TITLE="docs: document the squash header projection check" PR_NUMBER=3 node "$SCRIPT"
  [ "$status" -eq 0 ]
  [[ "$output" == *"docs: document the squash header projection check (#3)"* ]]
}

@test "accepts a chore(release) automation title" {
  run env PR_TITLE="chore(release): 0.5.3" PR_NUMBER=3 node "$SCRIPT"
  [ "$status" -eq 0 ]
}

@test "rejects a non-conventional title on the projected header" {
  run env PR_TITLE="Bump vite from 5.1.0 to 5.1.2" PR_NUMBER=3 node "$SCRIPT"
  [ "$status" -eq 1 ]
  [[ "$output" == *"type-empty"* ]]
}

@test "still enforces the other commitlint rules on the projected header" {
  run env PR_TITLE="FIX: shouty type" PR_NUMBER=3 node "$SCRIPT"
  [ "$status" -eq 1 ]
  [[ "$output" == *"type-case"* ]]
}

@test "does not append the number when the title already ends with it" {
  # GitHub reuses a title that already ends with its own " (#N)"; appending
  # again would invent a 125-character header the merge will never create.
  local self_suffixed
  self_suffixed="$(title_for_boundary 0) (#3)"
  run env PR_TITLE="$self_suffixed" PR_NUMBER=3 node "$SCRIPT"
  [ "$status" -eq 0 ]
  [[ "$output" == *"120/120 chars"* ]]
}

@test "still appends the suffix for a different number in the title" {
  local other_suffixed
  other_suffixed="$(title_for_boundary 1) (#4)"
  run env PR_TITLE="$other_suffixed" PR_NUMBER=3 node "$SCRIPT"
  [ "$status" -eq 1 ]
  [[ "$output" == *"126/120 chars"* ]]
}

@test "fails closed when PR_TITLE is missing" {
  run env -u PR_TITLE PR_NUMBER=3 node "$SCRIPT"
  [ "$status" -eq 2 ]
  [[ "$output" == *"PR_TITLE is required"* ]]
}

@test "fails closed when PR_NUMBER is missing" {
  run env PR_TITLE="fix: something" node "$SCRIPT"
  [ "$status" -eq 2 ]
  [[ "$output" == *"PR_NUMBER is required"* ]]
}

@test "fails closed when PR_NUMBER is not a pull-request number" {
  run env PR_TITLE="fix: something" PR_NUMBER="not-a-number" node "$SCRIPT"
  [ "$status" -eq 2 ]
  [[ "$output" == *"must be a pull-request number"* ]]
}
