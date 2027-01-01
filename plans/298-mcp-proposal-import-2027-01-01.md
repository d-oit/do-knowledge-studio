# Plan 298: Import MCP proposals into Studio's offline review inbox

**Date:** 2027-01-01
**Status:** Done (branch `feat/mcp-proposal-import-1466`, no PR opened by the
implementing session)
**Issue:** #1466
**Branch:** `feat/mcp-proposal-import-1466`

## Objective

`packages/dks-mcp` can already emit `propose_claim` / `propose_entity` /
`propose_link` results behind `DKS_MCP_BRIDGE=propose`, but nothing carries them
into Studio's review inbox and no schema is shared between the producer and the
consumer. This plan adds ONE versioned batch envelope in `packages/dks-core`,
makes the MCP results instances of it, and adds an offline **Import proposals**
action that previews a single local JSON file and, on an explicit second click,
adds pending proposals to the existing inbox. Canonical entities, claims and
links are still created only by the existing per-item accept path.

## Design decisions

1. **One schema, one place.** `packages/dks-core/src/proposal-envelope.ts` owns
   the batch document (`format: "dks.proposal-batch"`, `schemaVersion: "1"`),
   the item schema, the safety limits and the parse function. `dks-mcp`
   (producer) and Studio (consumer) import it, so a contract drift fails a test
   on both sides instead of only at review time. `dks-core` gains a `zod`
   dependency: the same `^4.6.7` range already used by the app and `dks-mcp`;
   no new third-party library enters the dependency tree.
2. **Legacy fields stay.** An MCP result keeps `kind`, `requiresReview`,
   `proposedAt` and `proposal` at the top level and ADDS the batch document
   (`format`, `schemaVersion`, `batchId`, `source`, `proposals`). The whole
   result is itself a valid batch, so an agent can save the tool result verbatim
   as the file Studio imports, and existing consumers keep working.
3. **Content-addressed identity.** `bundleId`, `bundleDigest`, `conceptRevision`
   and each item `id` are FNV-1a digests of canonical content (sync, no crypto
   API, identical in Node and the browser). They are identity/dedupe keys, not
   security hashes. An item id is recomputed from its own content on import, so
   re-importing the same file is idempotent and a hand-edited id is refused.
4. **Dispositions, not silent filtering.** Every previewed item gets `add`,
   `skip` or `refuse` with reason codes: absent/ambiguous source concept,
   self-link, directed cycle risk, unsupported version, duplicate item id,
   conflicting batch revision, duplicate link, existing claim/entity, missing
   evidence (review-required notice), unknown entity type (review-required).
5. **Link proposals are new.** `SynthesisProposalSchema` gains a `link` kind and
   all kinds gain optional `origin` provenance. Accepting a link routes through
   the canonical entity write (`commitEntity`) so it is one undo step; nothing
   is written by preview, cancel or import.
6. **Migrations.** All added persisted fields are optional, so no schema-version
   bump is required: old envelopes still validate and imported records survive
   hydration (proven by a schema test). No destructive migration.
7. **File-size budget.** `dks-mcp`'s tool definitions were split so no file
   approaches the 500-line ceiling: `tool-result.ts` (shared ok/fail/validated
   layer), `proposal-tools.ts` (bridge tools + envelope writer) and
   `tool-definitions.ts` (read-only tools, dispatch, listing). `dks-core`'s
   digest helpers live in `stable-digest.ts`.

## Work breakdown (waves)

| Wave | Work | Depends on | Exit criterion |
| --- | --- | --- | --- |
| W1 | `dks-core` envelope schema, digest helpers, parse outcomes | — | unit tests fail without the module, pass with it |
| W2 | `dks-mcp` `proposal()` emits the envelope | W1 | all three tools' results validate + import as a batch; disabled tools unchanged |
| W3 | Studio import preview (pure) | W1 | refused/skip/add outcomes for every anomaly |
| W4 | Stored proposal schema + link kind + `origin` | W3 | legacy records validate; link record round-trips |
| W5 | Store: idempotent `addProposals`, link accept via `commitEntity` | W4 | duplicate import changes nothing; link accept is one undo step |
| W6 | UI: Import proposals → preview → Add to review inbox | W3–W5 | cancel writes nothing; confirm adds proposals only |
| W7 | Verification: lint, typecheck, typecheck:test, targeted vitest | all | green, zero warnings |

## Non-goals

No MCP write path, no URL fetch, no OKF-zip-as-proposal, no automatic accept,
no merge/verification, no new backend. Imported text is data; it is never
executed, rendered as HTML, or treated as instructions.

## Evidence (fail-first, LESSON-041)

Each defect below was re-injected into the finished code and the named test
failed; the file was restored before the next run.

| Injected defect | Test that failed |
| --- | --- |
| version gate removed from `parseProposalBatch` | `proposal-envelope > refuses an unsupported version…`, `refuses a missing version` |
| item id computed from `payload.kind` only | `buildProposalItem > gives identical content the same id…` |
| `proposal()` returned the legacy shape only | 5 `proposal batch envelope` tests in `dks-mcp/src/bridge.test.ts` |
| provider envelope made strict (no legacy keys) | `imports an MCP tool result saved verbatim…` (+19) |
| preview falls back to `entities[0]` | `refuses a claim whose source concept is absent locally`, ambiguous, absent target |
| self-link refusal removed | `refuses a self link` |
| link accept routed into the claim path | `accepts a link through the canonical entity write…`, `leaves a link proposal pending…` |
| `addProposals` replaces by id | `never resets an existing Accept or Reject on re-import` |
| Cancel keeps the preview | `cancels a preview without storing anything` |
| Add stores nothing | `stores only pending proposals after the explicit add` (+2) |
| `origin` dropped from the stored schema | `keeps import provenance and a link proposal through a reload round trip` |
| file choice stored proposals immediately | e2e `previews, cancels, imports offline…` (expected 0 proposals, got 2 with origin) |

## Verification run

`pnpm run lint`, `pnpm run typecheck`, `pnpm run typecheck:test`,
`pnpm run typecheck:e2e`, `pnpm --filter dks-core test` (179),
`pnpm --filter dks-mcp test` (29), the touched app suites (242 + 211 tests),
and `playwright test e2e/mcp-proposal-import.spec.ts --project=chromium`
(2 passed, dev server: file choice, preview, cancel, re-import duplicate,
accept of a claim and a link, reject of an entity proposal, reload, encrypted
lock/unlock, and a byte-identical input file). Full `pnpm run test` / `pnpm run build` are the
integrator's gate.

## Follow-ups / not claimed

- Cross-system staleness (a live bundle re-read) cannot be verified from a
  single exported file; this plan records `bundleDigest` / `conceptRevision`
  and reports `revision-differs` when a stored copy came from another bundle,
  and does not claim live verification.
- A pre-#1466 tool result (no shared envelope) is refused as `wrong-format`
  rather than upgraded: it carries no batch identity or bundle digest. A later
  issue can add an explicit legacy extraction path if real files exist.
- Item ids are 64-bit FNV-1a content hashes. A collision would look like
  `already-imported`; the id is recomputed on import (so an edited id is
  refused) but a genuine collision is not detected. FNV is identity/dedupe,
  not a signature.
- `bundleVersion` is the declared `okf_version` surfaced from
  `LoadedBundle.okfVersion`; a producer that serves concepts without a bundle
  load (tests, future embedders) omits it rather than inventing one.
