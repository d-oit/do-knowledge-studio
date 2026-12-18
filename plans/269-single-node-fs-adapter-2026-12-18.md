# Plan 269 — One Node filesystem adapter for CLI and MCP (#1399) (2026-12-18)

**Source**: issue #1399 — `packages/dks-cli/src/fs-port.ts` and
`packages/dks-mcp/src/bundle-reader.ts` maintained separate Node path checks;
plan 264 finding 16: "FsPort Node implementation duplicated verbatim between
CLI and MCP (symlink-refusal/path-safety layer — a one-side fix leaves the
other weaker)".

## Evidence

- The two modules duplicated the same ~70 lines verbatim: `isDirectory`
  (opendir probe), `readFileBytes` (`openAsBlob` + ENOTDIR probe fallback),
  `readDirEntries` (Dirent walk, `isSymbolicLink()` refusal, name sort) —
  differing only in comment wording. Any hardening applied to one copy left
  the other stale.
- `dks-mcp`'s copy dates from plan 220 PR B (#1195, ADR 056 implementation
  status: "a Node FsPort adapter over `loadBundleFromDisk` (~90 LOC)"); no
  mechanism kept it in sync with the CLI's reviewed port (plans/217).
- ADR 056 already assigns "the Node `FsPort` implementation" to the CLI and
  has MCP "delegate to the same services the CLI uses";
  `plans/ARCHITECTURE.md` says the Node filesystem is "implemented solely in
  `dks-cli`" — the duplicate contradicted the documented intent.

## Fix

- **Where the module lives (decision):** the single implementation stays in
  `packages/dks-cli/src/fs-port.ts` — the reviewed entry point of plan 217 —
  now exported to the workspace through a new `dks-cli/fs-port` subpath in
  `dks-cli`'s `package.json` `exports`; `dks-mcp` gains a
  `"dks-cli": "workspace:*"` dependency and imports `nodeFsPort` from it.
  Rationale: the smallest move that makes the architecture true by
  construction. ADR 056's ownership table and the ARCHITECTURE.md "solely in
  `dks-cli`" sentence stay verbatim true (a new `dks-node-io` package would
  have required rewriting both, plus an ADR amendment); the runtime import
  graph gains only `fs-port.js` + `errors.js`, and the browser app never
  imports `dks-cli` (verified: no `dks-cli` references under `src/`), so no
  Node import can reach a browser entry point. The bare `dks-cli` specifier
  stays unresolvable (no `.` export), so nothing can accidentally import the
  whole CLI.
- `packages/dks-mcp/src/bundle-reader.ts` keeps only `loadBundle`
  (`loadBundleFromDisk(nodeFsPort, target)`); its duplicated port is deleted
  (83 → 26 lines). Caller contracts unchanged: same exported names,
  signatures, results, and error behavior.
- Build wiring: the root `test`, `typecheck`, and `typecheck:test` scripts
  build `dks-cli` before the `dks-mcp` steps, because `dks-mcp`'s tsc,
  vitest, and packaged smoke test now resolve `dks-cli/fs-port` types/JS
  from `dks-cli/dist` (same build-first pattern the scripts already used for
  `dks-core`).
- `dks-core` is untouched and stays environment-neutral (no Node imports
  added; the pre-existing `node:zlib` in `zip.ts` is unchanged).

## Tests

- New `tests/bundle-loader-contract.test.ts`: ONE fixture suite, parameterized
  over BOTH consumers — the `dks` CLI (`resolveBundlePath` →
  `loadBundle(nodeFsPort, …)`, its real entry chain) and dks-mcp
  (`loadBundle`) — 15 tests: valid bundle (directory and zip), missing
  bundle path, traversal zip (`../`, absolute, percent-encoded `..%2F`),
  symlink escape (file and directory symlinks pointing outside the bundle),
  and Windows-style separator paths on POSIX (per-consumer failure mode:
  CLI usage error, MCP ENOENT — both fail closed), plus cross-consumer
  deep-equality on the same fixtures loaded through both consumers in one
  process.
