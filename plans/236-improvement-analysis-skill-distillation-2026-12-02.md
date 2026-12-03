# Plan 236 — Improvement analysis, skill distillation, feature and gap audit (2026-12-02)

**Source**: session request — analyze the repository for improvements, distill
skills from repeated session patterns, identify new-feature candidates and
missing implementations, and update `plans/`. No tracked issue.
**Goal**: a verified audit record that names the current improvement backlog,
distills the two highest-evidence skill candidates into `.agents/skills/`,
separates feature candidates (needing ADRs) from missing implementations
(needing fixes), and leaves `plans/INDEX.md` and `plans/GOAL.md` truthful.

## Blast radius

Low. This plan ships documentation and skills only: two new skills with evals
and their generated catalogs/symlinks, the Plan 236 record itself, INDEX and
GOAL updates, and a two-line PRODUCT.md truth fix verified against ADR 048.
No app code, no persistence, no export, no CI change. Depth: docs-level
(Evaluate only).

## Stage 1 — Findings (each verified against code or records, not memory)

### A. Missing implementations and defects (fix-first backlog)

Ordered by risk. Items 1–3 are already recorded as open follow-ups in Plan
235's closure runs; they are restated here so the authoritative open-work
list carries them (GOAL.md updated below).

| # | Finding | Evidence | Disposition |
| --- | --- | --- | --- |
| 1 | High dependency advisory: `ws` via `y-webrtc` (GHSA-37g9-w4hg-h9qr) fails the Dependency Advisory Audit on `main`, and the Security Scan Summary fails as its knock-on | Plan 235 closure run records both checks red on `main`; `package.json` diff vs main confirmed pre-existing | Needs its own plan: bump `y-webrtc`/`ws` or replace the signaling dependency; no action taken here |
| 2 | `multi-device-sync` real defect: `waitForPeer` timeout ("Peers connected" not visible in 45 s) with a fresh Playwright-spawned signaling server | Plan 235 follow-up: isolated rerun after killing the orphaned 4444 holder still failed; trace under `test-results/multi-device-sync-independ-f823f-*` | Needs its own plan; the isolated rerun already disproved cross-talk |
| 3 | At-rest `lock-survives-reload` failures on `mobile` + `tablet` (WebKit projects) | Plan 235 closure run: same failure in the prior full run; Plan 214 field-check row keeps the wave-11 independent security review open | Plan 214 follow-up |
| 4 | PRODUCT.md called at-rest encryption "Prototype (not wired in)" / "Proposed" after it shipped | `PRODUCT.md:36-37` vs [ADR 048](ADRs/048-at-rest-encryption.md) "Accepted — implemented"; wired in `src/lib/studio/canonical-storage-at-rest.ts`, `at-rest-unlock.ts`, `use-at-rest-session.ts`, `src/components/studio/views/workspace-lock-gate.tsx` | **Fixed here** (truth fix; see Stage 2) |
| 5 | PRODUCT.md at-rest status was invisible to the docs guard — `check-doc-consistency.mjs` passed while a shipped feature was documented as a prototype | `node scripts/check-doc-consistency.mjs` green on the drifted tree (verified before this plan's edits) | Guard gap filed: extend `docs:check` to cross-check PRODUCT.md feature-status lines against ADR statuses |
| 6 | Default `pnpm run test:e2e` suite not fully green: 3 failed, 3 flaky, 3 did not run in the latest closure run, all attributed to pre-existing areas | Plan 235 closure run (18.8 m, exit 1), with per-failure attribution | Tracked by items 2–3 plus flake triage (`graph-frame-timeline` is Plan 230's subject) |
| 7 | Codacy PR findings on #1248 need a write-scoped credential (read-only 404s on every suppression route) | Plan 235 Codacy remediation section; result ids `131578430578`–`131578430582` | Blocked on a write-authorized Codacy token; no code action |

### B. Improvements carried in GOAL.md (re-verified, still open)

1. **Graph frame rate on GPU hardware** — still unmeasured; every available
   runner renders in software, and ADR 052's "keep SVG" decision rests on the
   unanswered half. Needs a GPU runner measurement, not a threshold change.
2. **Graph pan/zoom tail at 5k nodes** — node-core LOD shipped (Plan 211);
   the remaining tail needs batched node rendering, which ADR 052 deferred.
3. **Skills and documentation maintenance** — this plan advances it (two
   skills distilled, catalogs regenerated, one truth fix); remaining items
   (`agent-surface.py` doc truth, `SCRIPTS.md` drift) stay open.

### C. Skill distillation (delivered in this plan)

Two skills distilled, following the `skill-creator` conventions (frontmatter,
evals per #1149, generated catalogs, symlink sync):

1. **`.agents/skills/plans-index-hygiene/`** — recording and auditing
   `plans/`: plan-file naming, squash-merge-safe SHA citation, ADR register
   rules, the `docs:check` guard, and the audit checklist. Distilled from
   Plans 222–227 — six consecutive plans each spent a wave repairing the same
   drift class by hand (orphaned branch SHAs, missing register rows, status
   disagreements, rows naming deleted files) — plus LESSON-053.
2. **`.agents/skills/e2e-environment-hygiene/`** — E2E pre-flight and
   failure classification: installed browsers, port ownership (:3000 dev
   server, :4444 signaling), attribution-before-kill, the isolated-rerun rule
   and per-failure disposition for full-suite runs. Distilled from LESSON-064
   and Plan 235's closure runs (2 ms cold-cache failures, wedged :3000
   server, orphaned `y-webrtc` holder disproved as cross-talk).

Not distilled, with reasons: the CSP/service-worker/PWA lessons (LESSON-057
to LESSON-060) are candidate material for extending the existing
`pwa-offline-sync` skill rather than a new skill; LESSON-055/064's
verification discipline is already covered by `verify-before-asserting`
except the environment-specific parts captured in skill 2.

### D. New-feature candidates (candidates only — each needs an ADR before implementation)

1. **Visual Query Builder** — the one feature candidate never built (GOAL.md
   open work item 3): no `QueryBuilder` symbol under `src/` or `e2e/`.
   Plan 197 shipped the structured query panel and saved views, so this is a
   UI layer over an existing model; the original Plan 11.6 target (SQLite/
   Orama) is retired (ADR 018) and must be retargeted by a new ADR first.
2. **OPFS-backed vector index** — ADR 058 is Proposed with the evaluation
   recorded (fake-embedding bench: 10k-doc warm read 26 ms, single edit 80 ms;
   ~15.4 MB at 384-dim × 10k). The decision record exists; what is missing is
   the accept/reject call and, if accepted, the incremental-rebuild
   implementation.
3. **Additional locales** — `src/lib/i18n/` is a single-locale message
   catalog (`t.ts` + per-view message modules). A locale layer (formatters,
   pluralization, persisted preference) is the natural next step if the
   product wants non-English users; needs an ADR because it touches the
   persisted envelope (a locale preference is a store field).

## Stage 2 — Changes (scoped, minimal)

1. Two skills: `.agents/skills/plans-index-hygiene/` and
   `.agents/skills/e2e-environment-hygiene/`, each with `evals/evals.json`
   (4 evals). Catalogs regenerated by `./scripts/setup-skills.sh`
   (53 skills), symlinks created for Claude/Gemini/Qwen (Cursor/Windsurf are
   directory links; OpenCode reads canonical).
2. `PRODUCT.md` truth fix: the feature-status entry now states at-rest
   encryption is implemented (ADR 048 Accepted, Plan 214) behind the
   default-off opt-in flag, with the wave-11 security review open.
3. This plan record; `plans/INDEX.md` active-work row; `plans/GOAL.md` open
   work list extended with items 5–8 pointing here.

## Stage 3 — Evaluate (commands run, 2026-12-02)

- `./scripts/setup-skills.sh` → "Agent surface sync completed", 53 skills
  generated in both catalogs.
- `./scripts/validate-skills.sh` → "Agent surface validation passed" (front-
  matter, evals JSON, duplicate names, dead refs, catalog freshness). One
  intermediate failure observed and fixed: the first `e2e-environment-hygiene`
  description was 342 chars over the 300 budget (#1150) — trimmed and
  revalidated green.
- `node scripts/check-doc-consistency.mjs` → "Public documentation
  consistency checks passed" before and after all edits.
- `git status` clean apart from this plan's intended files.

## Falsifiable close criteria

- [x] `./scripts/validate-skills.sh` passes with both new skills present.
- [x] `pnpm run docs:check` passes with the new skills in the catalogs and the
  PRODUCT.md truth fix applied.
- [x] Every finding above names a file, record, or run that a command can
      re-check; no finding rests on memory alone.
- [ ] Follow-ups 1–3 and 5–7 have their own plan records or issues — this
      plan files them; it does not close them.

## Follow-ups filed by this plan (each needs its own record before work starts)

1. `ws`/`y-webrtc` advisory remediation (finding A1) — highest risk: a high
   advisory red on `main`'s audit check.
2. `multi-device-sync` `waitForPeer` defect with the recorded trace (A2).
3. At-rest `lock-survives-reload` WebKit failures + wave-11 security review
   (A3, Plan 214 follow-up).
4. Extend `docs:check` to cross-check PRODUCT.md feature status against ADR
   statuses (A5) — the guard gap that let finding A4 live for weeks.
5. Flake triage for `graph-frame-timeline` / `ai-harness` toggle /
   `search-worker` construction (A6; Plan 230 owns the first).
