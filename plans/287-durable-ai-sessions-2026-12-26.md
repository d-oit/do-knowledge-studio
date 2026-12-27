# Plan 287 — Durable AI Harness sessions (#1446)

Status: **In progress** — PR 1 (foundation)

## Problem

AI Harness conversations live only in `useState` inside `use-ai-harness-chat.ts`.
Navigation, remount, or reload erases expensive investigations. There is no
session ID, no switcher, no durable transcript, no restore boundary. Users
cannot separate research threads, compare provider answers later, or
deliberately discard a working session.

## PR breakdown

### PR 1: Domain model + IndexedDB session repository (foundation)

- **`src/lib/studio/ai-session-types.ts`** (new): `AiSessionDescriptor`,
  `AiTurn`, `AiSessionDraft` types. Schema-versioned. Provider secrets and
  decrypted keys are explicitly excluded from persisted descriptors.
- **`src/lib/studio/ai-session-repository.ts`** (new): IndexedDB repository
  (`dks-ai-sessions` database) with create/list/get/rename/delete/addTurn
  operations. Bounded upsert. Follows `canonical-storage-idb.ts` patterns
  (single-flight open, transient failure recovery).
- Unit tests for repository CRUD, migration, and failure injection.

### PR 2: Session list/switcher UI + store integration

- Zustand store slice for active session ID (workspace metadata).
- Session list panel component: create/rename/switch/delete.
- Wire into AI Harness view: load messages on switch, save on turn complete.
- "Save this session" affordance with visible default retention behavior.

### PR 3: Draft persistence + stream safety + export

- Draft input persisted separately with revision tracking.
- Stream completion guard: abort stale streams on session switch; prevent
  cross-session leakage.
- Export session as JSON/Markdown (opt-in).
- Encrypted session bodies respect workspace lock/unlock.

### PR 4: E2E tests

- Real-browser: reload persistence, session switching, stream safety,
  delete, export, encrypted lock/unlock.

## Design constraints (from issue)

- One typed IndexedDB repository — not a `sessionId`-prefixed store explosion,
  not a second corpus in localStorage.
- Saving an AI transcript must NOT automatically make it a Studio entity, add
  it to chat sources, or share it with WebRTC peers.
- No provider secrets or decrypted key handling in persisted descriptors.
- No automatic semantic indexing of private transcripts.
- No `sessionStorage` as durable history.

## Files (PR 1)

| File | Change |
|------|--------|
| `src/lib/studio/ai-session-types.ts` | NEW — domain types |
| `src/lib/studio/ai-session-repository.ts` | NEW — IndexedDB repository |
| `src/lib/studio/ai-session-repository.test.ts` | NEW — unit tests |
