# AGENTS.md

> Single source of truth for AI coding agents working in this repository.

## Project

Local-first knowledge studio built with Next.js 16 / React 19 / Tailwind 4 / shadcn / Zustand. Rich text editing, knowledge graph, mind maps, client-side search, export, and an AI agent harness. Persistence via Zustand + IndexedDB, with a small localStorage metadata/recovery envelope. No required backend.

## Hard Rules

- Local-first only. Do not introduce a required backend.
- Zustand + IndexedDB is the persistence layer; localStorage carries only schema metadata, recovery snapshots and quarantine copies — never a second corpus.
- Markdown is import/export, not canonical truth.
- No magic numbers; extract descriptive named constants.
- No hardcoded project-level settings outside config, constants, or env layers.
- Max 500 LOC per source file (shadcn primitives excepted — document in `plans/`).
- Prefer small, composable modules; reuse existing abstractions; keep changes scoped.
- **Never cut a release autonomously** (`gh release create` needs an explicit human ask; guard-enforced).
- Never modify `biome.json`, eslint configs, or lint suppressions without explicit approval (guard-enforced).
- **Code review is mandatory after CI passes** (`code-review-assistant`); address all P1/P2.
- **Codacy zero tolerance:** never merge with `ACTION_REQUIRED`/`FAILED`/new issues.
- **Never use `gh pr merge --admin`** (guard-enforced).
- Generic TS/React/i18n conventions: `agents-docs/CODING-STANDARDS.md`.
- **Warnings are errors:** any `⚠`/`warning` in lint, typecheck, test, or build output is a defect — fix or record in `plans/` before proceeding.
- **Never ignore pre-existing issues.** Fix or file them as `plans/` follow-ups.

## Repository Shape

- `src/app` - App shell, routing, layout (App Router)
- `src/components/studio` - React components (views, UI primitives)
- `src/lib/studio` - Zustand store, types, seed data, utilities
- `src/lib/ai` - AI provider adapters · `src/lib/search` - retrieval engine
- `src/lib/export` - JSON, MD, HTML, encrypted export
- `packages/dks-core` - shared TypeScript domain core (single business-logic implementation)
- `packages/dks-cli` - standalone read-only `dks` CLI · `packages/dks-mcp` - optional MCP adapter
- `scripts/` - repository automation · `plans/` - GOAP plans, ADRs, audits
- `agents-docs/` - harness, workflow, config, hooks (`agents-docs/HOOKS.md`), skill docs

Canonical architecture document: `plans/ARCHITECTURE.md` (layering: Agent
Skills → `dks` CLI → shared core, MCP as optional adapter). Link to it instead
of duplicating architecture in other docs.

## Planning Workflow

- Non-trivial task → GOAP decomposition in `plans/`; ADRs in `plans/ADRs/` for architecture, storage, search, export, or workflow changes.
- Follow the numbered-plan / descriptive-audit naming style; never write planning markdown in the repo root.

## File Placement Rules

- No temp/debug/scratch/analysis files in the root (`tmp-*`, `debug-*`, `analyze-*`, `notes-*`); persistent analysis → `plans/`, ephemeral output → `/tmp`, automation → `scripts/`.

## Setup

Use `pnpm` only — never npm or yarn (the lockfile is pnpm v9 format).

```bash
pnpm install
./scripts/setup-skills.sh
./scripts/validate-skills.sh
```

## Development Commands

```bash
pnpm run dev
pnpm run build
pnpm run start
pnpm run lint
pnpm run typecheck
pnpm run test
```

## Quality Workflow

```bash
pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run build
```

- Fast loop: `./scripts/minimal_quality_gate.sh`, or `./scripts/harness.sh <sensor>` for a `do-harness.toml` sensor (`feedback`, `verification`, `offline`, `schema/data`, `coverage`, `release`; see `agents-docs/HARNESS.md`).
- UI/editor/graph/search/export changes also need `pnpm run test:e2e` — a unit test proves the function, not the app.
- Before commit: `./scripts/quality_gate.sh`. CI repair: `./scripts/self-fix-loop.sh`.
- Script catalog: `agents-docs/SCRIPTS.md`.

## Delivery Lifecycle

Stages: production → failure → reproduce → candidate fix → evaluate → adversarial → shadow → canary → promote | rollback. Every stage needs a falsifiable exit criterion recorded in `plans/`. Depth by blast radius: docs → Evaluate; bug fix → reproduce → evaluate → adversarial; persistence/hydration/undo/redo/sync → plus shadow and canary. **Data-loss bugs start at production** — drive persistence changes against a real corpus in a real browser. Details: `agents-docs/DELIVERY-LIFECYCLE.md`.

This repo has **no** flag library, **no** error telemetry, one global Vercel deployment. A flag is a store field or `localStorage` read, default-off, and must work offline.

## Testing Expectations

- Vitest for unit/integration; keep entity CRUD, claims, search/chat, graph, and mind map flows covered.
- Touching data-model, validation, NLP/search, queueing, or export → add/extend tests by the changed logic; `pnpm run test:coverage` for core changes.

