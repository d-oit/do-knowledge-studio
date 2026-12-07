# Plan 242 — Product improvements and new features

- **Date:** 2026-12-05
- **Status:** Analysis complete; Waves 0–2 implemented and verified 2026-12-07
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

| Item | Status | Implementation |
|---|---|---|
| Today's note | **Done** | `src/lib/studio/slices/daily-slice.ts` adds `openDailyNote`, a get-or-create path keyed on the existing `daily-YYYY-MM-DD` identity, committed through `commitEntities` so creation is undoable and revision-recorded. Entry points: a **Today's note** button on Home and an *Open today's note* command in the palette. Browser: created once with the correct title and section scaffold; a second visit reopened the same entity. |
| Entity templates | **Done** | `src/lib/studio/entity-templates.ts` ships four presets (research note, meeting note, decision record, project brief) and `applyTemplateToDraft`, which fills only blank fields, merges tags case-insensitively, and changes the entity type only for a new draft. The picker is mounted in the editor for new entities. Browser: applying *Research note* filled description, body, and tag; typing a draft and then applying *Meeting note* kept the typed content and merged the new tag. |

### Claim review queue

- **Done.** `src/lib/studio/claim-review.ts` turns stored claims into review states and builds a due queue ordered disputes → unverified → verified, then by confidence. `recordClaimReview` routes through `updateClaim`, so a review is one undoable step with normal version bookkeeping.
- Persistence stays additive and optional: `Claim.lastReviewedAt?` and `Claim.consecutiveVerifications?`, both `.optional()` in `ClaimSchema` so hydration, export, and backup round-trips are unchanged (a `.default(0)` was rejected for exactly that reason).
- A **Review queue** section on Home lists the first three due claims with inline Verify/Dispute actions and expands to all. It renders nothing when the queue is empty.
- Verifying advances the interval (`1 → 3 → 7 → 14 → 30` days, capped); disputing resets it so the claim returns immediately. Confidence is never rewritten by a review.
- **Browser:** the seed library showed 5 due claims; verifying a disputed claim moved the count to 4.

**Why first:** these features create repeat usage and strengthen DKS's claim/provenance model without a backend or a new greenfield subsystem.

### Wave 1 verification (2026-12-06)

- `pnpm run test` (unit and workspace suites) and `pnpm run typecheck`, `pnpm run lint`, `pnpm run build`, `pnpm run docs:check`, and configured Markdown lint pass.
- Playwright, Chromium, 50 specs covering Home, editor, CRUD, chat Markdown, chat a11y, command palette, and keyboard navigation: all pass.
- The first E2E attempt on the Wave 0 PR failed `e2e/chat-markdown.spec.ts` because flattening excerpts to plain prose removed the Markdown structure the chat renders. Excerpts are now contiguous Markdown blocks (headings, quotes, lists preserved), and a derived description that duplicates the content is no longer quoted twice.
- Not covered: cross-tab daily-note creation is deterministic by id but not exercised in a two-tab E2E.

## Wave 2 — Retrieval that reduces manual filing

### Alias-aware search and related entities

| Item | Status | Implementation |
|---|---|---|
| Alias-aware indexing | **Done** | `packages/dks-core/src/pwa-retrieval.ts` adds `aliases?: readonly string[]` to `PwaEntityLike` and indexes aliases beside the name, so the PWA, `dks` CLI, and MCP adapter all match them through one engine. `src/lib/search/semantic-docs.ts` embeds them too, so hybrid search agrees with lexical. Browser: an entity named “Duplicate Probe” with alias `quasaralias` was the only result for a `quasaralias` library search. |
| Alias editing | **Done** | Aliases are edited as chips in the editor's **Metadata & source** group, added on Enter or the Add button and de-duplicated case-insensitively. They are part of the draft, including draft persistence (`EditorDraftSchema.aliases?`) and revision restore, and are written by `buildEditorEntity`. |
| Related entities | **Done** | `src/lib/studio/related-entities.ts` ranks the corpus by shared alias (5), tag (3), link in either direction (3), and shared title/description terms (1). It is synchronous and model-free on purpose. The inspector shows the top four with a plain-language reason and excludes entities already listed under Connections or Referenced by. Browser: “Research note on second brains” lists “Knowledge Graph Project — similar wording”. |

