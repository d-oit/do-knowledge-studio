#!/usr/bin/env bash
# tests/harness-runner.bats — BATS tests for scripts/harness.sh
#
# Verifies the sensor runner end to end without running the (heavy) sensor
# commands themselves:
# - --list prints every sensor declared in do-harness.toml
# - --print resolves a sensor to its canonical command without running it
# - an unknown sensor is a usage error, not a silent pass
# - changed-path selection matches representative repository paths

bats_require_minimum_version 1.5.0

setup() {
  export REPO_ROOT="$BATS_TEST_DIRNAME/.."
  cd "$REPO_ROOT" || return 1
}

@test "harness.sh --list shows every sensor declared in do-harness.toml" {
  run ./scripts/harness.sh --list
  [ "$status" -eq 0 ]
  for sensor in coverage feedback offline "schema/data" release verification; do
    [[ "$output" == *"$sensor"$'\t'* ]] || fail "missing sensor: $sensor"
  done
}

@test "harness.sh --print resolves the feedback sensor without running it" {
  run ./scripts/harness.sh --print feedback
  [ "$status" -eq 0 ]
  [[ "$output" == *"==> harness: feedback"* ]]
  [[ "$output" == *"pnpm run lint && pnpm run typecheck && pnpm run typecheck:e2e"* ]]
}

@test "harness.sh rejects an unknown sensor with exit code 2" {
  run ./scripts/harness.sh no-such-sensor
  [ "$status" -eq 2 ]
  [[ "$output" == *"Unknown sensor"* ]]
}

@test "harness.sh resolves sensors from changed paths" {
  run python3 -c '
import sys

sys.path.insert(0, "tests/helpers")
from do_harness_paths import load_sensors, select_sensors

sensors = load_sensors()
assert "feedback" in select_sensors(sensors, "src/components/studio/editor-view.tsx")
assert "schema/data" in select_sensors(sensors, "src/lib/studio/schema.ts")
assert "offline" in select_sensors(sensors, "public/sw.js")
assert select_sensors(sensors, "docs/README.md") == []
print("OK")
'
  [ "$status" -eq 0 ]
  [[ "$output" == *"OK"* ]]
}
