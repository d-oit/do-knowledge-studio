# 246 — do-harness lint: 53 pre-existing `skill-without-sensor` warnings

Recorded 2026-12-09. Follow-up from the PR-sweep session; `do-harness lint` is otherwise
green (0 errors after fixing the broken/contract-less skill references in `AGENTS.md` and
`agents-docs/AGENTS.md`).

## Status

Pre-existing, advisory. Every one of the 53 installed skills in `.agents/skills/` produces
`WARNING [skill-without-sensor] …/SKILL.md: no configured sensor names this skill or its
directory`. Verified identical on a pristine worktree at `HEAD` before any edits.

## Why not fixed inline

Resolving a warning means wiring each skill into `do-harness.toml` sensors
(`[sensors.*]` guidance references), which is a per-skill design decision: which sensor's
failure should surface which skill's guidance. Doing that wholesale for 53 skills in a
sweep session would wire guidance arbitrarily.

## Proposed resolution

1. Map the high-traffic skills first (`github-workflow`, `persistence-data-safety`,
   `validation-checklist`, `verify-before-asserting`, `local-chat-policy`,
   `persistence-data-safety`, `code-review-assistant`) to the sensors that already exist
   in `do-harness.toml` (quality gate, schema/data, offline).
2. For skills with no natural sensor, either retire them (aliases such as
   `triz-analysis`, `task-decomposition`, `git-github-workflow`) or accept the warning
   class explicitly in the harness config if a suppression mechanism exists.
3. Re-run `do-harness lint` and `./scripts/validate-skills.sh` after each batch.

## Related

- Session also fixed: 5 `do-harness lint` errors (broken-skill-reference /
  skill-without-contract) caused by bare-directory and glob references to
  `.agents/skills/…` in the guides — the lint reference checker requires concrete
  `<skill>/SKILL.md` contract paths.
- Harness limitation filed upstream: glob patterns in fenced code blocks are flagged as
  broken references (no glob expansion) — d-o-hub/do-harness issue to be linked.

## Resolution (2026-12-11)

**Mechanism discovered**: a sensor "names" a skill when its `when-changed` globs
include that skill's specific directory (`.agents/skills/<name>/**`). A broad
`.agents/**` glob does not count, and neither do prose mentions in sensor
comments (the `schema/data` comment named `persistence-data-safety` for weeks
and the warning stayed). Verified empirically with the pre-rebuild binary
(`~/.local/bin/.do-harness-real lint`, kept as evidence while #797 is open).

**Mapped (6 of 53 — domain-overlapping only, each genuinely exercised by its
sensor's argv)**:

| Sensor | Skills |
| --- | --- |
| `schema/data` | `persistence-data-safety`, `validation-checklist`, `testdata-builders` |
| `offline` | `pwa-offline-sync` |
| `release` | `vercel-deployment` |
| `verification` | `local-chat-policy` (its verification commands are the unit suite over `src/lib/ai` + `src/lib/search`) |

`do-harness lint` (old binary): 0 errors, **47 warnings** (was 53).

**Remaining 47 warnings accepted as a class**: process, design, review, and
catalog skills (atomic-commit, code-review-assistant, impeccable, learn,
retired aliases such as `triz-analysis`/`task-decomposition`/
`git-github-workflow`, …) have no natural sensor — their domain is agent
behavior, not repository code. Forcing them onto sensors would wire checks
that check nothing (LESSON-046/047). An upstream allowlist would be the right
mechanism; noted in d-o-hub/do-harness#797 (the rebuilt binary also removed
the `lint` subcommand, so this check is currently unenforced upstream).
