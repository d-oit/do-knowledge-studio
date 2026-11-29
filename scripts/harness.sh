#!/usr/bin/env bash
# scripts/harness.sh — resolve and run the canonical do-harness.toml sensors.
#
# Usage:
#   ./scripts/harness.sh --list                List sensors and their commands
#   ./scripts/harness.sh --print <sensor>...   Print resolved commands only
#   ./scripts/harness.sh [--all|--changed] [sensor]...
#                                              Run sensors (default: --changed)
#
# With no sensor names, sensors are selected by matching the current change
# (working tree plus committed range against the upstream merge-base) against
# each sensor's when-changed globs. `--all` selects every sensor regardless of
# paths. Every sensor runs via `bash -lc` from the repository root with
# `set -euo pipefail`, so exit codes propagate exactly as declared in
# do-harness.toml.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HARNESS_TOML="$REPO_ROOT/do-harness.toml"

cd "$REPO_ROOT"

usage() {
  sed -n '2,20p' "${BASH_SOURCE[0]}" | grep -E '^#' | sed 's/^# \{0,1\}//'
}

list_sensors() {
  python3 - "$HARNESS_TOML" <<'PY'
import sys

sys.path.insert(0, "tests/helpers")
from do_harness_paths import load_sensors, sensor_command

for name, data in sorted(load_sensors(sys.argv[1]).items()):
    print(f"{name}\t{sensor_command(data)}")
PY
}

resolve_sensor_command() {
  python3 - "$HARNESS_TOML" "$1" <<'PY'
import sys

sys.path.insert(0, "tests/helpers")
from do_harness_paths import load_sensors, sensor_command

name = sys.argv[2]
sensor = load_sensors(sys.argv[1]).get(name)
if sensor is None:
    print(f"Unknown sensor: {name}", file=sys.stderr)
    sys.exit(2)
print(sensor_command(sensor))
PY
}

select_sensors() {
  python3 - "$HARNESS_TOML" "$@" <<'PY'
import subprocess
import sys

sys.path.insert(0, "tests/helpers")
from do_harness_paths import load_sensors, matches_pattern

harness_path, requested = sys.argv[1], sys.argv[2:]

sensors = load_sensors(harness_path)
unknown = [name for name in requested if name not in sensors]
if unknown:
    print(f"Unknown sensor(s): {', '.join(sorted(unknown))}", file=sys.stderr)
    sys.exit(2)

if requested:
    print("\n".join(requested))
    sys.exit(0)

def changed_paths():
    upstream = subprocess.run(
        ["git", "merge-base", "HEAD", "@{upstream}"],
        capture_output=True, text=True,
    ).stdout.strip()
    refs = [upstream, "HEAD"] if upstream else ["HEAD"]
    paths = set()
    for base in refs:
        diff = subprocess.run(
            ["git", "diff", "--name-only", base], capture_output=True, text=True
        )
        if diff.returncode == 0:
            paths.update(diff.stdout.splitlines())
    untracked = subprocess.run(
        ["git", "ls-files", "--others", "--exclude-standard"],
        capture_output=True, text=True,
    )
    paths.update(untracked.stdout.splitlines())
    return paths

changed = changed_paths()
for name, data in sorted(sensors.items()):
    globs = data.get("paths", data.get("when-changed", []))
    if any(matches_pattern(path, glob) for path in changed for glob in globs):
        print(name)
PY
}

if [ "${1:-}" = "--list" ]; then
  list_sensors
  exit 0
fi

mode="run"
sensors=()
for arg in "$@"; do
  case "$arg" in
    --print) mode="print" ;;
    --all|--changed) ;;
    -h|--help) usage; exit 0 ;;
    -*) echo "Unknown option: $arg (see the header comment in scripts/harness.sh)" >&2; exit 2 ;;
    *) sensors+=("$arg") ;;
  esac
done

if [ "${#sensors[@]}" -gt 0 ]; then
  mapfile -t selected < <(select_sensors "${sensors[@]}")
  # A process-substitution failure does not trip `set -e`; an explicitly
  # requested sensor that did not resolve is a usage error, not a pass.
  for requested in "${sensors[@]}"; do
    if [[ ! " ${selected[*]} " == *" ${requested} "* ]]; then
      echo "harness: unknown sensor '$requested'" >&2
      exit 2
    fi
  done
else
  mapfile -t selected < <(select_sensors)
fi

if [ "${#selected[@]}" -eq 0 ]; then
  echo "No sensors selected." >&2
  exit 0
fi

status=0
for name in "${selected[@]}"; do
  command="$(resolve_sensor_command "$name")"
  echo "==> harness: $name"
  echo "    $command"
  if [ "$mode" = "print" ]; then
    continue
  fi
  if ! bash -lc "$command"; then
    echo "harness: sensor '$name' failed" >&2
    status=1
    break
  fi
done

exit $status
