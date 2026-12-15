# Plan 261 — Skill catalog cleanup: jules apparatus, skills-optional, retired aliases (2026-12-15)

> Renumbered from 260 post-merge (PR #1377 review): 260 was already taken by
> `260-verified-only-graph-filter-2026-12-14.md`; creating a duplicate was a
> hygiene violation.

**Source**: user request — "cleanup skills: remove jules and other non used
skills". The canonical catalog (`.agents/skills/`) had grown three classes of
dead weight; this plan removes them and restores the generated surfaces.

## Removed

**A. `.agents/skills-optional/` — the whole tree (8 skills)**: `jules`,
`jules-implement`, `stitch-design`, `cloudflare-worker-api`, `codeberg-api`,
`database-devops`, `database-schema-migrations`, `turso-db`. Nothing
referenced the directory: `setup-skills.sh`/`validate-skills.sh` only sync
`.agents/skills/` (verified by grep across `scripts/`, `.github/`,
`agents-docs/`, root docs), and none of these domains (Jules delegation,
Codeberg, Turso, Cloudflare worker APIs, generic database ops, Stitch design)
exist in this local-first app.

**B. The jules apparatus**:
- `.agents/manifest.json` `tools.jules` entry (`.jules` directory, symlink
  strategy `none` — the directory never existed);
- `.github/workflows/create-jules-issues.yml` (manual-only workflow creating
  issue sets for Jules);
- `google-labs-jules[bot]` handling in `dependabot-auto-merge.yml` (condition
  and comments), `.github/workflow-templates/dependabot-auto-merge.yml`
  (template mirror), and `.github/workflows/README.md` (workflow row + bot
  mentions).

**C. The three retired alias skills** — `git-github-workflow` (→
`github-workflow`), `task-decomposition` (→ `goap-planning`), `triz-analysis`
(→ `triz-solver`) — deleted from `.agents/skills/` with all references
updated, not just deleted:
- `.agents/skills/skill-rules.json`: the `task-decomposition` activation
  rule retargeted to `goap-planning` (no duplicate rule existed);
- `.agents/skills/README.md` and `agents-docs/AVAILABLE_SKILLS.md`:
  regenerated (50 skills);
- `.agents/skills/intent-classifier/references/skill-catalog.md`,
  `skill-creator/references/guide.md` (example now points at real skills,
  including the nonexistent `code-reviewer` → `code-review-assistant`),
  `ui-ux-optimize/references/swarm-coordination.md`,
  `skill-evaluator/evals/evals.json` (baseline prompt retargeted to
  `triz-solver`), and `agents-docs/DELIVERY-LIFECYCLE.md` (retired-name
  parenthetical dropped);
- generated agent surfaces (`.claude`, `.gemini`, `.qwen`, …) re-synced by
  `setup-skills.sh`: stale symlinks pruned, 50 skills everywhere.

Historical records (`agents-docs/lessons/*`, `agents-docs/MAINTENANCE.md`
PR-log table, `MIGRATION.md`) intentionally keep their period mentions —
they describe past states, not live wiring.

## Falsifiable exit criteria

- [x] `grep -ri jules` across `.agents/ .github/ scripts/ agents-docs/`
      AGENTS.md README.md returns nothing outside the intentional
      historical mentions (see carve-out above; the PR-log table in
      `agents-docs/MAINTENANCE.md` was initially missed and folded into
      the carve-out after post-merge review).
- [x] `./scripts/setup-skills.sh` and `./scripts/validate-skills.sh` pass
      with 50 canonical skills and no missing/stale symlinks.
- [x] `node scripts/check-doc-consistency.mjs` green.
- [x] `./scripts/quality_gate.sh` green (including the agent-surface and
      SKILL.md link validation over the shrunken catalog).

## Post-merge review corrections (PR #1377)

The first pass deleted skills but missed live references that skill
validation does not cover. All fixed in the follow-up PR:

- `.opencode/commands/git-github-workflow.md` — dead slash command invoking
  the deleted skill's `run.sh`; deleted.
- `goap-planning` SKILL.md/evals, `.claude/agents/goap-agent.md`,
  `parallel-execution/references/guide.md`, `triz-solver` SKILL.md —
  dangling references to `task-decomposition`; retargeted/removed.
- `self-fix-loop` SKILL.md and `static-analysis-suppression` frontmatter —
  dangling references to `git-github-workflow`; retargeted to
  `github-workflow`.
- `agents-docs/AGENTS.md` catalog table — three rows still pointed at
  deleted skill paths; removed.
- `.gemini/config.yaml` stale jules comment and the orphaned `.jules/`
  `.gitignore` entry — removed.
- Plan record duplicated number 260; renumbered to 261 (this file).

## Follow-ups

- Guard gap (P3): `check-doc-consistency.mjs` enforces unique numbering
  for ADRs and LESSONS headings but not for `plans/NNN-*.md` files —
  the duplicate-260 above passed it. Extend the guard to plans.
- Guard gap (P3): `validate-skills.sh` does not cover
  `.opencode/commands/`, so a command invoking a deleted skill's script
  validates clean. Extend coverage or add a link check.
- Test-robustness note (P3): the workflows.test.ts negative assertion pins
  the exact `google-labs-jules[bot]` handle; a renamed handle or step-level
  re-add would slip through.

## Outcome

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Inventory usage of every skill dir (canonical, optional, retired) | Done | 8 skills-optional skills and 3 retired aliases fully unreferenced by tooling; jules referenced only by its own workflow/manifest entry |
| 2 | Remove + update every reference; regenerate surfaces | Done | 11 skills + 1 workflow removed; manifest/rules/catalogs/surfaces consistent at 50 skills |
| 3 | Validate (setup/validate-skills, doc-consistency, quality gate) | Done | All green on the cleaned tree |
