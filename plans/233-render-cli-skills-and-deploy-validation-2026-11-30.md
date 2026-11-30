# Plan 233 — Render CLI + agent skills install and deploy validation (2026-11-30)

**Source**: user request "install render cli with agent skill and validate
all commits against render".
**Scope**: install + live validation; build-command fix + redeploy applied
with explicit user approval (see Live validation).

## Install (done)

- Render CLI v2.39.0 via official curl installer
  (`raw.githubusercontent.com/render-oss/cli/refs/heads/main/bin/install.sh` —
  [CLI docs](https://render.com/docs/cli)).
- Agent skills via `render skills install --output json`: 24 `render-*` skills
  installed to the global skills dirs (not the repo — see below).
- Skill references used: `render-debug` (error-patterns, deployments),
  `render-blueprints`, `render-cli`, `render-deploy`
  ([skills library](https://render.com/blog/build-deploy-and-operate-with-coding-agents-on-render)).

## Repo wiring decision (done, reverted)

Copied `render-cli/render-deploy/render-debug/render-blueprints` into
`.agents/skills/` and ran `setup-skills.sh`: `validate-skills.sh` reported
vendor-content violations (dead `scripts/cleanup.js` ref in
`render-deploy/references/direct-creation.md`, no `evals/` dirs, SKILL.md
descriptions over the 300-char single-line budget). Forking vendor skills to
fit the repo guard would break future `render skills update`, so the copies
were removed and `setup-skills.sh` re-run: validation passes, tree clean.
Repo keeps zero `render-*` skills; agents use the global install.

## Commit validation (done, local — no API key)

- `render.yaml` untouched since `8341df87` (#1193); still exactly the fix
  recorded in `docs/deployment/render.md` (pnpm build/start, Node 22 via
  `.nvmrc`). No `bun` references anywhere in deploy config.
- `.nvmrc` (`22`) vs `packageManager` (`pnpm@12.17.0`) vs `engines`
  (`>=22.12.0 <27`) consistent.
- Post-#1193 commits touching `package.json`/`pnpm-lock.yaml`/`.nvmrc`/
  `next.config.ts` are Dependabot bumps + #1195 + #1236; none touch build
  semantics. Note: `@types/node` 26 landed in `dks-mcp`/`dks-cli` (#1221,
  #1229) while runtime stays Node 22 — types-only, Plan 209's refusal applied
  to the root pin; harmless but watch.
- Local replay of the exact Render build pipeline: `pnpm install
  --frozen-lockfile` (lockfile current, exit 0) then `pnpm build` (dks-core
  `tsc` + `next build` + precache manifest, exit 0, 94 URLs).
- Per `render-debug` error-pattern triage: no missing build script, no
  hardcoded port (`next start` honors `$PORT`), `healthCheckPath: /` served
  by the app, no env vars or DB referenced by the service.

## Live validation (done, 2026-11-30 ~13:10 UTC)

- Auth resolved without a skill: `render login` token already valid
  (`Dominik Oswald / dmmotec@gmail.com`); only `render workspace set
  tea-csp8883gbbvc73b5fm00` was missing. Skills reuse this auth, they do
  not provide it.
- `render deploys list srv-d7giv7j7uimc73eam80g`: every recent commit
  (`63c234bc`, `7f813c12`, `374153ff`, …) `build_failed` with the same
  infra cause — not a code regression.
- Root cause: dashboard service is `static_site` with
  `buildCommand: "bun install bun run dev"`, while the repo is
  `pnpm@12.17 + dks-core: workspace:*`. Bun fails to migrate the pnpm v9
  lockfile (`pnpm-lock.yaml root must be an object`) and
  `dks-core@workspace:* failed to resolve`. `bun run dev` would never build.
- Fix applied with user approval: `render services update … --build-command
  "corepack enable && pnpm install --frozen-lockfile && pnpm build"` +
  `render deploys create` → `dep-dc6nc561egvs73fm3nig` `live` at
  `13:13:32Z` on `63c234bc` (Next 16.4.6, 3/3 static, precache 94 URLs).
- Residual mismatch (do NOT paper over): `render.yaml` says `type: web /
  runtime: node` (correct for `pnpm start`), live is `static_site /
  publishPath: public`. `render blueprints validate` correctly refuses:
  `changing service type not supported`. Live `/` still serves the stale
  Vite SPA shell (`/assets/index-*.js`), because `public/` has no
  `index.html` — the Next `.next` output is never published. The service
  must be recreated as a Web Service from `render.yaml`; `render.yaml` is
  left untouched as the desired state.

## Falsifiable exit

- [x] `render --version` → v2.39.0.
- [x] 24 `render-*` skill dirs present globally.
- [x] `render.yaml` == #1193 content; `pnpm build` exit 0 on current main.
- [x] Live deploy list reviewed; all failures share one infra cause.
- [x] Build command fixed; `dep-dc6nc561egvs73fm3nig` live on `63c234bc`.
- [ ] Recreate service as Web Service from `render.yaml` (type change needs
  Dashboard recreate; live still serves stale static shell).
