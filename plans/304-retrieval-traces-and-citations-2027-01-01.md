# Plan 304 — Inspectable retrieval traces and resolvable citations (#1447)

**Status**: Implemented — committed locally, not pushed (integration pending)
**Issue**: #1447 — Inspectable retrieval traces and resolvable citations for AI
answers
**Related**: #1038/#1401 (untrusted-content isolation, already delivered),
`src/lib/ai/research.ts` (`wrapUntrusted`), #78 (local citation-first surface),
Plan 287 (durable AI sessions), Plan 293 (answer/citation eval)

## Problem

`src/lib/ai/context.ts` formatted retrieved matches as `name [tags]: snippet` in
one untrusted block. It dropped the `entityId`/`claimId`/`sourceUrl` the
`SearchResult` already carries, so a generated answer could name "Project Atlas"
with no stable identity behind it, and the harness had no independent way to
check that an entity mentioned in a reply was actually retrieved.
`formatLocalContextFromResults` was shared by provider responses, and
`ai-harness-chat.tsx` rendered only `ChatMessage.content` plus provider
metadata. Nothing distinguished *retrieved source*, *model-cited source*, and
*model-invented string*.

## Goal

Every augmented answer carries a `RetrievalTrace`: what was retrieved, why
(score/rank/served ranking signal), what actually reached the prompt, and what
the model cited — with stable `dks:` tokens that resolve to an immutable record
id (plus canonical source URI when one exists) and are rendered as navigation,
never as prose. Citations that do not resolve are visibly flagged.

## Design

### Token identity

`citationTokenFor(kind, id)` = `dks:` + 8 lowercase hex of an FNV-1a 32-bit
hash of `${kind}:${id}`. Deterministic (same corpus ⇒ same token) and a pure
function of the immutable record id, so a replay reproduces the tokens without
re-running a model. Two records that hash to the same token inside one
selection are marked `tokenCollision` and resolve as `ambiguous`, never as
"first match wins".

### Trace record (in-memory only)

`RetrievalTrace` → `augmentation: 'on' | 'off'`, requested `retrieval` mode,
`servedSignal` (`'lexical' | 'semantic' | 'hybrid'`) and `fallback`
(`'none' | 'lexical'`) so a lexical fallback is never described as
semantic/verified evidence, `candidateCount`, `omittedCount`, and one
`RetrievedSource` per hit: token, kind, immutable id, owning entity id, display
name, `sourceUri` (entity `sourceUrl` / claim `source`), tags, rank, score,
relative score, excerpt + start/end offset + `excerptHash`, `includedInPrompt`,
and `omission: 'result-budget'` for retrieved-but-not-sent evidence. Web
research appears as `research: { url, title, status }[]` — URL and title only,
never the fetched prose.

Retrieval oversamples by `RETRIEVAL_OVERSAMPLE` (5) past the prompt budget so
"retrieved but omitted" is a real measurement rather than a constant zero; the
prompt still carries at most `maxResults` sources.

### Prompt

