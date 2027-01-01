# Plan 300 — Locally reviewable, source-linked research receipts (#1459)

**Date:** 2027-01-01
**Status:** Waves W1–W5 landed on `feat/research-receipts-1459` (single PR)
**Origin:** Issue #1459, follow-on to Plan 287 (durable AI sessions, #1446)

## Problem

Web research is opt-in and correctly isolated as untrusted prose, but its output
is flattened into a prompt string inside `use-ai-harness-chat.ts`. When the turn
ends, the source URLs, which fetches succeeded or failed, and which bounded
snippets actually reached the provider are gone. A failed source leaves no
inspectable artifact, so the user must repeat the network research and loses
auditability. `src/lib/ai/context.ts` turns `ResearchResult[]` into a
`ModelNoteData`-free prompt block; `src/lib/ai/research.ts` owns the SSRF guard,
the delimited untrusted block, and the snippet bound. Neither persists anything.

## Goal

Persist a small, bounded, schema-versioned `ResearchReceipt` per research turn,
inside the existing durable-session storage (`dks-ai-sessions`), then let the user
review it, redact it, export it offline, and — only after an explicit preview —
convert it into a draft note or unverified claim proposals through the reviewed
synthesis flow (ADR 054).

## Invariants (non-negotiable)

1. **Raw full-page text stays memory-only.** Only a bounded excerpt
   (`RESEARCH_RECEIPT_MAX_EXCERPT_CHARS`) is retained, and only with explicit
   consent (`retainExcerpts`, default off, surfaced as an AI setting).
2. **Nothing becomes verified or canonical during research.** Conversion creates
   `SynthesisProposal` records only; acceptance stays with the existing
   `acceptProposal` path, which writes `verification: 'unverified'`.
3. **No secrets.** A receipt never carries an API key, `Authorization` header,
   raw provider body, or peer scope. Provider disclosure is a boolean + a
   provider id label, nothing else.
4. **No new transcript format.** Receipts live beside sessions in the existing
   database; the receipt is a small record keyed by `(id)` with a `sessionId`
   link, reusing the at-rest codec and the encryption/lock rules of Plan 287.
5. **No refetch on replay/export.** Export builders are pure functions; import
   validates with Zod and never touches the network.
6. **Receipts cannot override trusted instructions.** Everything read from a
   receipt is data: titles/excerpts are escaped by React, and only `http`/`https`
   URLs become links (`isSafeExternalUrl`).

## Waves

| Wave | Work | Exit criterion |
| --- | --- | --- |
| W1 | `src/lib/ai/research-receipt.ts`: types, bounds, Zod schemas, draft/outcome/context transitions, redaction, JSON+Markdown export, versioned import | Unit tests for schema/bounds/partial failure/injection/duplicate URL/include mapping/import-export pass |
| W2 | `src/lib/ai/research-turn.ts`: draft persisted *before* the first request, statuses persisted after, prompt built from the same selector that marks `contextIncluded` | Unit test proves persist order and that a failed source is marked failed, never included |
| W3 | `dks-ai-sessions` v2: additive `research-receipts` store via shared `ai-session-idb.ts`; encrypted body codec; `deleteSession` cascades receipts | Repository tests: reload, delete cascade, locked read fails closed |
| W4 | Panel UI: statuses per source, external links, redact, offline export, preview-gated conversion | Component tests: failed source never shown as cited, preview gates actions, export never fetches |
| W5 | `use-ai-harness-chat.ts` wiring + claim `sourceRefs` provenance through `acceptProposal` + E2E spec | Hook test: no request and no receipt when research is off; browser spec covers restore/delete |

## Storage

`dks-ai-sessions` version 1 → 2. The upgrade handler creates only the missing
store, so existing session and draft records are untouched (additive,
recoverable). Receipt bodies reuse `encodeValue`/`decodeValue` from
`ai-session-at-rest.ts`: encrypted when a corpus key is held, refused when the
workspace is encrypted and locked, and readable plaintext when encryption is off.

## Deliberately out of scope

- Background crawling, live-search dependency, automatic factual verification.
- A model call to "turn receipts into claims": conversion is mechanical over the
  retained, context-included excerpts that the user selects.
- Merging with `AiCitation` identities (#1447, not landed). The receipt carries
  `{ url, title }` source refs so a later `AiCitation` id can be attached without
  rewriting stored receipts.

## Outcome

| Wave | Landed as | Evidence |
| --- | --- | --- |
| W1 | `src/lib/ai/research-receipt.ts` (+ 27 unit tests) | schema/bounds/partial failure/injection/duplicate URL/include mapping/import-export |
| W2 | `src/lib/ai/research-turn.ts` (+ 9 unit tests) | persist-before-fetch ordering; failed and refused never context-included |
| W3 | `src/lib/studio/ai-session-idb.ts`, `research-receipt-repository.ts`, `ai-session-at-rest.ts` codec (+ 11 tests) | v1→v2 additive upgrade keeps sessions; session delete cascades receipts; locked workspace fails closed |
| W4 | `research-receipt-panel.tsx`, `research-receipt-sources.tsx`, `research-receipt-converters.ts` (+ 19 tests) | statuses, safe links, preview gate, no canonical write before accept, no refetch |
| W5 | `use-ai-harness-chat.ts` + `ai-harness-chat-helpers.ts` + `e2e/research-receipts.spec.ts` | research off ⇒ no request and no receipt; 6 browser tests incl. offline export |

Deviations from the plan, recorded rather than hidden:

- Conversion is mechanical over the *retained, context-included* excerpts the
  user selects in the preview; there is no model call, so a receipt can never
  invent a statement. A source without a retained excerpt yields no claim.
- Accepted research claims carry `sourceRefs` and are attributed `web:<host>`
  instead of `ai:<model>` (the page asserted the statement, not the model).
- `use-ai-harness-chat.ts` needed headroom for the new wiring, so five existing
  pure helpers moved to `ai-harness-chat-helpers.ts` unchanged.
- One existing ordering test (plan 264 #22) asserted which of two concurrent
  sends reached the prompt builder first; that ordering was an artifact of the
  removed dynamic `import()`. The test now looks the retry up by its prompt and
  the history-ref guarantee it protects was made explicit in the hook.

## Follow-ups filed for the integrator

- Cross-file flakiness in `canonical-storage`, `store-persist`,
  `hydration-write-guard` and `recovery-restore-verification` under a large
  parallel run. Reproduced on unmodified `origin/main` (1 of 3 runs), so it is
  pre-existing (see Plan 295 F1/F2), not introduced here.
- `AiCitation` identities (#1447, not landed): receipts store `{ url, title }`
  source refs so a future citation id can be attached without a migration.
