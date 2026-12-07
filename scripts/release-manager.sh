#!/usr/bin/env bash
# release-manager.sh — hermetic release derivation for do-knowledge-studio.
#
# Adapted from d-o-hub/do-harness `scripts/release-manager.sh`. Same bump
# policy and batch rule; the version source is the root `package.json`
# (single source of truth) instead of `Cargo.toml`, and `prepare` bumps only
# the root manifest plus `propagate-version.sh` (workspace packages are
# private and version-independent).
#
#   status [--ref <rev>] [--format plain|json]
#       Root version, newest release tag, commits since it, implied bump.
#   next [--ref <rev>] [--format plain|json]
#       Machine-readable `status`. `bump` is one of:
#         major|minor|patch  the commits since the last tag warrant a release
#         pending            main carries a version with no tag: tag it, do not
#                            bump again
#         none               nothing releasable landed
#   eligible <release-worthy-count> <bump> [--force]
#       Print `true` when a derived release may be proposed. The batch
#       threshold is three release-worthy commits; `--force` is an explicit
#       manual override (it never bypasses the green-CI gate in the workflow).
#   prepare <version>
#       Write <version> to the root `package.json` and re-run
#       `propagate-version.sh` so VERSION/docs stay in sync.
#   --self-test
#       Hermetic controls in a throwaway repository (no network, no cargo).
#
# Bump policy (identical to do-harness):
#   breaking (! or BREAKING CHANGE footer) -> minor at 0.x, major at >=1.0
#   feat                                   -> minor (patch at 0.0.x)
#   fix, perf                              -> patch
#   another conventional type              -> nothing on its own
#   non-conventional subject               -> patch
# Merge commits are excluded. At 0.0.x any release is a deliberate decision,
# so feat/breaking still report `minor` and the preparer holds for a human.

set -euo pipefail
export LC_ALL=C

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
readonly REPO_ROOT
# `RELEASE_ROOT` lets a test point the derivation at a throwaway checkout; it
# defaults to this repository so `prepare` can never write outside it by
# accident.
ROOT="${RELEASE_ROOT:-$REPO_ROOT}"
REF="HEAD"
FORMAT="plain"
FORCE_RELEASE=false
readonly MIN_RELEASE_COMMITS=3

CURRENT="" BASIS="" COMMITS=0 RELEASE_WORTHY=0 BREAKING=false FEATURE=false
FIX=false NONCONVENTIONAL=false BUMP="" NEXT=""

WORK=""

trap 'rm -rf "${WORK:-}"' EXIT

die() { echo "release-manager: $*" >&2; exit 1; }

RE_VERSION='^[0-9]+\.[0-9]+\.[0-9]+$'
require_version() {
  [[ "$1" =~ $RE_VERSION ]] || die "'$1' is not a MAJOR.MINOR.PATCH version (from $2)"
}

# Pure policy: kept here (not in YAML) so it is hermetic and testable.
release_eligible() {
  local count="$1" bump="$2" force="${3:-false}"
  [[ "$count" =~ ^[0-9]+$ ]] || return 2
  case "$bump" in
    major | minor | patch) : ;;
    *) return 1 ;;
  esac
  [ "$force" = true ] || [ "$count" -ge "$MIN_RELEASE_COMMITS" ]
}

root_version() {
  local v
  v="$(node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));process.stdout.write(String(p.version??""));' "$ROOT/package.json")"
  require_version "$v" "$ROOT/package.json"
  printf '%s' "$v"
}

latest_tag() {
  git -C "$ROOT" tag --merged "$1" --list 'v[0-9]*' --sort=-v:refname 2>/dev/null \
    | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | head -1 || true
}

range_for() {
  if [ -n "$BASIS" ]; then printf '%s..%s' "$BASIS" "$1"; else printf '%s' "$1"; fi
}

commit_count() {
  local range="$1" count
  count="$(git -C "$ROOT" rev-list --count "$range")" \
    || die "cannot count commits in range '$range' in $ROOT"
  printf '%s' "$count"
}

readonly RE_BREAKING='^[a-zA-Z]+(\([^)]*\))?!:'
readonly RE_FEAT='^feat(\([^)]*\))?:'
readonly RE_FIX='^(fix|perf)(\([^)]*\))?:'
readonly RE_CONVENTIONAL='^[a-zA-Z]+(\([^)]*\))?!?:'

