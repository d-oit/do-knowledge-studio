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