- The `dks-cli/fs-port` import resolves to source via a new root vitest
  alias (same pattern and rationale as the existing `dks-core` alias), so
  the root unit suite never depends on package build output.
- Discovery recorded: the percent-encoded entry (`..%2Fencoded.md`) is
  dropped by the hidden-dot rule (it starts with `.`), not kept as a literal
  name — behavior pinned as observed; no behavior changed anywhere.

## Verification (LESSON-041 fail-first)

- Baseline (before the change): `pnpm --filter dks-cli test` → 200/200 (14
  files, incl. packaged `cli-e2e` 5/5 spawning `dist/bin.js`);
  `pnpm --filter dks-mcp test` → 22/22 (4 files, incl. packaged `stdio-smoke`
  3/3 spawning `dist/cli.js`).
- After the change:
  - `pnpm exec vitest run tests/bundle-loader-contract.test.ts` → 15/15.
  - `pnpm --filter dks-cli test` → 200/200; `pnpm --filter dks-mcp test` →
    22/22 (both packaged smoke suites green against the shared port).
  - `pnpm exec vitest run tests/` → 19/19 (`mcp-cli-parity` 4 +
    `bundle-loader-contract` 15).
  - `pnpm --filter dks-core test` → 125/125 (untouched, sanity).
  - `pnpm run lint` → clean (no warnings); `pnpm --filter dks-cli typecheck`,
    `pnpm --filter dks-mcp typecheck`, `pnpm run typecheck` (full chain incl.
    `next typegen` + app tsc), `pnpm run typecheck:test` → all clean.
  - `pnpm run docs:check` → passed.
- **Fail-first proof**: `dks-mcp` was temporarily reverted to a local port
  copy whose walk follows symlinks (the exact pre-consolidation drift —
  saved copy restored from `/tmp/bundle-reader.ts.fixed` afterwards). With
  the drift, `pnpm exec vitest run tests/bundle-loader-contract.test.ts` →
  `Tests 2 failed | 13 passed (15)`: the dks-mcp consumer's "never follows
  symlinks out of the bundle" failed (the outside file WAS read through the
  symlink and surfaced as a skipped-entry warning) and the symlink-escape
  cross-consumer parity test failed, while every dks CLI consumer test stayed
  green — exactly the one-side-drift class this refactor eliminates.
  Restored → 15/15 green.

## Close criteria

- [x] One Node `FsPort` implementation in the workspace; `dks-mcp` imports it (`dks-cli/fs-port`) and keeps no local copy.
- [x] Caller contracts unchanged: same exports/signatures; both packages' existing suites pass without modification.
- [x] Node imports stay out of browser entry points: `dks-core` untouched; no `dks-cli` imports under `src/`.
- [x] Identical fixtures through both consumers: valid, missing, traversal (../, absolute, encoded), symlink escape, platform-specific paths — green, plus cross-consumer deep-equality parity.
- [x] Packaged CLI (`cli-e2e`) and MCP (`stdio-smoke`) smoke tests green.
- [x] Fail-first regression proof recorded (drift injected → 2 failures → restored → green).
- [ ] Implementation PR opened from `refactor/fs-adapter-1399` by the parent session (this worktree does not push).

## Outcome

| Wave | Goal | Status | Outcome |
| --- | --- | --- | --- |
| 1 | Single Node `FsPort` + shared contract suite, fail-first verified | Done | `dks-mcp` imports `nodeFsPort` from `dks-cli/fs-port` (duplicated port deleted, net −38 LOC); `tests/bundle-loader-contract.test.ts` pins both consumers to identical behavior (15 tests) and was shown to fail under a simulated one-side drift |
| 2 | Implementation PR | Open | Branch `refactor/fs-adapter-1399` ready; parent session reviews, opens the PR, and appends the number here |
