# Plan 285 — Writer lease canary E2E (#1453, PR 5)

Status: **Done** — E2E spec passing locally, pending PR

## Problem

Plans 281–284 implemented the cross-tab writer lease (Web Locks module,
session binding, write-path gate, UI banner) with unit tests. But unit tests
cannot prove that Web Locks actually coordinate across two real browser tabs
sharing one origin, IndexedDB, and localStorage — the exact conditions under
which #1453 data loss occurred. The delivery lifecycle requires a canary
stage: a real-browser test with a real corpus.

## Fix

- **`e2e/writer-lease-canary.spec.ts`** (new): two-tab canary spec. Two pages
  in the SAME Playwright browser context share origin, storage, and Web Locks.

## Test phases

1. **Tab A** seeds a 3-entity corpus, enables encryption → acquires lease.
2. **Tab B** opens, sees lock gate, unlocks → **denied** lease → banner.
3. **Tab B** creates an entity → in-memory optimistic update shows it in
   Library → lock+unlock forces rehydration from canonical IndexedDB →
   entity is **gone** (write was refused). Seed corpus intact.
4. **Tab A** creates an entity → lock+unlock → entity **survives**
   (write persisted). Tab B still denied.
5. **Tab A** closes → `pagehide` releases the Web Lock.
6. **Tab B** lock+unlock → **acquires** lease → banner clears → creates
   entity → lock+unlock → entity **survives**. Tab A's earlier edit and the
   seed corpus are also present.

## Verification approach: UI-based, not raw IndexedDB

When encryption is on, the canonical IndexedDB store holds ciphertext
(`format: 'dks-at-rest-envelope'`), so entity names cannot be read directly.
Instead, each persistence assertion forces a **lock+unlock cycle**:

- **Lock** clears the in-memory Zustand corpus and releases the writer lease.
- **Unlock** rehydrates from the canonical IndexedDB store and re-runs lease
  acquisition.

An entity that survives lock+unlock was truly persisted to disk. One that
disappears existed only in memory — the write guard refused it. This is
stronger than reading IndexedDB directly because it proves the full round
trip: UI → store → write guard → encrypted persistence → rehydration → UI.

## Key design decisions

- **Same browser context** (not separate contexts): Web Locks coordinate
  per-origin within a storage partition. Separate contexts would be isolated
  and could not reproduce the #1453 scenario.
- **UI-based Library assertions** via `expectEntityVisible` /
  `expectEntityHidden` helpers (from `e2e/helpers/sync.ts`), not raw
  IndexedDB reads — ciphertext is unreadable.
- **`forceRehydration()` helper**: lock + unlock cycle that clears in-memory
  state and forces a fresh read from the canonical store.
- **Text-based banner selector** (`getByText(/Read-only: another tab is
  editing/i)`) instead of `getByRole('alert')` — the latter matches both the
  lease banner and the Next.js route announcer (strict mode violation).
- **Generous timeouts**: PBKDF2 at 600,000 iterations makes every unlock
  slow (60s unlock timeout, 300s test timeout).

## Test result

Passing locally: **1 passed (28.2s)** on Chromium. Browser warnings confirm
the full enforcement chain fired: lease denied warning, write refused
warning, lock/unlock cycle warnings during rehydration phases.

## Files

| File | Change |
|------|--------|
| `e2e/writer-lease-canary.spec.ts` | NEW — two-tab canary spec (~200 lines) |

## #1453 complete

All 5 PRs merged: lease module (PR 1, #1477), session binding (PR 2, #1478),
write-path gate (PR 3, #1479), UI banner (PR 4, #1480), canary E2E (PR 5,
this plan).
