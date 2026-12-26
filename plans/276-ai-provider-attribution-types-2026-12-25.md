# Plan 276 — AI provider attribution: types + response schemas (#1463, PR 1 of 3)

Status: **Done**

## Scope (PR 1 of 3)

Extend `ChatResult` and provider response schemas to capture provider-reported
attribution metadata. No UI changes, no persistence — those are PR 2 (UI
disclosure) and PR 3 (persistence via #1446).

## Design

### New `ChatAttribution` interface (types.ts)

```typescript
export interface ChatAttribution {
  /** Actual serving model, only when explicitly reported by the provider. */
  servingModel?: string
  /** Provider request ID, when reported. */
  requestId?: string
  /** Token usage, only when reported. Never fabricated. */
  usage?: {
    promptTokens?: number
    completionTokens?: number
    totalTokens?: number
  }
  /** Stream completion reason (e.g. 'stop', 'length'), when reported. */
  finishReason?: string
}
```

### `ChatResult` extension

```typescript
export interface ChatResult {
  content: string
  provider: ProviderId
  model: string
  /** Provider-reported attribution; absent when the provider omits it. */
  attribution?: ChatAttribution
}
```

### `ChatReplyMeta` extension

Add the same optional fields so the UI can display them per-turn:
`servingModel` (already exists), `requestId`, `usage`, `finishReason`.

### Provider schema extensions (providers.ts)

| Provider | Fields captured |
|----------|----------------|
| OpenRouter (non-stream) | `id`, `model`, `usage.{prompt_tokens,completion_tokens,total_tokens}`, `choices[].finish_reason` |
| OpenRouter (SSE stream) | `id`, `model`, `usage` (final chunk), `choices[].finish_reason` |
| Ollama (non-stream) | `model`, `prompt_eval_count`, `eval_count`, `done_reason` |
| Ollama (NDJSON stream) | `model`, `done_reason`, `eval_count`, `prompt_eval_count` (final chunk) |
| Local / Chrome | No attribution (on-device, no usage reporting) |

### Safety rules

- All attribution fields are optional; absent/malformed fields are ignored
  without invalidating content.
- Usage values must be non-negative integers; anything else is dropped.
- `servingModel` is never inferred from a router slug — only from an explicit
  provider-reported `model` field.
- No secrets, prompt content, or raw provider bodies in attribution.

## Files

| File | Change |
|------|--------|
| `src/lib/ai/types.ts` | Add `ChatAttribution`, extend `ChatResult` + `ChatReplyMeta` |
| `src/lib/ai/providers.ts` | Extend schemas, capture attribution in adapters |
| `src/lib/ai/attribution.ts` | NEW — attribution builders extracted for LOC budget |
| `src/lib/ai/attribution.test.ts` | NEW — 18 unit tests for builders + merge |
| `src/lib/ai/attribution-integration.test.ts` | NEW — 12 integration tests for adapter wiring |

## Results

- `providers.ts` kept under 500 LOC by extracting helpers to `attribution.ts`
- SSE schema fix: `delta.content` made optional (final chunks have empty delta)
- 30 new tests (18 unit + 12 integration)
- Full suite: 4448 passed, 0 failed (350 files)
- AI suite: 301 passed (18 files)
- Lint: zero warnings | Typecheck: pass

## PR 2 (this PR): UI disclosure
Merge `ChatResult.attribution` into `ChatReplyMeta` in `use-ai-harness-chat.ts`;
per-turn detail disclosure component; requested-vs-served model display.

### PR 2 changes
- `use-ai-harness-chat.ts`: `withMergedAttribution()` merges `result.attribution`
  into the trailing assistant message's `replyMeta` after the stream settles.
  Guarded by `isAborted()` — superseded turns never receive stale attribution.
- `ai-harness-chat.tsx`: `ReplyMetaDetail` extended to display `requestId`,
  `usage` (in/out/total tokens), and `finishReason` when reported.
- `src/lib/i18n/messages/ai.ts`: new keys for requestId/usage/finishReason labels.
- `src/lib/ai/index.ts`: export `ChatAttribution` type.

### PR 2 tests
- 4 new hook tests: attribution merge, absent attribution, partial attribution,
  superseded-turn guard
- 3 new UI tests: full attribution display, partial usage, absent fields

## PR 3 (blocked on #1446): Persistence
Persist attribution via the resumable-turn repository from #1446.
