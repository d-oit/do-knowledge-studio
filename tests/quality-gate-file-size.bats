#!/usr/bin/env bats
# tests/quality-gate-file-size.bats — the quality gate must actually invoke
# scripts/check-file-size.mjs (Plan 237 Wave 3).
#
# LESSON-046: a check that cannot fail is worse than none. The checker's own
# traversal is covered by tests/check-file-size.bats; these tests pin the
# wiring — an oversized source file must fail the gate, a packages/-only
# change must reach the check, and docs-only changes must not run it.

bats_require_minimum_version 1.5.0

setup() {
  export SCRIPT="$BATS_TEST_DIRNAME/../scripts/quality_gate.sh"
  export LIB_DIR="$BATS_TEST_DIRNAME/../scripts/lib"
}

# Build a repository with the gate script, the file-size checker and its
# read-text library, stub validators, and one base commit on `trunk`. Stubs
# keep the always-on validators from reaching into the real checkout, and the
# fixture has no package.json, so no language checks are detected or run.
make_repo() {
  local dir="$1"

  mkdir -p "$dir/scripts/lib" "$dir/src" "$dir/packages/dks-core/src" \
    "$dir/plans" "$dir/tests"
  cp "$SCRIPT" "$dir/scripts/quality_gate.sh"
  cp "$LIB_DIR/lint_cache.sh" "$dir/scripts/lib/lint_cache.sh"
  cp "$LIB_DIR/language-checks.sh" "$dir/scripts/lib/language-checks.sh"
  cp "$BATS_TEST_DIRNAME/../scripts/check-file-size.mjs" "$dir/scripts/check-file-size.mjs"
  cp "$LIB_DIR/read-text.mjs" "$dir/scripts/lib/read-text.mjs"
  cp "$BATS_TEST_DIRNAME/../markdownlint.toml" "$dir/markdownlint.toml"
  for stub in validate-git-hooks validate-skills validate-links \
    validate-github-actions-shas validate-package-manager; do
    printf '#!/usr/bin/env bash\nexit 0\n' >"$dir/scripts/$stub.sh"
    chmod +x "$dir/scripts/$stub.sh"
  done

  (
    cd "$dir" || exit 1
    git init -q -b trunk .
    git config user.email "quality-gate-test@example.com"
    git config user.name "Quality Gate Test"
    git config commit.gpgsign false
    printf 'export const base = 1\n' >src/base.ts
    git add -A
    git commit -qm "base commit"
  )
}

# Run the gate inside a prepared repository, with extra env assignments.
run_gate() {
  local dir="$1"
  shift
  run env SKIP_TESTS=true "$@" bash "$dir/scripts/quality_gate.sh" --changed
}

@test "an oversized src file fails the gate — the check is wired, not inert" {
  local repo="$BATS_TEST_TMPDIR/repo"
  make_repo "$repo"
  (
    cd "$repo" || exit 1
    git checkout -q -b feature
    awk 'BEGIN { for (i = 0; i < 501; i++) print "const value = " i }' >src/oversized.ts
    git add -A
    git commit -qm "feat: add oversized file"
  )

  run_gate "$repo" QUALITY_GATE_BASE_REF=trunk
  [ "$status" -eq 2 ]
  [[ "$output" == *"Checking source file sizes"* ]]
  [[ "$output" == *"src/oversized.ts"* ]]
  # The failure must come from the file-size gate itself, not a side check.
  [[ "$output" != *"✗ pnpm"* ]]
}

@test "a packages/-only change still reaches the file-size check" {
  local repo="$BATS_TEST_TMPDIR/repo"
  make_repo "$repo"
  (
    cd "$repo" || exit 1
    git checkout -q -b feature
    awk 'BEGIN { for (i = 0; i < 501; i++) print "const value = " i }' \
      >packages/dks-core/src/oversized.ts
    git add -A
    git commit -qm "feat: oversized shared-core file"
  )

  run_gate "$repo" QUALITY_GATE_BASE_REF=trunk
  [ "$status" -eq 2 ]
  [[ "$output" == *"Checking source file sizes"* ]]
  [[ "$output" == *"packages/dks-core/src/oversized.ts"* ]]
}

@test "a docs-only change does not run the file-size check" {
  local repo="$BATS_TEST_TMPDIR/repo"
  make_repo "$repo"
  (
    cd "$repo" || exit 1
    git checkout -q -b feature
    printf '# Plan\n\nBody.\n' >plans/note.md
    git add -A
    git commit -qm "docs: trailing note"
  )

  run_gate "$repo" QUALITY_GATE_BASE_REF=trunk
  [ "$status" -eq 0 ]
  [[ "$output" != *"Checking source file sizes"* ]]
}
