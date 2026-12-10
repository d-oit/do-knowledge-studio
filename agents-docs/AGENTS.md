# Agents Registry

> Manually maintained registry of all sub-agents in this repository (no generator
> exists for the agents table — only the skills tables are generated, via
> `scripts/generate-skills-docs.py`). Keep rows in sync with `.claude/agents/`
> and `.opencode/agents/` when adding or removing agents.
> Last updated: 2026-10-01

This file provides a centralized discovery mechanism for all available sub-agents.
Agents are organized by CLI tool and purpose.

---

## Quick Reference

| Agent | CLI | Purpose | Tools |
|-------|-----|---------|-------|
| `agent-creator` | Claude Code | Create new Claude Code agents with proper format, YAML front | Write, Read, Glob, Grep, Edit |
| `analysis-swarm` | Claude Code | Multi-persona code analysis orchestrator using RYAN (methodi | Read, Glob, Grep, Bash |
| `goap-agent` | Claude Code | Invoke for complex multi-step tasks requiring intelligent pl | Task, Read, Glob, Grep, TodoWrite |
| `loop-agent` | Claude Code | Execute workflow agents iteratively for refinement and progr | Task, Read, TodoWrite, Glob, Grep |
| `create-agent` | OpenCode | Create new opencode agents with proper format, YAML frontmat |  |
| `analysis-swarm` | OpenCode | Multi-persona code analysis orchestrator. |  |
| `goap-agent` | OpenCode | Goal-oriented action planning for complex multi-step tasks. |  |
| `git-worktree-manager` | OpenCode | Manage git worktrees for efficient multi-branch development. |  |
| `github-action-editor` | OpenCode | Edit and create GitHub Actions workflows and composite actio |  |

---

## Available Skills

Skills are reusable knowledge modules with progressive disclosure.
See [`AVAILABLE_SKILLS.md`](AVAILABLE_SKILLS.md) for authoring guide.

| Skill | Location | Description |
|-------|----------|-------------|
| `accessibility-auditor` | `.agents/skills/accessibility-auditor` | Audit web applications for WCAG 2.2 compliance, screen reade |
| `agent-browser` | `.agents/skills/agent-browser` | Browser automation CLI for AI agents. Use when the user need |
| `agent-coordination` | `.agents/skills/agent-coordination` | Coordinate multiple agents for software development across a |
| `agents-md` | `.agents/skills/agents-md` | Create AGENTS.md files with production-ready best practices. |
| `anti-ai-slop` | `.agents/skills/anti-ai-slop` | Apply this skill whenever the user wants to audit, fix, rede |
| `api-design-first` | `.agents/skills/api-design-first` | Design and document RESTful APIs using design-first principl |
| `architecture-diagram` | `.agents/skills/architecture-diagram` | Generate or update a project architecture SVG diagram by sca |
| `atomic-commit` | `.agents/skills/atomic-commit` | Atomic git workflow - validates, commits, pushes, creates PR |
| `cicd-pipeline` | `.agents/skills/cicd-pipeline` | Design and implement CI/CD pipelines with GitHub Actions, Gi |
| `code-quality` | `.agents/skills/code-quality` | Review and improve code quality across any programming langu |
| `code-review-assistant` | `.agents/skills/code-review-assistant` | Automated code review with PR analysis, change summaries, an |
| `do-web-doc-resolver` | `.agents/skills/do-web-doc-resolver` | Python resolver for URLs and queries into compact, LLM-ready |
| `docs-hook` | `.agents/skills/docs-hook` | Lightweight git hook integration for updating agents-docs wi |
| `document-rendering-and-locators` | `.agents/skills/document-rendering-and-locators` | Implement resilient document rendering and annotation anchor |
| `dogfood` | `.agents/skills/dogfood` | Systematically explore and test a web application to find bu |
| `git-github-workflow` | `.agents/skills/git-github-workflow` | Retired alias - use `github-workflow`. |
| `github-readme` | `.agents/skills/github-readme` | Create human-focused GitHub README.md files with 2026 best p |
| `github-workflow` | `.agents/skills/github-workflow` | Complete GitHub workflow automation - push, create branch/PR |
| `goap-planning` | `.agents/skills/goap-planning` | Invoke for complex multi-step tasks requiring intelligent pl |
| `intent-classifier` | `.agents/skills/intent-classifier` | Classify user intents and route to appropriate skills, comma |
| `iterative-refinement` | `.agents/skills/iterative-refinement` | Execute iterative refinement workflows with validation loops |
| `learn` | `.agents/skills/learn` | Extract non-obvious session learnings into scoped AGENTS.md  |
| `local-chat-policy` | `.agents/skills/local-chat-policy` | Enforce the local-first chat contract: in-browser retrieval, entity citations, untrusted-content isolation, consent before egress |
| `memory-context` | `.agents/skills/memory-context` | Retrieve semantically relevant past learnings and analysis o |
| `migration-refactoring` | `.agents/skills/migration-refactoring` | Automate complex code migrations and refactorings with safet |
| `parallel-execution` | `.agents/skills/parallel-execution` | Execute multiple independent tasks simultaneously using para |
| `privacy-first` | `.agents/skills/privacy-first` | Prevent email addresses and personal data from entering the  |
| `pwa-offline-sync` | `.agents/skills/pwa-offline-sync` | Design Cache Storage + IndexedDB strategy and sync queue. Ac |
| `reader-ui-ux` | `.agents/skills/reader-ui-ux` | Build localized, accessible reader/admin UI with responsive  |
| `secure-invite-and-access` | `.agents/skills/secure-invite-and-access` | Implement access control, authentication, and authorization  |
| `security-code-auditor` | `.agents/skills/security-code-auditor` | Perform security audits on code to identify vulnerabilities, |
| `self-fix-loop` | `.agents/skills/self-fix-loop` | Self-learning fix loop - commit, push, monitor CI, auto-fix  |
| `shell-script-quality` | `.agents/skills/shell-script-quality` | Lint and test shell scripts using ShellCheck and BATS. Use w |
| `skill-creator` | `.agents/skills/skill-creator` | Create new skills, modify and improve existing skills, and m |
| `skill-evaluator` | `.agents/skills/skill-evaluator` | "Reusable skill for evaluating other skills with structure c |
| `task-decomposition` | `.agents/skills/task-decomposition` | Retired alias - use `goap-planning`. |
| `test-runner` | `.agents/skills/test-runner` | Execute tests, analyze results, and diagnose failures across |
| `testdata-builders` | `.agents/skills/testdata-builders` | Maintain deterministic builders/factories for test entities. |
| `testing-strategy` | `.agents/skills/testing-strategy` | Design comprehensive testing strategies with modern techniqu |
| `triz-analysis` | `.agents/skills/triz-analysis` | Retired alias - use `triz-solver` audit mode. |
| `triz-solver` | `.agents/skills/triz-solver` | Systematic problem-solving using TRIZ (Theory of Inventive P |
| `ui-ux-optimize` | `.agents/skills/ui-ux-optimize` | Swarm-powered UI/UX prompt optimizer with auto-research agen |
| `validation-checklist` | `.agents/skills/validation-checklist` | Validate at the real boundaries (IndexedDB/localStorage rehydration, import, sync, provider responses) with Zod and referential integrity |
| `web-search-researcher` | `.agents/skills/web-search-researcher` | Research topics using web search to find accurate, current i |

---

## Adding New Agents

1. Create agent file in `.claude/agents/<agent-name>.md` (Claude Code) or `.opencode/agents/<agent-name>.md` (OpenCode)
2. Include YAML frontmatter with `name`, `description`, and `tools`
3. Add the agent to the registry table below (maintained manually)

### Agent File Template

```markdown
---
name: agent-name
description: What this agent does. Invoke when [specific scenarios].
tools: Read, Grep, Glob, Bash
---

# Agent Name

System prompt for the agent...
```

## Adding New Skills

1. Create the skill folder and its contract file under the canonical skills directory (layout example: `.agents/skills/github-workflow/SKILL.md`)
2. Add frontmatter to the `SKILL.md` (≤250 lines)
3. Run `./scripts/setup-skills.sh` to create symlinks
4. Add the skill to the registry table below (maintained manually)

### Skill File Template

```markdown
---
name: skill-name
description: What this skill does. Use when [specific scenarios].
---

# Skill Name

Skill instructions...
```

---

## File Watcher Setup

### VS Code

Add to `.vscode/settings.json`:

```json
{
  "files.watcherExclude": {
    "**/.git/**": true
  },
  "files.watcherInclude": [
    ".claude/agents/**/*.md",
    ".opencode/agents/**/*.md"
  ]
}
```

Also add the `SKILL.md` contract file of every skill folder under the manifest's
`canonical_skills` directory, so edits to any skill trigger the refresh task.

Then use a task to run the update script on file changes.

### npm-based Watcher

```bash
npm install -g chokidar-cli

# Watch every skill contract file (read the folder from the manifest's
# canonical_skills entry) and refresh symlinks on change
SKILLS="$(node -p "require('./.agents/manifest.json').canonical_skills")"
chokidar "$SKILLS/*/SKILL.md" \
  -c "./scripts/setup-skills.sh && ./scripts/validate-skills.sh"
```

### Git Hook (Post-Merge)

Add to `.git/hooks/post-merge`:

```bash
#!/bin/bash
./scripts/setup-skills.sh
./scripts/validate-skills.sh
```

---

*This registry is maintained manually — keep it in sync with the skill folders under the
canonical skills directory (each contributing its `SKILL.md`) and the agent directories
when adding or removing entries.*
