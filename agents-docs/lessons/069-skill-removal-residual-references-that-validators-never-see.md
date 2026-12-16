## LESSON-069: Deleting a skill leaves live references that every skill validator misses

**Problem**: A cleanup PR removed 11 skills from `.agents/skills/` with
`setup-skills.sh`, `validate-skills.sh`, and SKILL.md link validation all
green. The post-merge adversarial review still found eight live, broken
references (P2): an OpenCode slash command executing the deleted skill's
`run.sh` (hard-fails on invocation), "use **task-decomposition** skill"
instructions inside the *successor* skill's SKILL.md, its `evals.json`
expected-output prose, the `.claude/agents/goap-agent.md` mirror, a See-Also
line pointing at the deleted `git-github-workflow/SKILL.md`, a frontmatter
`related-skills:` entry, and three catalog rows in the hand-maintained
`agents-docs/AGENTS.md` table.

**Root Cause**: The validators cover two surfaces only — the synced
`.agents/skills/` tree and markdown *links* in SKILL.md files. Everything else
is outside their reach:

- `.opencode/commands/` is not synced or checked at all;
- a backticked path like `` `git-github-workflow/SKILL.md` `` is not a markdown
  link, so link validation skips it;
- eval prose, frontmatter fields, agent mirrors, and the hand-maintained
  catalog table in `agents-docs/AGENTS.md` (only the *generated*
  `AVAILABLE_SKILLS.md` is regenerated) are plain text.

**Solution**: Before merging a skill removal, grep every removed name across
all agent surfaces — `.agents/`, `.opencode/`, `.claude/`, `.qwen/`,
`.gemini/`, `agents-docs/` — and retarget or delete each hit, excluding the
intentional historical records (`agents-docs/lessons/*`, `MIGRATION.md`,
PR-log tables). After merge, run an adversarial review pass; the first sweep
of grep-plus-gate is not sufficient evidence the catalog is consistent.

**Prevention**: Two guard gaps recorded as follow-ups in
`plans/261-skill-catalog-cleanup-2026-12-15.md`: extend
`validate-skills.sh` to cover `.opencode/commands/`, and teach the link
checker to resolve backticked skill paths.