Retrieved text stays inside `wrapUntrusted`. Each source gets a header line
carrying its token, kind, immutable id, canonical URI, rank/score and tags,
followed by the excerpt; `dks:` lookalikes inside name/tags/URI/excerpt are
neutralized to `dks_` so note text cannot forge a source line. The citation
instruction ("cite the bracketed id exactly as written; cite only ids present
in the context") lives in the trusted system prompt, and the existing "cite
entity names" guidance stays.

### Resolver

`resolveAnswerCitations(answer, trace, { availableEntityIds })` classifies every
`dks:` occurrence: `resolved`, `unsent` (in the trace but never in the prompt —
the model could not have read it), `stale` (record deleted since retrieval),
`ambiguous` (colliding tokens), `unknown` (malformed/hallucinated/foreign).
`segmentAnswerCitations` returns ordered text/citation segments for rendering.

### UI

`ai-harness-evidence.tsx`: inline citation chips in the assistant bubble
(buttons that open the entity in the editor; unresolved ones render as a
flagged, non-interactive marker) plus an evidence drawer listing
No local context sent / sources retrieved / sources omitted by budget / lexical
fallback / cited-vs-uncited / unresolved / web sources with their exact URL.

Deliberate boundary: the app has no claim-level anchor, so a claim citation
opens its owning entity's editor (where the claims panel lives) and the claim
excerpt, claim id and claim source URI stay visible in the evidence drawer.

## Tasks

| # | Task | File(s) | Status |
| --- | --- | --- | --- |
| 1 | Token + trace | `retrieval-trace.ts` | done |
| 2 | Resolver | `citation-resolver.ts` | done |
| 3 | Assembly | `context.ts`, `types.ts` | done |
| 4 | Turn wiring | `use-ai-harness-chat.ts` | done |
| 4b | Message shaping | `ai-harness-message-shaping.ts` | done |
| 5 | Evidence UI | `ai-harness-evidence.tsx` | done |
| 5b | Chat + nav wiring | `ai-harness-chat.tsx`, `ai-harness-view.tsx` | done |
| 6 | Persist ids only | `ai-session-converters.ts` | done |
| 7 | Strings | `i18n/messages/ai.ts` | done |
| 8 | Tests | see Verification | done |

## Acceptance criteria (issue → evidence)

- [x] Augmentation off ⇒ the trace says `augmentation: 'off'` with no sources;
  the drawer reads "No local context sent" (`context-trace.test.ts`,
  `ai-harness-evidence.test.tsx`, e2e case 3).
- [x] Two same-named entities + one exact source ⇒ the citation resolves by
  token to the correct entity and excerpt (`retrieval-trace.test.ts`,
  `citation-resolver.test.ts`).
- [x] Claim citations carry claim id + owning entity + claim source URI; web
  research keeps its URL separate from prose (`retrieval-trace.test.ts`).
- [x] Malformed, duplicate, invented, stale and adversarial tokens are flagged,
  never navigated (`citation-resolver.test.ts`, e2e case 2).
- [x] Retrieved-vs-cited and budget-omitted evidence are inspectable; a lexical
  fallback is labelled (`ai-harness-evidence.test.tsx`,
  `context-trace-hybrid.test.ts`).
- [x] Replay determinism: the same corpus/trace yields the same tokens and
  resolution; the UI states provenance, not model reasoning
  (`retrieval-trace.test.ts`).
- [x] No secrets/raw prompt content in metadata: the trace never crosses the
  provider wire (`provider-messages.test.ts`), and the session converter
  persists resolved entity ids only (`ai-session-converters.ts`).

## Non-goals

- No factual-verification or groundedness score from string matching. A
  clickable citation proves the excerpt came from a retrieved record, not that a
  generated conclusion is true.
- No backend indexer, no whole-corpus default, no HTML parsing of generated
  citation strings.
- No change to the local (non-provider) chat citation contract.
- No plan-INDEX row: the integrator files it.

## Verification

- `pnpm run lint` — exit 0.
- `pnpm run typecheck` — exit 0 (dks-core/cli/mcp included).
- `pnpm run typecheck:test` — exit 0.
- `pnpm run typecheck:e2e` — exit 0.
- `pnpm exec vitest run` over the 20 touched suites — 397 passed.
- `pnpm exec playwright test e2e/ai-harness-citations.spec.ts --project=chromium`
  — 3 passed.
- Fail-first (LESSON-041): four defects re-injected and watched fail, then
  restored — header token dropped (7 failures), unknown token silently resolved
  (2 failures), citation rendered as prose instead of a button (1 failure),
  evidence drawer removed (3 e2e failures).
- File sizes: largest touched source is `ai-harness-chat.tsx` at 435 LOC, under
  the 500 limit; `use-ai-harness-chat.ts` dropped from 490 to 434 via the
  extraction Plan 297 names.
