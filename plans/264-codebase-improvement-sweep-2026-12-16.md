# Plan 264 — Codebase Improvement Sweep (2026-12-16)

Status: **wave 1 executed; waves 2–5 open**. Method: GOAP-orchestrated parallel sweep —
4 read-only analysis agents over disjoint areas (store/persistence,
UI/components, AI/search/export, packages/scripts/CI), every headline claim
re-verified against `main` (`cc165627`) by the orchestrator before recording.
Dedupe check against plans 134/162: the doc-truth items (S1–S3, D1–D3) are
resolved on `main`; none of the findings below duplicate landed work.

## Findings (ranked)

### P1 — correctness

| # | Finding | Evidence | Fix | Size |
|---|---|---|---|---|
| 1 | `dks backup verify` rejects every studio backup containing saved searches: core requires the payload set to exactly equal its 3-entry `BACKUP_FILE_PATHS`; the studio (ADR 060) writes an optional 4th `data/searches.json`. Orchestrator-verified by reading both files. | `packages/dks-core/src/backup.ts:25-29,265-267` vs `src/lib/backup/archive.ts:88,171-175` | Port the `REQUIRED`/`OPTIONAL` path split into core; add a cross-package round-trip test (studio `buildBackupArchive` → core `verifyBackupArchive`). | M |
| 2 | Core decrypt omits the AES-GCM additionalData the studio binds, so `dks backup verify --passphrase-env` fails on **every** passphrase-encrypted studio archive. Agent reproduced with Node WebCrypto; orchestrator verified `additionalData` present in studio crypto, absent in core. | `packages/dks-core/src/backup.ts:185-194` vs `src/lib/backup/archive-crypto.ts:47-56,100` | Reconstruct the identical AAD in core decrypt (or share the module — see #3); add a studio-style encrypted fixture. | M |
| 3 | The backup verifier is a hand-maintained mirror of `src/lib/backup/archive.ts` (445 LOC) + `archive-crypto.ts`; constants and `sha256Hex`/`fromBase64` exist in two (encrypt: three) implementations. Findings 1–2 are symptoms: the "single business-logic implementation" rule is violated for the most safety-critical format in the repo. | `packages/dks-core/src/backup.ts:1-29` vs `src/lib/backup/archive-format.ts:16-35`, `src/lib/export/encrypt.ts:35-45` | Make dks-core the one archive verifier; studio keeps Zod payload validation injected as a callback; delete mirrored constants. | L |
| 4 | Flaky studio test suite: per-file `import 'fake-indexeddb/auto'` patches the worker-shared `globalThis.indexedDB`; in 4 of 8 full `vitest run src/lib/studio` runs 1–6 data-safety tests failed with cross-file state (the 5 MB entity from `store-coverage-recovery.test.ts` leaking into `canonical-storage`/`at-rest-workspace` envelopes). | `src/lib/studio/canonical-storage.test.ts:1`, `src/lib/studio/at-rest-workspace.test.ts:1` (+8 more `/auto` imports) | Install a fresh per-file IDB factory in `src/test/setup.ts` (`vi.stubGlobal`, restored per file) and delete the scattered `/auto` imports — or split IDB tests into a separate vitest project. | M |
| 5 | Closed Overlay steals focus on mount: the `open === false` branch runs `restoreOverlayFocus` with `previousFocusRef.current === null` → `focusBodyFallback()` (`body.focus()`). Command palette, shortcuts dialog, mobile drawer are mounted permanently closed; the editor's claims panel mounts on every editor open, yanking focus from the activating control. | `src/components/studio/ui/overlay.tsx:144-186` (+ `command-palette.tsx:267`, `shortcuts-dialog.tsx:239`, `mobile-drawer.tsx:261`, `editor-claims-panel.tsx:424`) | Track a `hasOpenedRef`; on the closed branch return early when no open cycle has happened. | S |
| 6 | Mind map: Ctrl/Cmd+Enter handled twice — the treeitem keydown handles unmodified Enter without `stopPropagation`, and the container listener's add-child shortcut then also navigates to the editor. | `src/components/studio/views/mindmap-view.tsx:114-118,137,268-272,444` | Ignore modified Enter in the treeitem branch (or own all keys there with `stopPropagation`). | S |

### P2 — robustness / consistency

| # | Finding | Evidence | Fix | Size |
|---|---|---|---|---|
| 7 | Worker search ships and re-indexes the whole corpus per request: structured-clone defeats the worker's reference-identity BM25 cache, so every keystroke/chat turn pays a full-corpus clone + re-tokenization. | `src/lib/search/search-worker-client.ts:157-183` vs `packages/dks-core/src/pwa-retrieval.ts:310` | Add a `SET_CORPUS` message posted on corpus change; `SEARCH` carries only `{query, limit}`. | M |
| 8 | Cross-tab inbound merge silently drops every persisted non-corpus slice (`chat`, `graphViews`, `customEntityTypes`, `proposals`, `savedSearches`) that the broadcast payload still pays to serialize. | `src/lib/studio/cross-tab.ts:155-236,276` | Merge the last-writer-wins list fields in `buildStatePatch`, or strip them at broadcast and document the exclusion. | M |
| 9 | Non-streaming provider responses: a 200 with non-JSON body throws raw `SyntaxError`, schema mismatch throws raw `ZodError` — neither is an `AppError`, so users get generic copy. Streaming paths already tolerate malformed frames. | `src/lib/ai/providers.ts:204,291,400` | Wrap `res.json()` + `.parse`, rethrow as `AppError(AI_PROVIDER_ERROR)`; test a 200 + HTML body. | S |
| 10 | Local adapter throws plain `Error`s carrying translated, specific copy that `friendlyErrorMessage` discards — every fetch adapter classifies via `provider-errors.ts`; this one doesn't. | `src/lib/ai/local-adapter.ts:149,231` | Throw `AppError` with the translated message. | S |
| 11 | JSON export hardcodes `version: 1` next to the imported `EXPORT_SCHEMA_VERSION` constant — a schema bump would make the app emit exports its own importer rejects. | `src/components/studio/views/export-helpers.ts:45` vs `src/lib/studio/constants.ts:8` | Write `version: EXPORT_SCHEMA_VERSION`. | S |
| 12 | AI tool-call `limit` guard accepts `NaN` (`typeof NaN === 'number'`) → `.slice(0, NaN)` returns zero results silently; no clamping; default `5` duplicated with the schema string. | `src/lib/ai/tools.ts:119,48` | `Number.isFinite` + clamp to a named `TOOL_SEARCH_LIMIT_MAX`; malformed-arg tests. | S |
| 13 | Abort plumbing re-implemented four times with drifted semantics (three `raceWithAbort`, three `isAbortError`, plus an inline DOMException). | `src/lib/search/vector-store.ts:330,336,376`, `embeddings.ts:173-183`, `src/lib/ai/local-adapter.ts:167`, `provider-errors.ts:57` | Extract one `raceWithAbort`/`isAbortError`/`abortError()` into a shared module. | M |
| 14 | Selection-mode library card is a click-only `<div>` (no role/tabIndex/key handler) — axe `click-events-have-key-events`. | `src/components/studio/views/library-entities.tsx:152-154` | Render as a `<label>` wrapping the Checkbox, or a toggling `<button>` like the non-selecting branch. | S |
| 15 | Editor `isDirty` duplicates `use-editor-draft.ts`'s per-field comparison and runs un-memoized per keystroke. | `src/components/studio/views/editor-view.tsx:170-180` vs `use-editor-draft.ts:74-82` | Export `fieldsFromEntity`/`valuesEqual` and express `isDirty` in a `useMemo`. | S |
| 16 | `FsPort` Node implementation duplicated verbatim between CLI and MCP (symlink-refusal/path-safety layer — a one-side fix leaves the other weaker). | `packages/dks-cli/src/fs-port.ts:86-135` vs `packages/dks-mcp/src/bundle-reader.ts:15-72` | Extract one shared Node FsPort module. | M |
| 17 | Single-file Markdown export grammar defined twice (writer in components/, reader in lib/) with no shared constants; writer HTML-escapes the type in plain-text Markdown and the reader never unescapes — type `Q&A` re-imports as `Q&amp;A`. | `src/components/studio/views/export-helpers.ts:64-124` vs `src/lib/import/markdown-export-parse.ts:13-30` | Move both into one format module in dks-core; shared round-trip test including `& < > " '`. | M |
| 18 | Write-queue drain loop (`whenCanonicalWriteSettles`) and the queued-behind-in-flight branch have no test coverage; recovery tests only persist sequentially. | `src/lib/studio/canonical-storage-write.ts:336-344,393-404` | Test: second write fired without awaiting the first; assert FIFO order and tail-settles-with-latest. | M |
| 19 | `canonical-storage-write.ts` at 464/500 LOC — next addition forces a rushed split. | `src/lib/studio/canonical-storage-write.ts` | Proactively split session-routing/latch state from queue mechanics. | S |
| 20 | Graph-canvas wheel handler nests a `setPanOffset` update inside the `setZoom` updater (impure updater; StrictMode double-invocation). | `src/components/studio/views/use-graph-canvas-gestures.ts:129-132` | Keep zoom in a ref or pair zoom+pan in one reducer; dispatch updates as siblings. | S |

### P3 — polish

| # | Finding | Evidence | Fix | Size |
|---|---|---|---|---|
| 21 | Hardcoded English + `'en-US'` scattered through translated views (graph toolbar labels, canvas aria-labels, mind-map hints, home copy, relative-time locale policy). | `graph-toolbar.tsx:91-208`, `graph-view.tsx:413,422`, `mindmap-view.tsx:444-452`, `home-view.tsx:28`, `relative-time.ts:6`, `right-panel.tsx:392` | Move strings into the message modules; one locale policy in `relative-time.ts`. | M |
| 22 | `handleSend` identity changes per streamed chunk (`messages` in deps) — children re-render per token. | `src/components/studio/views/use-ai-harness-chat.ts:164,329` | Read `messages` through the existing latest-ref; drop from deps. | S |
| 23 | Four view files within 12 LOC of the 500 cap; `mindmap-view.tsx` rebuilds a ~120-line recursive renderNode closure per state change. | `editor-claims-panel.tsx` (488), `library-entities.tsx` (485), `mindmap-view.tsx` (484), `graph-view.tsx` (483) | Extract memoized `MindMapNode`; `useCallback` the graph-toolbar handlers. | M |
| 24 | Research snippet cap `3000` is a bare magic number; fetched web content enters the system prompt unfenced (untrusted-content isolation concern of the local-chat policy). | `src/lib/ai/research.ts:276` vs `:5` | Extract `RESEARCH_SNIPPET_MAX_LENGTH`; fence fetched content as untrusted. | S |
| 25 | OpenRouter/Ollama adapters duplicate request construction between `send`/`sendStream` (~60 lines). | `src/lib/ai/providers.ts:180-243,267-329` | Extract per-adapter `buildRequest(request, {stream})`. | S/M |
| 26 | Dead code: throwing hydration wrapper `mergeHydratedState` + `HydrationRejectedError` referenced only by tests; `STUDIO_AI_TOOLS` imported by nothing but its own test. | `src/lib/studio/hydration.ts:102,222`; `src/lib/ai/tools.ts` | Delete or move to test helpers; keep the AI tools only if the tool-calling feature is imminent. | S |
| 27 | Magic numbers / weak invariants: `useStats` `.slice(0, 5)`; `buildSeedState` clones only 3 of the seed keys while its header promises full cloning; encrypted-reader copy hardcodes "600k iterations" instead of interpolating `PBKDF2_ITERATIONS`; skill rules (300-char budget) duplicated across dks-cli and `agent-surface.py` with no parity test; `CLI_VERSION`/`SERVER_VERSION` hand-synced outside `propagate-version.sh`. | `store.ts:358`, `seed-state.ts:59-63`, `src/lib/export/encrypt.ts:166`, `packages/dks-cli/src/commands/skills.ts:18`, `packages/dks-mcp/src/server.ts:17` | Extract constants; extend the clone or add a type-level guard; interpolate the copy; shared fixtures for the parity test; verify versions in `check-doc-consistency.mjs`. | S each |

### Clean areas (verified, no action)

`.github/workflows/` (SHA-pinned actions, per-job permissions/timeouts, injection-safe env indirection, enforced by gates); `scripts/` (shellcheck-clean, fail-soft fallbacks); the CLI's thin-command discipline; graph hot-path memoization; the editor draft/unmount-flush patterns; snapshot validation and encryption round-trip tests.

## Execution order (proposed)

1. **Wave 1 — backup correctness (findings 1–2, P1): DONE** — merged as
   squash commit `3dfed037` (PR #1382, verified ancestor of `main`). Core now accepts the studio's REQUIRED/OPTIONAL payload split
   (including `data/searches.json`) and binds the same AES-GCM AAD as the
   studio's `archive-crypto.ts` on decrypt; the test fixture encrypts
   studio-style. Fail-first verified: with the old core, 3 new tests fail
   (`packages/dks-core/src/backup.test.ts`, `src/lib/backup/archive.test.ts`
   cross-package round-trip: studio `buildBackupArchive` → core
   `verifyBackupArchive`, plain + encrypted). The crypto layer moved to
   `packages/dks-core/src/backup-crypto.ts` (constants re-exported from
   `backup.ts`; public surface unchanged) after the pre-commit file-size gate
   correctly blocked a 531-line `backup.ts`. Finding 3 (shared verifier)
   remains open as its own follow-up — the round-trip tests make the later
   refactor safe.
2. **Wave 2 — test determinism (finding 4, P1): DONE** — merged as squash
   commit `25435211` (PR #1385, verified ancestor of `main`). The per-file `fake-indexeddb/auto` imports are replaced by
   `src/test/fake-idb.ts`, a source-file helper Vitest re-evaluates per test
   file, installing a fresh IDB factory plus the full constructor-globals set
   (`IDBObjectStore` etc. — tests spy on their prototypes). The singleton that
   `/auto` cached per worker (external node_modules are shared across files)
   was the leak vector. `resetCanonicalStorageForTests` additionally drains
   the write queue and deletes the database until a read-back is empty
   (bounded `RESET_DRAIN_ROUNDS`), closing the straggler-write recreates-the-
   DB race (finding 18, partial). A/B under 10 back-to-back full-suite runs:
   baseline 7 failures in 3/10 runs, all concentrated in `canonical-storage`
   (the cross-file leak signature); post-fix 4 scattered single-test
   failures that all pass 8/8 in isolation. The four, named, with mechanism:
   `at-rest-unlock` "requires 16 characters…" and `at-rest-workspace`
   "encrypts the corpus…" — a straggler write from the previous test landing
   after reset (finding 18; the recurring pair), `canonical-storage`
   "leaves an older supported version…" / "lets two tabs read…" — within-file
   write-queue ordering (finding 18), and `use-filtered-entities` "sorts
   returned matches…" — search-debounce timing under contention, no IDB
   involvement (recorded here because it surfaced only under the synthetic
   10× stress load; CI's single run has not hit it). The remaining
   within-file queue semantics stay open under finding 18. CI runs the suite
   once per push in a fresh environment.
3. **Wave 3 — interaction P1s (findings 5–6, S each): DONE** — merged as
   squash commit `e3e45780` (PR #1387, verified ancestor of `main`).
   Finding 5: `useOverlayFocus` tracks `hasOpenedRef`; the
   closed branch returns early until a real open cycle has happened, so
   permanently-closed overlays (command palette, shortcuts dialog, mobile
   drawer) and the editor claims panel no longer yank focus to `<body>` on
   mount. Regression coverage in `overlay.test.tsx` (mount-closed does not
   steal focus; open moves focus in; close restores). The pre-existing
   shared-primitives fallback test needed keyed fragment children — its
   unkeyed JSX-shape change remounted the Overlay, and its `tabindex`
   assertion had been silently relying on the buggy mount-time
   `body.focus()`. Finding 6: the mind-map treeitem keydown ignores
   Ctrl/Meta/Alt-modified keys so Ctrl/Cmd+Enter reaches only the canvas
   add-child handler while Shift keeps moving focus (Arrow*/Home/End are
   treeitem-handled; review feedback narrowed the first broad guard that
   swallowed Shift). Verified with and without the guard: the new
   mind-map tests fail against the defective variants. Finding 21's
   mind-map hint strings are left for wave 5.
4. **Wave 4 — P2 batches** grouped by area (search worker protocol; cross-tab
   merge; AI error taxonomy + tools guard; export constants + Markdown
   round-trip; shared abort module; FsPort extraction; write-queue tests).
   Batch A (findings 9–12, 14, 15, 20 — the S-sized AI/export/UI fixes) DONE
   in the PR carrying this update; batches B and C landed in follow-up PRs
   (#1408–#1415); finding 18 is closed below.
   Finding 18/19 update (2026-12-21, plan 271 / #1395 / PR #1418): the session-routing
   split (`canonical-storage-write-routing.ts`, 117 LOC) landed in #1412, and
   directed in-flight queue coverage now lives in
   `canonical-storage-write.test.ts` (5 tests): deferred hold of write A, B
   queued, waiter attached, C enqueued during the drain (FIFO order, no early
   waiter, latest durable content); rejection tail; reset drain; lock acquired
   mid-flight; session routing at each write's turn. All deterministic, no
   sleeps. Broken-drain mutation (single `return await writeQueue`) fails 2/5
   tests; restored 5/5 green. Studio suite × 8 consecutive runs: 8/8 green,
   90 files / 1155 tests each, zero residual failures. Production-build
   browser shadow: 250-entity corpus fingerprint `4f1ab9be…` matched across
   root reload; hash-reload mismatch filed as [Plan 272](272-view-hash-reload-overwrites-corpus-2026-12-21.md)
   and recorded in [Plan 271](271-storage-write-queue-tests-2026-12-21.md).
5. **Wave 5 — P3 polish** in opportunistic batches alongside touching files.

### Issue implementation records

- **Finding 8 / #1396 — PR #1431 (2026-12-22).** Cross-tab broadcasts now use
  `partializeCrossTabState`: corpus, canvas and shared lists remain synced;
  chat, proposals and per-tab view fields remain persisted locally but are
  omitted from BroadcastChannel payloads. The inbound patch already ignored
  those local-only fields, and a new storage-event regression proves a stale
  whole-state snapshot cannot overwrite them. Verification: `cross-tab.test.ts`
  33/33, related cross-tab/hydration suites 58/58, `tsc --noEmit -p tsconfig.test.json`
  clean, and the pre-commit
  quality gate green. Existing union/tombstone tests cover concurrent shared
  list edits and stale deletion replay. No separate production canary was
  run; CI and the PR preview are the canary evidence for this payload-only
  change.

- **Finding 7 / #1397 — PR #1432 (2026-12-22).** Worker requests and replies
  now carry `corpusRevision`; changed corpus references invalidate older
  queries, reset/lock clears both retrieval caches, and worker errors force a
  re-seed. Chat fallback reads the latest store corpus. Verification: 80/80
  focused worker/revision/chat/store tests, app/test/E2E typechecks and lint
  clean, and the retrieval benchmark passed (339 ms test wall time; cold-build,
  cached-latency and speedup thresholds). Transfer assertions cover repeated
  references and an edited claim; the benchmark measures one cold build plus 30
  cached queries. A local Chromium canary was attempted but the Playwright
  browser binary is absent, so no local browser pass is claimed. CI E2E passed
  in 9m8s, including the revisioned worker probe and the browser suites.

- **Findings 13 and 25 / #1400 — PR #1433 (2026-12-22).** The shared abort
  helpers and provider request builders landed in PR #1412; this PR adds the
  remaining acceptance evidence without changing production code. New tests
  cover late settlement, normal-error and normal-resolution listener cleanup,
  and actual OpenRouter/Ollama adapter fixtures in both ordinary and streaming
  modes. Verification: 137/137 related abort/provider/embedding/local-adapter
  tests, test and app typechecks clean, and lint green. Existing embedding
  coverage proves one shared model load across superseded queries, and provider
  error tests preserve caller-specific AbortError and error-code mapping.

- **Finding 24 / #1401 — PR #1434 (2026-12-22).** Prompt assembly now separates
  trusted system instructions, delimited source data, and trusted citation
  instructions in both sync and async builders. `buildSystemPrompt*` returns
  trusted instructions only; `buildContextPrompt*` exposes source data, and
  `buildMessages*` sends that data in a user-role context message. The new wire
  tests failed 4/4 before the fix and now cover hostile titles, delimiter
  injection, instruction-like content, the named 3000-character limit, failed
  fetches, citations, and sync/async parity. Trusted-only system builders no
  longer retrieve source data they would discard. Verification: 405 AI/search
  tests passed (3 existing model-eval skips), context benchmark passed, app/test
  typechecks and lint clean. Callers needing retrieved text must use the context
  or complete-message builders; this API migration is recorded in the PR.

- **Findings 21–23 / #1402 — PR #1435 (2026-12-22).** Graph-toolbar and
  remaining mind-map copy now use message catalogs with default-English
  compatibility and catalog-sentinel coverage. Home/right-panel/relative-time
  locale policy landed independently in PR #1430 (`008823d`), which is merged
  into this branch rather than duplicated. Existing stable send-callback and
  memoized-node implementations are retained: a new immediate-retry test proves
  current history before the first render commits, and the node profile records
  one initial render, zero for unrelated selection churn, and one more when the
  row becomes selected. Verification: 148 focused graph/mind-map/chat tests,
  app/test/E2E typechecks, lint, and the pre-commit quality gate green. Targeted
  local E2E across all configured browser/device projects passed 40 tests with
  2 existing skips in 1.6m, covering accessible names, keyboard navigation,
  selection, focus restoration, and frame timing; final CI evidence is recorded
  in the PR. Codacy's dynamic message-lookup finding was removed with an
  explicit layout translation helper.

- **Findings 26 and 27 / #1403 — PR #1436 (2026-12-22).** The public/dynamic
  audit confirms hydration wrappers are confined to `src/test/hydration-helpers.ts`;
  `STUDIO_AI_TOOLS` and `executeStudioTool` have no production or dynamic
  importers and are not exported from `src/lib/ai/index.ts`. They remain
  available pending the tool-calling roadmap decision, with their 12 supported
  behavior tests retained. Existing whole-object seed cloning and mutation
  isolation, `RECENT_ENTITIES_LIMIT`, PBKDF2-derived reader copy, and shared
  CLI/Python skill-boundary fixtures were verified rather than reimplemented.
  `check-doc-consistency.mjs` now also compares CLI name/version and MCP version
  with their package manifests. Intentional `0.0.0` CLI and MCP mutations each
  exited 1 with the expected drift message; restored sources passed again.
  Verification: 85 focused root/CLI/MCP tests, app/test/E2E typechecks, lint,
  docs consistency, and the pre-commit quality gate green.

## Quality gates

- Every wave: `pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run build` green, zero warnings.
- Findings 1–2: a cross-package test (studio-built archive verified by core) is the falsifiable exit criterion.
- Finding 4: 8 consecutive clean `vitest run src/lib/studio` runs post-fix.
- UI changes: `pnpm run test:e2e`.
- Persistence-adjacent changes (7, 8, 18, 19): shadow + canary per the delivery lifecycle.

## Follow-ups

- Finding 3 (shared verifier) may be split into its own plan if the AAD fix lands first — the round-trip tests from 1–2 make the later refactor safe.
- `src/lib/ai/tools.ts` dead-code decision should wait for the tool-calling feature roadmap call.
- View-hash reload overwrites the canonical IndexedDB corpus with seed state (found during plan 271's browser shadow check) — filed as [Plan 272](272-view-hash-reload-overwrites-corpus-2026-12-21.md).
