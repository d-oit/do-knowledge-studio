# Plan 242 — Product improvements and new features

- **Date:** 2026-12-05
- **Status:** Analysis complete; Wave 0 and Wave 1 implemented and verified 2026-12-06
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
