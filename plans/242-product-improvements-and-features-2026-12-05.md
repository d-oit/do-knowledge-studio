# Plan 242 — Product improvements and new features

- **Date:** 2026-12-05
- **Status:** Analysis complete; implementation not started
- **Goal:** Choose the next product work from observed UX gaps, unfinished capabilities, and local-first differentiation rather than add more disconnected views.

## Evidence and scope

- Inspected the running app with the sample library at desktop (1280×577) and mobile (390×844), including Home, Editor, Library, Graph, Chat, and Export.
- Traced the corresponding source, persistence schemas, search paths, recent Plans 236–241, and ADRs 048 and 058–060.
- Excluded existing or already planned capabilities: quick capture/share target, automatic backups, saved searches, graph snapshots/comparison, synthesis review, voice input, and revision history.
- Market check: [Obsidian's roadmap](https://obsidian.md/roadmap) emphasizes quick capture, structured Bases views, MCP, multiplayer, and PDF annotation. [Anytype](https://doc.anytype.io/) emphasizes typed objects, relations, multiple views, offline use, and encrypted sync. DKS should not clone either; its claims, provenance, local retrieval, and TRIZ workflows are the differentiators.

## Wave 0 — Correctness and trust before new surfaces

| Priority | Improvement | Evidence | Falsifiable exit criterion |
|---|---|---|---|
| P1 | Scope chat scrolling to the message list | `ChatView` calls `scrollIntoView({ block: 'end' })` at `src/components/studio/views/chat-view.tsx:272-274`. In the browser, one suggested prompt changed the outer `.h-dvh` container's `scrollTop` to 366 and moved `main` 302 px above the viewport. | A Playwright regression fails on the current build, then proves the shell, navigation, and page heading remain fixed while only the transcript scrolls after short and long answers. |
| P1 | Expose exactly one active navigation item | `src/components/studio/sidebar.tsx:154-170` independently marks the `/` route and active hash view current. The live Editor exposed both Home and Editor with `aria-current="page"`. | Desktop and mobile navigation each have one current item after every view transition; the accessible active-item test covers Home and hash routes. |
| P1 | Keep mobile recent-work titles readable | The single-line flex row at `src/components/studio/views/home-view.tsx:59-88` truncates titles to a few characters at 390 px while badges and timestamps remain visible. | At 320, 390, and 768 px, entity names wrap or occupy their own row, metadata does not force truncation, and targets remain at least 44 px. |
| P1 | Make local chat answers query-focused | The fallback at `src/components/studio/views/chat-view.tsx:333-375` concatenates the first result's truncated description. Asked what TRIZ is useful for, the live app returned a generic matrix definition rather than uses. | Retrieval fixtures prove relevant sentence extraction, per-source citations, multi-source synthesis, and an explicit insufficient-evidence answer without any remote request. |
| P1 | Revisit the plaintext semantic-cache exception | `src/lib/search/vector-store.ts:283-315` persists every document's `fullText`; `src/lib/studio/at-rest-workspace.ts:404-410` clears it on lock, not when encryption is enabled. ADR 048 explicitly accepts this rebuildable plaintext surface, so this is a hardening decision, not an undocumented leak. | Choose encrypted cache or no persistent cache while at-rest encryption is enabled; reconcile ADR 058, and prove reload/crash recovery leaves no corpus plaintext in IndexedDB. |

## Wave 1 — Finish the daily knowledge loop

These are the best first features because substantial domain logic already exists but has no production UI.

### Daily notes and entity templates

- `src/lib/studio/daily-notes.ts:19-67` defines templates and stable daily-note IDs/titles, but production references stop at that module.
- Add **Today** to Home and the command palette, an atomic get-or-create store action, and a template picker in Editor.
- Resolve same-note concurrency across tabs and preserve random IDs for ordinary entities. Add only the persisted fields the workflows need.
- **Exit:** create/reopen today's note across reloads and two tabs, instantiate a template without overwriting edits, import/export it, and complete the flow offline at mobile width.

### Claim review queue

- `src/lib/studio/daily-notes.ts:72-85` already implements review intervals and due dates, but no view or store action consumes them; `ClaimSchema` has no review-state fields.
- Add a Library filter and focused review queue for due, stale, unverified, and conflicting claims. Record review outcomes with additive, optional schema fields and source-linked verification.
- **Exit:** a due-claim fixture moves through the expected intervals after verify/reject actions, survives reload/export/restore, and never silently changes trust status.

**Why first:** these features create repeat usage and strengthen DKS's claim/provenance model without a backend or a new greenfield subsystem.

## Wave 2 — Retrieval that reduces manual filing

### Alias-aware search and related entities

- `Entity.aliases` is persisted at `src/lib/studio/types.ts:43`, but the lexical document builders in `src/lib/studio/store.ts` and `src/lib/search/retrieval.ts` omit it.
- Add aliases to PWA and `dks-core` indexing, expose alias editing in Advanced fields, and test equivalent ranking across app, CLI, and MCP.
- Add **Related entities** to the inspector using the existing `semanticSearch` fallback in `src/lib/search/vector-store.ts:402-430`; label lexical fallback honestly and suppress self/duplicate results.
- **Exit:** an alias-only query finds the intended entity in every adapter, and related-entity fixtures return relevant results both with and without the embedding model.

### Library health and safe cleanup

- Surface broken links, orphan entities/claims, near-duplicate names, unused tags, and stale claims before export fails validation.
- Reuse the existing atomic merge action at `src/lib/studio/slices/entities-slice.ts:187-219`; require a preview and an undoable/backup recovery path.
- **Exit:** a malformed real-corpus fixture produces actionable findings, merge preserves claims/links/revisions, and cancel or failed validation changes nothing.

## Wave 3 — Strategic additions after the loop is strong

| Feature | Value and boundary | Required design work |
|---|---|---|
| Custom entity types, properties, and saved views | Structured research without forcing every project/person/source into the same fields; complements Plan 241 rather than replacing full-text saved searches. | Schema migrations, type registry persistence, validation, per-type templates, table/calendar views, OKF compatibility, and an ADR. |
| Attachments and source annotation | PDF/image/audio evidence attached to entities and claims would make DKS a research workspace rather than note-only storage. | The unused storage/hashing/quota layer at `src/lib/studio/attachments.ts` is only a start; define editor UI, citation anchors, export/backup inclusion, sync policy, eviction behavior, and real-corpus recovery tests. |
| Named chat sessions and complete durable backups | Preserve research conversations and synthesis decisions, not only the final corpus. | Extend the backup format with optional bounded chat/synthesis/revision payloads, retention controls, restore preview, and privacy disclosure. This carries forward Plan 237's recorded backup follow-up. |
| Graph evolution playback | Differentiated way to understand how a research topic changed, using existing revisions and graph snapshots. | Start with two saved snapshots and a bounded timeline; do not promise full revision playback until the 5k-node performance gate passes. |

## Recommended sequence

1. Land Wave 0 as one correctness pass; do not offset new feature work against navigation, scrolling, or plaintext-at-rest risks.
2. Ship **Today + templates + claim review** as the next user-visible milestone.
3. Improve retrieval with **aliases + related entities**, then add library health.
4. Choose **custom structured types** as the next strategic investment; defer attachments until their backup/sync/recovery contract is designed.

Do not prioritize another export format, a native mobile shell, real-time collaboration, or the deferred localhost/WebMCP bridge in this cycle. They add surface area without addressing the observed activation, retrieval, and maintenance gaps.
