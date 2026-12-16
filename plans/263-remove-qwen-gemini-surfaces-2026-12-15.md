# Plan 263 — Remove the Gemini CLI and Qwen Code agent surfaces (2026-12-15)

**Source**: user request — "remove qwen and gemini and also jules - not
needed anymore". jules was already removed in Plan 261; this plan removes the
two remaining unused agent surfaces. Both were pure derivative sync targets
(symlinked skill mirrors + a generated `GEMINI.md`/`QWEN.md` copy of
`AGENTS.md`); nothing in the app, workflows, or tests consumed them.

## Removed

- `.gemini/` and `.qwen/` trees (skill symlinks, `.gemini/config.yaml`,
  `.gemini/settings.json`) and the generated `GEMINI.md` / `QWEN.md`.
- `.agents/manifest.json` `tools.gemini` and `tools.qwen` entries — the
  surfaces are no longer generated.
- `.agents/config.sh` `GEMINI_DIR` / `QWEN_DIR` constants (no other reader).
- `scripts/agent-surface.py` and `scripts/generate-skills-docs.py`: dropped
  the two directories from the validation list and the layout doc comment;
  `.agents/skills/README.md` regenerated (50 skills, Claude-only mirror).
- Dead path excludes removed from `scripts/quality_gate.sh`,
  `scripts/lib/markdown-files.sh`, and `scripts/vercel-ignore-build.sh`.
- `.github/labeler.yml`: gemini/qwen skill and config globs;
  `.github/CODEOWNERS`: `GEMINI.md` / `QWEN.md` rows (comment updated).
- Live-wiring docs: `agents-docs/HARNESS.md` agent table rows,
  `agents-docs/CONTEXT.md` symlink paragraph, `agents-docs/CONFIG.md` example
  constants. Historical records (`MIGRATION.md`, `CHANGES_THREAD.md`,
  lessons 008/069, `reports/mutation.json` artifacts) intentionally keep
  period mentions, matching the Plan 261 carve-out.

## Falsifiable exit criteria

- [x] `grep -rniE 'qwen|gemini'` over `.agents/ scripts/ .github/
      agents-docs/HARNESS.md agents-docs/CONTEXT.md agents-docs/CONFIG.md
      AGENTS.md README.md` returns nothing outside the historical
      carve-out. (The original criterion used a BRE pattern
      `"gemini|qwen"` whose unescaped `|` is a literal — it matched only
      the string `gemini|qwen` and passed vacuously; corrected to an
      `-E` alternation after post-merge review, which surfaced the
      residual doc prose listed below.)
- [x] `./scripts/setup-skills.sh` and `./scripts/validate-skills.sh` pass
      with 50 canonical skills; the remaining surfaces are `.claude`,
      `.cursor`, `.windsurf`, `.opencode`.
- [x] `node scripts/check-doc-consistency.mjs` green; manifest JSON parses;
      touched shell/Python files pass syntax checks.

## Post-merge review corrections (PR #1380)

- `agents-docs/HARNESS.md` still claimed "Claude Code, Gemini CLI, and
  Qwen Code use relative symlinks" — prose fixed.
- `scripts/generate-skills-docs.py` template (and the README +
  `.agents/skills/README.md` text it generates) still advertised the
  removed surfaces as symlink targets — template fixed and docs
  regenerated.
- `.github/ISSUE_TEMPLATE/bug_report.md` agent-tool examples and
  `agents-docs/CONFIG.md` AGENTS.md-audience row — updated.
- `.gitattributes` linguist/export-ignore entries for `GEMINI.md` and
  `.gemini/**`, and `stryker.config.json` `/.gemini/skills` +
  `/.qwen/skills` ignore patterns — removed.

## Follow-ups

- `.agents/skills/impeccable/scripts/` still wires a `gemini` provider
  transformer (`transformers/providers.js`, `transformers/index.js`,
  `lib/utils.js`, `build.js`, `pin.mjs`) — dead wiring inside vendored
  skill tooling; left untouched to avoid diverging from upstream skill
  internals (P3).
- `tests/agent-surface-generated.bats` fixtures still embed a
  gemini/qwen manifest; they exercise the generator's *generic* provider
  handling, not the removed surfaces, and pass — intentionally kept
  (P3).

## Outcome

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Inventory every gemini/qwen reference across scripts, manifests, GitHub config, and docs | Done | 12 live files + 2 generated trees; historical records excluded |
| 2 | Remove surfaces, manifest entries, config, script excludes, labeler/CODEOWNERS, docs | Done | Only Claude + OpenCode + Cursor + Windsurf remain |
| 3 | Validate (setup/validate-skills, doc-consistency, syntax checks) | Done | All green |