## UI / UX Guardrails

- Tokens: `src/app/globals.css` `@theme` is the source of truth; `light`/`dark` via `.dark` on `<html>`; Saffron accent (`#9a5c2a`/`#e5944a`); Geist Sans + Newsreader.
- Mobile-first, 44x44px targets, no hardcoded hex in components, preserve responsive behavior.

## Git Workflow

- Branch from up to date, never commit to `main`, conventional commits, `--squash` only.
- Unresolved review threads block merges, **including outdated ones** — resolve every thread via GraphQL.
- `Codacy Static Code Analysis` is the only ruleset-required check; a **missing** check is transient delay (diagnose via `check-runs`, nudge with empty commit).
- `BLOCKED` with all-green checks is usually staleness — `pr-merge-state-diagnoser.yml` automates that.
- **Standing merge authorization:** when fully clean (all checks, all threads resolved, review pass complete, local gate green), merge with `gh pr merge <PR> --auto --squash --delete-branch` and report. Ask ONLY for: suspected-genuine Codacy false positives, declined P1/P2, irreversible changes, branch-protection edits, or an explicit hold.
- Procedure, staleness ladder, Codacy playbook (`toolInfo.name`, never guess from comments): `agents-docs/GIT-WORKFLOW.md`.

## Learnings (session-distilled)

Non-obvious toolchain facts; full detail in `agents-docs/LESSONS.md` (same id set as `lessons.jsonl` — see doc-consistency check).

- **gitleaks-action v3+ needs a paid licence** (pin v2.x); yamllint enforces `line-length` 120 and a trailing newline inside `run: |` blocks.
- **DeepSource suppressions do not fail-proof a check** — `const fn = () => {}` for module-scope helpers; exported complexity under 6.
- **A test you have not seen fail is not evidence** (LESSON-041): re-inject the defect, watch it fail, restore it. Codacy/DeepSource re-post stale findings as NEW threads — fix, reply, resolve, stop pushing (LESSON-034).
- **A check that cannot fail is worse than none** (LESSON-046/047): an inert `markdownlint.toml` and a config-arg that was only a cache key both passed while checking nothing.
- **Vercel Hobby: 100 deployments/24h, owner-scoped, production shares previews** (LESSON-048/049). One push is one deployment; never skip `scripts/`; fail **closed** on unknown state.
- **Worktrees:** `git add -A` stages symlinked `node_modules` (LESSON-042); commit before rebase/reset (LESSON-042). Bless heads; dependency ranges can move backwards (LESSON-043/044).
- **Two-API feature detection hides missing features** (LESSON-045); **CI dispatch** runs cancel each other (LESSON-050/051).
- **Dependabot never updates `pnpm-lock.yaml` for workspace subdirectory PRs** — `ERR_PNPM_OUTDATED_LOCKFILE` on Install dependencies is a missing lockfile, and `@dependabot recreate` can't fix it; regenerate with `pnpm install --lockfile-only` on the branch (LESSON-065).
- **do-harness dispositions bind to the head SHA** — any push/base-update re-fires `conversation_needs_triage` (including the tool's own stale markers); re-disposition against the current head, then re-sweep (LESSON-066).
- **`UNSTABLE` merge state with all-green checks is staleness** — close/reopen the PR to force recompute (the diagnoser only fires on PR events); merge commits must still use conventional types (LESSON-067).
- **Parallel sessions collide on plan numbers and the guard doesn't check them** — `check-doc-consistency.mjs` only polices ADR/LESSONS numbering; take highest `plans/NNN` +1 before filing, and renumber file + heading + INDEX rows together on collision (LESSON-068).
- **Deleting a skill leaves refs the validators never see** — `.opencode/commands/`, backticked See-Also paths, eval prose, `.claude/agents` mirrors, and the hand-maintained `agents-docs/AGENTS.md` table are outside `validate-skills.sh`; grep every removed name across all agent surfaces before merge (LESSON-069).
- **GitHub auto-updates PR branches, staling force-with-lease** — fetch the PR branch and lease against the fresh OID in the same command; commitlint rejects `fixup!` messages; the pre-commit gate needs ≥300 s (LESSON-070).

## Skills

Canonical skills live one folder per skill under the `.agents` tree, each with its `SKILL.md` contract (example: `.agents/skills/github-workflow/SKILL.md`); refresh with `./scripts/setup-skills.sh`. **Load only what the stage needs** — every always-loaded skill is a tax. Catalog: `agents-docs/AVAILABLE_SKILLS.md`; per-stage map: `agents-docs/DELIVERY-LIFECYCLE.md`.

- **Always check for skills before starting a task.** At the beginning of any non-trivial task, query what is available and use matching skills — via `do-harness skills suggest --query "<task keywords>"` (metadata-only, ranked) or the catalog links above. If a matching skill exists, load it with the `skill` tool and follow it; if none matches, proceed manually and say so. Do not hand-roll steps that an existing skill already covers.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
