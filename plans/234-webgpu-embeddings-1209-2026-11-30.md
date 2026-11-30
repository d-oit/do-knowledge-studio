# Plan 234 — WebGPU execution provider for semantic embeddings (Issue #1209)

**Source**: issue #1209 (enhancement, priority medium, performance + search).
**Goal**: probe WebGPU once per session, embed on `webgpu` when available,
retry once on `wasm` on any failure, never reuse vectors across devices.

## Blast radius

Medium. Touches search ranking input (embeddings), derived persistence
(semantic cache fingerprint), Settings surface. The cache is derived and
rebuildable (dropped on lock, never canonical — ADR 048), so no
shadow/canary stage. Depth: production → reproduce → candidate fix →
evaluate → adversarial.

## Stage 0 — Production baseline (falsifiable)

- Record current WASM embed latency on the 24-document fixture corpus
  (existing `vector-store.bench` / eval harness) before any change.
- Exit: baseline number banked in the implementation PR; no code changed.

## Stage 1 — Reproduce (a test you watch fail)

- New failing test: with `navigator.gpu.requestAdapter` stubbed to resolve,
  `embedTexts` still calls `pipeline()` with `device: 'wasm'`.
- Exit: test fails on current `main` (`embeddings.ts:49` pins `wasm`,
  `EmbeddingDevice` excludes `webgpu`); passes only after the fix.

## Stage 2 — Candidate fix (scoped, minimal)

1. `src/lib/search/embeddings.ts`
   - Extend `EmbeddingDevice` with `'webgpu'` (keep `'cpu'` test override).
   - Probe `globalThis.navigator?.gpu?.requestAdapter()` once per session,
     SSR/Node-safe (no `navigator` → `wasm`, no prompt, no throw).
   - Try `webgpu` first when probed; on ANY pipeline-creation failure,
     dispose, pin `wasm` for the session, retry exactly once.
   - Expose `getEmbeddingDevice()` (runtime device, for Settings + digest).
   - Keep failure contract: `EmbedderError`, abort stays `AbortError`,
     rejected singleton still dropped for retry.
2. `src/lib/search/semantic-digest.ts` + `vector-store.ts`
   - Fingerprint must carry the RUNTIME device, not the `EMBEDDING_DEVICE`
     constant — else `webgpu` vectors poison the `wasm` cache entry.
   - Minimal shape: `modelFingerprintFor(device)` (or equivalent), call sites
     pass `getEmbeddingDevice()`; bump the `v1` tag since the key space
     changes (old entries rebuild once — derived data, expected).
3. `search-worker` + `settings-view.tsx` + `messages/settings.ts`
   - Worker reuses the same probe path (no second implementation).
   - Settings semantic section surfaces the active device next to
     cost/budget (read-only text, one i18n key).
4. No CSP change expected (compute shaders are not `script-src eval`;
   the `ort.webgpu.bundle` is already precached). The production drive in
   Stage 3 must log zero new CSP violations.

## Stage 3 — Evaluate (prove it, don't claim it)

- Unit: probe-hit → `device: 'webgpu'`; probe-miss → `'wasm'`;
  webgpu-throws → exactly one wasm retry then success; wasm-also-throws →
  `EmbedderError`; existing `device: 'wasm'` default test still passes
  when no GPU; eval harness keeps `setEmbeddingDeviceForTests('cpu')`.
- Perf: same fixture corpus, webgpu-vs-wasm latency recorded (report, no
  hard gate — hardware varies; the claim is "faster where supported",
  the guarantee is "never slower than one retry").
- E2E: existing semantic search spec passes (unit proves the function,
  the drive proves the app); production-drive console shows no new CSP
  violations.
- Exit: `pnpm run lint && pnpm run typecheck && pnpm run test` green,
  quality gate green, e2e semantic spec green.

## Stage 4 — Adversarial (break it on purpose)

- Adapter loss mid-session (inference throws after load): next `embedTexts`
  disposes and falls back to `wasm` for the session instead of retrying
  webgpu forever (no retry storm).
- Private-mode / blocked IndexedDB: cache read/write already fail-soft;
  device keying must not turn a cache miss into a search failure.
- Node / SSR: no `navigator` access at import time (eval harness green).
- Exit: cases listed as passing with the exact test names in the PR.

## Non-goals

- No chat-LLM changes (`local-adapter.ts` already has its own
  wasm/webgpu opt-in; out of scope).
- No model change (keep `Xenova/paraphrase-multilingual-MiniLM-L12-v2`,
  `q8`), no quantization retune.
- No user-facing WebGPU toggle for embeddings (automatic probe +
  silent fallback; chat keeps its own toggle).

## Falsifiable close criteria

- [ ] Baseline WASM latency banked.
- [ ] Reproduce test seen failing on `main`, passing on the branch.
- [ ] `device: 'webgpu'` attempted iff `requestAdapter()` resolves;
    exactly-once wasm retry; vectors never cross devices (fingerprint).
- [ ] Settings shows the active embedding device.
- [ ] Lint + typecheck + unit + quality gate + semantic e2e green.
- [ ] Production drive: zero new CSP violations.