**Why not `semanticSearch` for Related:** the plan originally suggested reusing the vector store. It embeds on the main thread and may trigger a one-time model download, which is the wrong trade for an inspector that opens on every node selection. The lexical scorer is deterministic, testable, and offline. Embedding-backed similarity remains a possible follow-up once indexing moves off the UI thread.

### Library health and safe cleanup

- **Done.** `src/lib/studio/library-health.ts` reports links whose target no longer exists, claims whose entity was deleted, and duplicate titles matched case- and punctuation-insensitively. Errors (export-blocking) sort before warnings.
- The Home **Library health** panel renders nothing for a clean corpus, shows three findings with expansion, and offers **Merge into the first** for a duplicate pair behind a confirmation dialog. Merging reuses the existing atomic `mergeEntities`, which already folds claims, links, tags, and aliases and pushes one history entry, so Undo restores both records.
- Not reported: unused tags and stale claims. Staleness is better expressed by the review queue, and a tag used once is often intentional.
- **Browser:** two entities named “Duplicate Probe” produced one warning; merging cleared the panel and left one entity, with the merged name preserved as an alias.

### Wave 2 verification (2026-12-07)

- `pnpm run lint`, `pnpm run typecheck`, `pnpm run test` (3,822 app + 334 workspace tests), and configured docs/Markdown checks pass.
- Browser on the managed preview: alias search, alias chips, duplicate detection, merge confirmation, and the inspector's Related section were exercised against the sample library.
- `editor-view.tsx` is at 499 of the 500-line limit after extracting `use-editor-draft-fields.ts`; the next change to that file must extract a section rather than add to it.

## Wave 3 — Strategic additions after the loop is strong

| Feature | Value and boundary | Required design work |
|---|---|---|
| Custom entity types, properties, and saved views | Structured research without forcing every project/person/source into the same fields; complements Plan 241 rather than replacing full-text saved searches. | **Slice 1 done:** persisted `customEntityTypes` (`{id,label,tone}`), registry reconciliation after hydration, Settings add/remove with in-use protection, editor picker integration, ADR 062. Remaining: per-type properties, table/calendar views, per-type templates, `.dksb` carriage. |
| Attachments and source annotation | PDF/image/audio evidence attached to entities and claims would make DKS a research workspace rather than note-only storage. | The unused storage/hashing/quota layer at `src/lib/studio/attachments.ts` is only a start; define editor UI, citation anchors, export/backup inclusion, sync policy, eviction behavior, and real-corpus recovery tests. |
| Named chat sessions and complete durable backups | Preserve research conversations and synthesis decisions, not only the final corpus. | Extend the backup format with optional bounded chat/synthesis/revision payloads, retention controls, restore preview, and privacy disclosure. This carries forward Plan 237's recorded backup follow-up. |
| Graph evolution playback | Differentiated way to understand how a research topic changed, using existing revisions and graph snapshots. | Start with two saved snapshots and a bounded timeline; do not promise full revision playback until the 5k-node performance gate passes. |

## Recommended sequence

1. ~~Land Wave 0 as one correctness pass~~ — done 2026-12-06.
2. Ship **Today + templates + claim review** as the next user-visible milestone.
3. Improve retrieval with **aliases + related entities**, then add library health.
4. Choose **custom structured types** as the next strategic investment; defer attachments until their backup/sync/recovery contract is designed.

Do not prioritize another export format, a native mobile shell, real-time collaboration, or the deferred localhost/WebMCP bridge in this cycle. They add surface area without addressing the observed activation, retrieval, and maintenance gaps.
