#!/usr/bin/env bats
# TEMPORARY diagnostic — prints gate status/output for the oversized fixture.
bats_require_minimum_version 1.5.0

setup() {
  export SCRIPT="$BATS_TEST_DIRNAME/../scripts/quality_gate.sh"
  export LIB_DIR="$BATS_TEST_DIRNAME/../scripts/lib"
}

make_repo() {
  local dir="$1"
  mkdir -p "$dir/scripts/lib" "$dir/src" "$dir/packages/dks-core/src" "$dir/plans" "$dir/tests"
  cp "$SCRIPT" "$dir/scripts/quality_gate.sh"
  cp "$LIB_DIR/lint_cache.sh" "$dir/scripts/lib/lint_cache.sh"
  cp "$LIB_DIR/language-checks.sh" "$dir/scripts/lib/language-checks.sh"
  cp "$BATS_TEST_DIRNAME/../scripts/check-file-size.mjs" "$dir/scripts/check-file-size.mjs"
  cp "$LIB_DIR/read-text.mjs" "$dir/scripts/lib/read-text.mjs"
  cp "$BATS_TEST_DIRNAME/../markdownlint.toml" "$dir/markdownlint.toml"
  for stub in validate-git-hooks validate-skills validate-links validate-github-actions-shas validate-package-manager; do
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

@test "diagnose oversized fixture gate run" {
  local repo="$BATS_TEST_TMPDIR/repo"
  make_repo "$repo"
  (
    cd "$repo" || exit 1
    git checkout -q -b feature
    awk 'BEGIN { for (i = 0; i < 501; i++) print "const value = " i }' >src/oversized.ts
    git add -A
    git commit -qm "feat: add oversized file"
  )
  run env SKIP_TESTS=true QUALITY_GATE_BASE_REF=trunk bash "$repo/scripts/quality_gate.sh" --changed
  echo "STATUS=$status"
  echo "-----OUTPUT-BEGIN-----"
  echo "$output"
  echo "-----OUTPUT-END-----"
  [ "$status" -eq 2 ]
}