classify() {
  local range="$1" record subject body lowered line records release_worthy
  BREAKING=false FEATURE=false FIX=false RELEASE_WORTHY=0 NONCONVENTIONAL=false
  records="$(git -C "$ROOT" log --no-merges --format='%s%x1f%b%x1e' "$range")" \
    || die "cannot read commits in range '$range' in $ROOT"
  while IFS= read -r -d $'\x1e' record; do
    record="${record#$'\n'}"
    [ -n "$record" ] || continue
    subject="${record%%$'\x1f'*}"
    body="${record#*$'\x1f'}"
    release_worthy=false
    lowered="$(printf '%s' "$subject" | tr '[:upper:]' '[:lower:]')"
    if [[ "$lowered" =~ $RE_BREAKING ]]; then
      BREAKING=true; release_worthy=true
    elif [[ "$lowered" =~ $RE_FEAT ]]; then
      FEATURE=true; release_worthy=true
    elif [[ "$lowered" =~ $RE_FIX ]]; then
      FIX=true; release_worthy=true
    fi
    if [[ ! "$lowered" =~ $RE_CONVENTIONAL ]]; then
      NONCONVENTIONAL=true; release_worthy=true
    fi
    while IFS= read -r line; do
      case "$line" in
        'BREAKING CHANGE:'* | 'BREAKING-CHANGE:'*) BREAKING=true; release_worthy=true ;;
      esac
    done <<<"$body"
    if [ "$release_worthy" = true ]; then RELEASE_WORTHY=$((RELEASE_WORTHY + 1)); fi
  done <<<"$records"
}

derive() {
  local ref="$1"
  CURRENT="$(root_version)"
  BASIS="$(latest_tag "$ref")"
  if [ -n "$BASIS" ]; then
    local basis_ver="${BASIS#v}"
    require_version "$basis_ver" "tag $BASIS"
    if [ "$CURRENT" != "$basis_ver" ]; then
      COMMITS=0; RELEASE_WORTHY=0; BUMP="pending"; NEXT="$CURRENT"
      return 0
    fi
  fi
  local range
  range="$(range_for "$ref")"
  COMMITS="$(commit_count "$range")"
  classify "$range"
  local major_at_one=false
  if [[ "$CURRENT" =~ ^([0-9]+)\. ]]; then [ "${BASH_REMATCH[1]}" -ge 1 ] && major_at_one=true; fi
  local zero_zero=false
  [[ "$CURRENT" =~ ^0\.0\. ]] && zero_zero=true
  if [ "$BREAKING" = true ]; then
    if [ "$major_at_one" = true ]; then BUMP="major"
    elif [ "$zero_zero" = true ]; then BUMP="minor"
    else BUMP="minor"; fi
  elif [ "$FEATURE" = true ]; then
    BUMP="minor"
  elif [ "$FIX" = true ] || [ "$NONCONVENTIONAL" = true ]; then
    BUMP="patch"
  else
    BUMP="none"
  fi
  if [ "$zero_zero" = true ] && [ "$BUMP" != "none" ]; then BUMP="minor"; fi
  case "$BUMP" in
    major | minor | patch)
      local mmn
      mmn="$(printf '%s' "$CURRENT" | awk -F. '{print $1" "$2" "$3}')"
      set -- $mmn
      if [ "$BUMP" = "major" ]; then NEXT="$(( $1 + 1 )).0.0"
      elif [ "$BUMP" = "minor" ]; then NEXT="$1.$(( $2 + 1 )).0"
      else NEXT="$1.$2.$(( $3 + 1 ))"; fi
      ;;
    *) NEXT="$CURRENT" ;;
  esac
}

report_plain() {
  printf 'current=%s\nbasis=%s\ncommits=%s\nrelease_worthy=%s\nbreaking=%s\nfeature=%s\nfix=%s\nnonconventional=%s\nbump=%s\nnext=%s\n' \
    "$CURRENT" "${BASIS:-none}" "$COMMITS" "$RELEASE_WORTHY" "$BREAKING" \
    "$FEATURE" "$FIX" "$NONCONVENTIONAL" "$BUMP" "$NEXT"
}

report_json() {
  printf '{"current":"%s","basis":"%s","commits":%s,"release_worthy":%s,"breaking":%s,"feature":%s,"fix":%s,"nonconventional":%s,"bump":"%s","next":"%s"}\n' \
    "$CURRENT" "${BASIS:-none}" "$COMMITS" "$RELEASE_WORTHY" "$BREAKING" \
    "$FEATURE" "$FIX" "$NONCONVENTIONAL" "$BUMP" "$NEXT"
}

cmd_next() {
  derive "$REF"
  if [ "$FORMAT" = json ]; then report_json; else report_plain; fi
}

cmd_eligible() {
  local count="$1" bump="$2" rc=0
  release_eligible "$count" "$bump" "$FORCE_RELEASE" || rc=$?
  case "$rc" in
    0) printf 'true\n' ;;
    1) printf 'false\n' ;;
    # 2 is a malformed request, not a verdict: the caller passes the count
    # straight from the derivation, so a non-numeric one is a broken pipeline
    # and must not read as "not eligible yet".
    *) die "eligible needs a numeric release-worthy count and a bump, got '$count' '$bump'" ;;
  esac
}

