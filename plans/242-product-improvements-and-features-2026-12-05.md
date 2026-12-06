# Plan 242 — Product improvements and new features

- **Date:** 2026-12-05
- **Status:** Analysis complete; Wave 0 implemented and verified 2026-12-06
- **Goal:** Choose the next product work from observed UX gaps, unfinished capabilities, and local-first differentiation rather than add more disconnected views.

## Evidence and scope

- Inspected the running app with the sample library at desktop (1280×577) and mobile (390×844), including Home, Editor, Library, Graph, Chat, and Export.
- Traced the corresponding source, persistence schemas, search paths, recent Plans 236–241, and ADRs 048 and 058–060.
- Excluded existing or already planned capabilities: quick capture/share target, automatic backups, saved searches, graph snapshots/comparison, synthesis review, voice input, and revision history.
- Market check: [Obsidian's roadmap](https://obsidian.md/roadmap) emphasizes quick capture, structured Bases views, MCP, multiplayer, and PDF annotation. [Anytype](https://doc.anytype.io/) emphasizes typed objects, relations, multiple views, offline use, and encrypted sync. DKS should not clone either; its claims, provenance, local retrieval, and TRIZ workflows are the differentiators.

## Wave 0 — Correctness and trust before new surfaces

| Priority | Improvement | Evidence | Falsifiable exit criterion |
|---|---|---|---|
| P1 | Scope chat scrolling to the message list — **Done** | `scrollIntoView` walked every scrollable ancestor. It is replaced by a transcript-only `scrollTo` in `src/components/studio/views/chat-view.tsx:43-60`. | Browser: after a local answer, the shell stayed at `scrollTop 0`, `main` stayed at 64 px, and the transcript scrolled to its own bottom (596/557). Regression test in `chat-view.test.tsx` asserts `scrollTo` is used and `scrollIntoView` is never called. |
| P1 | Keep mobile recent-work titles readable — **Done** | Titles received 41–81 px at 390 px wide because a badge and timestamp shared the row; long names truncated after four characters. | `src/components/studio/views/home-view.tsx:70-100` now gives the title the full column, with description and badge/time on their own rows. Browser: title width rose to 264 px; all sample titles read in full or wrap to two lines. |
| P1 | Make local chat answers query-focused — **Done** | The old reply quoted only `results[0].snippet`, truncated mid-sentence. | `buildLocalChatReply` (`src/lib/studio/slices/chat-slice.ts:179`) now quotes the best-matching sentence from up to three sources, strips a repeated title, and states when no passage answers the question. Browser: "What is TRIZ useful for?" returned three distinct, relevant source excerpts instead of one generic definition. |
| P1 | Revisit the plaintext semantic-cache exception — **Done** | The snapshot persists every document's `fullText`. ADR 048 accepted it as rebuildable and cleared it only on lock, leaving plaintext after enabling encryption or a crash. | **Decision: no persistent semantic cache while at-rest encryption is enabled.** `src/lib/search/semantic-cache.ts:120,153` refuses reads and writes and discards a pre-encryption record; `src/lib/studio/at-rest-workspace.ts:296-302` clears it during enable. Test covers the enabled and disabled states. |

**Verified with no change needed:** navigation already exposed exactly one `aria-current="page"` on Home and Editor in the live app (`src/components/studio/sidebar.tsx:113`, `src/components/studio/mobile-drawer.tsx:131`). The earlier duplicate-active finding came from a condensed accessibility snapshot and is withdrawn.

### Wave 0 verification (2026-12-06)

- Targeted and full unit suites pass (`pnpm run test`, including workspace packages); `pnpm run typecheck` and ESLint pass.
- Browser checks used the managed preview at desktop 1280×800 and mobile 390×844 against the sample library.
- Not covered: Playwright E2E (not run) and the production build. The scroll regression is unit-tested; the browser measurements above are from the development server.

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

1. ~~Land Wave 0 as one correctness pass~~ — done 2026-12-06.
2. Ship **Today + templates + claim review** as the next user-visible milestone.
3. Improve retrieval with **aliases + related entities**, then add library health.
4. Choose **custom structured types** as the next strategic investment; defer attachments until their backup/sync/recovery contract is designed.

Do not prioritize another export format, a native mobile shell, real-time collaboration, or the deferred localhost/WebMCP bridge in this cycle. They add surface area without addressing the observed activation, retrieval, and maintenance gaps.
