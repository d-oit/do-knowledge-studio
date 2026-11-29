# Release Notes Draft — v0.3.0

> **Status**: DRAFT for maintainer review. Nothing has been published.
>
> **Version recommendation**: `0.3.0` (minor), **not** `0.2.1` — the range
> `v0.2.0..main` (304 commits) ships multiple new user-facing features
> (at-rest workspace encryption, the standalone `dks` CLI, an MCP server,
> hybrid search, Obsidian import, quick capture). Under 0.x semver, new
> features bump the minor.
>
> **Cut checklist** (per `agents-docs/VERSION.md`, maintainer only):
> 1. Bump `version` to `0.3.0` in `package.json`
> 2. `./scripts/propagate-version.sh` (syncs `VERSION`, badges, MIGRATION.md)
> 3. Commit, push, confirm CI green on `main`
> 4. `gh release create v0.3.0 --title "Release v0.3.0" --notes-file <this file's Notes section>`

---

## Notes (draft)

### Highlights

- **Optional at-rest workspace encryption (#1194)** — encrypt the entire local
  workspace with a passphrase; a forgotten passphrase means the data is
  unrecoverable by design.
- **Standalone `dks` CLI (plans/217, #1181)** — read-only operator CLI for
  search, graph queries, validation, and export against OKF bundles, sharing
  the exact business logic with the app through `dks-core`.
- **Offline MCP server (#1091)** — `dks-mcp` serves exported OKF bundles over
  MCP so agents can query a corpus without a browser.
- **Hybrid search by default (#1066, #1067, #1070, #1085)** — BM25 + embedding
  rank fusion with per-hit signals, an offline-cached embedding model, and a
  built-in evaluation harness.
- **Import from Markdown and Obsidian vaults (#1090)**.
- **PWA quick capture (#1099)** — share into the studio from the OS share
  sheet via `share_target`.
- **Knowledge graph upgrades (#1092, #1126, #1179)** — path queries, canvas
  filters, saved views, and keyboard navigation that avoids thousands of tab
  stops; reproducible large-graph benchmarks.
- **Durable per-entity revision history with restore (#1094)**.
- **AI synthesis with a review inbox (#1096)** and duplicate/contradicting
  claim detection (#1098).
- **Configurable sync transport (#1095)** — ICE/TURN configuration, connection
  diagnostics, and a file-based fallback for the WebRTC rooms.
- **Hardened CSP (#1097)** — explicit allowlist replacing permissive sources.

### Platform & Distribution

- pnpm 12.17.0 pin, Node 22 runtime matrix, CSP reassessment (plans/217, #1180).
- Render deployment blueprint (#1193); generated README screenshots
  (light/dark, desktop/mobile) via Playwright (plan 206).
- do-harness sensor packs for app, offline, and schema verification, installed
  once via `npx do-harness` (#1010).

### Fixes

- ~90 dependency updates (Radix UI set, Playwright, CodeQL/trufflehog
  actions), dev-dependency alert remediation (#1182), vendored Firecrawl SDK
  refresh (#1191), OKF related-links restore and claim-index de-duplication
  (#1200), quality-gate Playwright browser installation (#1177), 8 security
  fixes (URL sanitizers, OKF zip path-traversal guard, export field escaping,
  CSP), 8 accessibility fixes, and PWA/offline correction passes.

### Infrastructure

- CI: workspace-wide Dependabot coverage incl. `packages/*` with 7-day
  cooldown, CODEOWNERS review routing (#1220 / #1212, #1214), actionlint
  validation, stale-base and merge-state guards.
- docs(plans): ADR register completed and SHA-citation guard (#1205–#1208).

### Known gaps (non-blocking)

- html2canvas is unmaintained; tracked for replacement with @zumer/snapdom
  (#1210).
- WebGPU embedding acceleration tracked (#1209); zizmor workflow audit and
  `actions.lock` evaluation tracked (#1213); do-harness.toml schema migration
  tracked (#1219).

---

## Raw material

- Range: `v0.2.0..main`, 304 commits
- Breakdown: 73 fix(deps) · 27 docs(plans) · 15 fix(deps-dev) · 8 fix(security)
  · 8 fix(a11y) · 7 feat(ux) · 6 feat(studio) · 4 feat(search) · 4 feat(graph)
  · 4 perf(graph) · (+ ~45 more categories)
- Merged since v0.2.0 that prompted re-classification: at-rest encryption
  (#1194 — appears to fully implement open issue #1162: AES-256-GCM/PBKDF2
  over the complete live workspace incl. revisions and recovery lifecycle;
  consider closing #1162 when cutting this release), dks CLI, MCP server,
  hybrid search.