cmd_prepare() {
  local version="$1"
  require_version "$version" "argument"
  node -e '
    const fs = require("node:fs");
    const f = process.argv[1], v = process.argv[2];
    const pkg = JSON.parse(fs.readFileSync(f, "utf8"));
    pkg.version = v;
    fs.writeFileSync(f, JSON.stringify(pkg, null, 2) + "\n");
  ' "$ROOT/package.json" "$version"
  # Only the real checkout has the derived files (`VERSION`, the docs); a
  # scratch root is a bare manifest and needs no propagation.
  if [ "$ROOT" = "$REPO_ROOT" ]; then
    bash "$SCRIPT_DIR/propagate-version.sh"
  fi
  printf 'prepared %s\n' "$version"
}

# --- self-test (hermetic) -----------------------------------------------

self_test_repo() {
  WORK="$(mktemp -d)"
  git -C "$WORK" init -q
  git -C "$WORK" config user.email t@t.t
  git -C "$WORK" config user.name t
  printf '{"name":"x","version":"0.2.0"}' > "$WORK/package.json"
  git -C "$WORK" add package.json
  git -C "$WORK" commit -qm "chore: init"
  ROOT="$WORK"
}

expect_eq() {
  local got="$1" want="$2" label="$3"
  if [ "$got" != "$want" ]; then
    echo "SELF-TEST FAIL: $label: got '$got', want '$want'" >&2
    exit 1
  fi
  echo "ok: $label"
}

cmd_self_test() {
  self_test_repo
  derive HEAD
  expect_eq "$BUMP" "none" "chore-only history derives none"

  git -C "$WORK" commit -q --allow-empty -m "fix: one"
  git -C "$WORK" commit -q --allow-empty -m "fix: two"
  git -C "$WORK" commit -q --allow-empty -m "docs: only docs"
  derive HEAD
  expect_eq "$BUMP" "patch" "fixes derive patch"
  expect_eq "$RELEASE_WORTHY" "2" "docs-only commit is not release-worthy"

  local e
  e="$(cmd_eligible 2 patch)"; expect_eq "$e" "false" "two commits below threshold"
  e="$(cmd_eligible 3 patch)"; expect_eq "$e" "true" "three commits meet threshold"
  FORCE_RELEASE=true
  e="$(cmd_eligible 1 minor)"; expect_eq "$e" "true" "force bypasses threshold"
  FORCE_RELEASE=false
  e="$(cmd_eligible 3 none)"; expect_eq "$e" "false" "none is never eligible"

  git -C "$WORK" commit -q --allow-empty -m "feat: new surface"
  derive HEAD
  expect_eq "$BUMP" "minor" "feat derives minor at 0.x"

  git -C "$WORK" commit -q --allow-empty -m "feat!: breaking"
  derive HEAD
  expect_eq "$BUMP" "minor" "breaking derives minor at 0.x"
  expect_eq "$BREAKING" "true" "breaking flag set"

  git -C "$WORK" tag v0.2.0
  printf '{"name":"x","version":"0.3.0"}' > "$WORK/package.json"
  derive HEAD
  expect_eq "$BUMP" "pending" "bumped version with no tag reports pending"

  cmd_prepare 0.4.0 >/dev/null
  local v
  v="$(node -e 'const fs=require("node:fs");const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));process.stdout.write(String(p.version??""));' "$WORK/package.json")"
  expect_eq "$v" "0.4.0" "prepare rewrites package.json"
  echo "SELF-TEST PASS"
}

# --- argv ---------------------------------------------------------------

COMMAND=""
PREPARE_VERSION=""
while [ $# -gt 0 ]; do
  case "$1" in
    status | next | eligible | prepare) COMMAND="$1"; shift; break ;;
    --self-test) cmd_self_test; exit 0 ;;
    *) die "unknown argument '$1'" ;;
  esac
done

case "$COMMAND" in
  status | next)
    while [ $# -gt 0 ]; do
      case "$1" in
                  --ref) REF="$2"; shift 2 ;;
          --format) FORMAT="$2"; shift 2 ;;
        *) die "unknown flag '$1'" ;;
      esac
    done
    cmd_next
    ;;
  eligible)
    ELIGIBLE_COUNT="${1:-}"; ELIGIBLE_BUMP="${2:-}"; shift 2 2>/dev/null || true
    [ -n "$ELIGIBLE_COUNT" ] || die "eligible needs <count> <bump>"
    [ -n "$ELIGIBLE_BUMP" ] || die "eligible needs <count> <bump>"
    while [ $# -gt 0 ]; do
      case "$1" in
        --force) FORCE_RELEASE=true; shift ;;
        *) die "unknown flag '$1'" ;;
      esac
    done
    cmd_eligible "$ELIGIBLE_COUNT" "$ELIGIBLE_BUMP"
    ;;
  prepare)
    PREPARE_VERSION="${1:-}"
    [ -n "$PREPARE_VERSION" ] || die "prepare needs <version>"
    cmd_prepare "$PREPARE_VERSION"
    ;;
  *) die "usage: release-manager.sh (status|next|eligible|prepare|--self-test)" ;;
esac
