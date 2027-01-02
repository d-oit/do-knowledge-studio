# Plan 301 — File-bundle share boundary follows the sync scope (#1448)

**Status**: In progress — PR open
**Issue**: #1448 (remaining byte-level acceptance criteria)
**Related**: Plan 290, Plan 292, ADR 064, `plans/ADRs/063-*`

## Problem

#1448's status note records the delivered application-layer boundary and lists
what stayed deferred. One of those deferrals was concrete and narrow: *"criterion
2 (byte-level — raw out-of-scope payloads can remain in the legacy shared Y.Doc/
replica **and file bundle**)"*.

The room path was fixed in Plan 290 — `src/lib/sync/bridge.ts` filters through
`src/lib/sync/scope.ts` before anything enters the Y.Doc. The file fallback was
not: `src/components/studio/views/sync-file-panel.tsx` passed `state.entities`
and `state.claims` straight into `buildSyncBundle`. So a user who deliberately
narrowed their scope to a subset, then used the documented file fallback for a
blocked network, wrote a `.dksb` file containing the entire library — the exact
exfiltration the scope UI promises against, through the one surface the scope
never reached.

## Change

One composition point, used by the share surface:

- **`selectRecordsForShare(entities, claims, scope)`** in `src/lib/sync/scope.ts`
  returns the entities and claims a share may carry plus the excluded counts. It
  delegates to the same `filterEntitiesByScope` / `filterClaimsByScope` the room
  path uses, so there is no second filtering implementation to drift. The claim
  filter is applied against the **full** entity list: `filterClaimsByScope`
  resolves each claim's parent through the scope closure, so passing the already
  filtered list would derive the identical closure more slowly.
- **`SyncFilePanel`** subscribes to `syncScope` and exports the selected records
  only. It refuses outright when the scope shares nothing:
  - `local-only` → explicit refusal (`syncFile.error.localOnlyScope`), because an
    empty bundle would be a file the user believes carries their library;
  - `selected` with no resolvable id → explicit refusal
    (`syncFile.error.emptyScope`), fail-closed rather than silently empty.
- **Visible counts** before export: `"This bundle carries 1 of 2 entities and 1
  claims, following your sync scope."` plus an excluded line when the scope
  withholds records (`data-testid="sync-file-scope-summary"`). The issue asks for
  included/excluded counts on every share surface; the room path already had
  them, the file path did not.

`buildSyncBundle` itself stays pure and store-free — the selection happens at the
call site, which is why the helper takes the scope as a parameter (default: the
active store scope) and is directly testable.

### Import is deliberately unchanged

A bundle's records merge into the canonical corpus regardless of the active
scope. Scope governs what **leaves** the device; reception is a separate concern
(no promotion into a share happens on import, because export is now scoped).
Filtering on import would silently drop records a user asked to receive and would
confuse "merge" with "re-share". Recorded as F1 below for the day directive
semantics change.

## Evidence

- `src/lib/sync/scope-share.test.ts` — 6 cases: `all` shares everything;
  `local-only` withholds everything; `selected` shares the entity **and its link
  closure** while the unrelated entity stays home; an unknown selected id fails
  closed; a claim whose parent is outside the corpus is excluded; the helper
  reads the store scope when none is passed.
- `src/components/studio/views/sync-file-panel.test.tsx` — 4 new cases: the
  exported bytes contain only the shared entity/claim and do **not** contain the
  private entity's name anywhere; the summary and excluded counts render;
  `local-only` refuses without writing a file; an unresolvable selection refuses.
- **Fail-first, two mutations** (each restored):
  - making `selectRecordsForShare` ignore the scope (`[...entities]`,
    `[...claims]`) fails **8 of 13** tests — the five semantic cases, the export
    content case, the counts case and the empty-selection refusal;
  - removing the `local-only` refusal fails the refusal case (1 failure).
- `pnpm run lint`, `pnpm run typecheck`, `pnpm run typecheck:test` clean on the
  changed tree.

## What this does NOT close in #1448

Still deferred, unchanged by this plan: isolated per-workspace Y.Docs (criterion
1), the persisted scope manifest / schema migration (criterion 6), and the raw
out-of-scope bytes that can remain in a **legacy `all`-mode** shared Y.Doc or
already-written file from before this change. This plan closes the file-bundle
half of criterion 2 for shares written from now on; it cannot rewrite a file that
already left the device.

## Files

| File | Change |
| --- | --- |
| `src/lib/sync/scope.ts` | `ShareScopeSelection` + `selectRecordsForShare` |
| `src/components/studio/views/sync-file-panel.tsx` | Export the scoped records, refuse empty/local-only shares, show counts |
| `src/lib/i18n/messages/sync.ts` | `scopeSummary`, `scopeExcluded`, `error.localOnlyScope`, `error.emptyScope` |
| `src/lib/sync/scope-share.test.ts` | New: selection semantics |
| `src/components/studio/views/sync-file-panel.test.tsx` | Scope-aware export, counts, refusals |

## Follow-ups

- **F1** — Scope on **import** (reception policy) is not defined; today a bundle
  merges regardless of the active scope. Needs a decision before changing.
- **F2** — Add a real-browser case to `e2e/sync-scope-isolation.spec.ts` that
  downloads a bundle with a narrowed scope and asserts the private name is absent
  from the file bytes (the component test asserts the download payload; a browser
  run would also cover the `download` event).
- **F3** — The persisted scope manifest (criterion 6) is still session-only; the
  file panel's counts therefore reset to `all` after a reload.
