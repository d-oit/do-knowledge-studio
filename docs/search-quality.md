# Search quality and benchmark baselines

Measured retrieval quality for the BM25 / semantic / fusion stack, and the
recorded benchmark-guard baselines that `bench.yml` compares against.

## Eval sets

- Synthetic fixture (`src/lib/search/eval/harness.test.ts`): 5 labelled
  queries over 5 documents. One paraphrase query only the concept arm can
  answer, one identifier (`TRIZ-42`) only BM25 can answer. Proves fusion adds
  coverage rather than reordering.
- Shipped seed corpus (`src/lib/search/eval/seed-corpus.test.ts`): 16
  authored labels over the 8 entities in `seed-data.ts`. Eight keyword queries
  plus eight paraphrases that avoid the document's distinctive vocabulary.
  Authored, not ground truth: a regression signal, not an absolute claim.
- Large fixture (`src/lib/search/eval/large-corpus.ts`): 27 documents, 19
  labels (keyword + paraphrase + 3 identifier queries `RFC 7231` / `ADR 048` /
  `TRIZ-42`). The seed set saturates at BM25 recall 1.000; this set does not,
  so a semantic advantage can show.
- Model-backed eval (`src/lib/search/eval/model-eval.test.ts`): same labels
  scored with the real `Xenova/paraphrase-multilingual-MiniLM-L12-v2`
  embeddings. Opt-in only (`RUN_MODEL_EVAL=1`); never CI evidence.

## Metrics

Same code scores every strategy (`src/lib/search/eval/metrics.ts`, `EVAL_K = 5`):

- `recall@5`: fraction of each query's relevant ids in the top 5, averaged.
- `MRR`: mean reciprocal rank of the first relevant hit.

## Current scores (2026-11-30, `main`)

Synthetic fixture (5 queries):

| strategy | recall@5 | MRR |
|---|---|---|
| lexical (BM25) | 0.800 | 0.800 |
| semantic (concept stand-in) | 0.800 | 0.800 |
| hybrid (fusion) | 1.000 | 1.000 |

Seed corpus (16 queries, 8 entities):

| strategy | recall@5 | MRR |
|---|---|---|
| lexical (BM25) | 0.813 | 0.766 |
| semantic (concept stand-in) | 0.000 | 0.000 |
| hybrid (fusion) | 0.813 | 0.766 |

Notes:

- The concept stand-in scores 0.000 on real prose by design: its vocabulary is
  tuned to the synthetic fixture (plan 191). Real-corpus semantic numbers need
  the model-backed eval, not this table.
- Fusion keeps lexical recall on real prose (0.813 = 0.813) while adding the
  paraphrase query on the fixture (0.800 -> 1.000). That is the shipped
  guarantee; absolute values on authored labels are not gates.

## How to run

```bash
pnpm exec vitest run src/lib/search/eval/harness.test.ts src/lib/search/eval/seed-corpus.test.ts
RUN_MODEL_EVAL=1 pnpm exec vitest run src/lib/search/eval/model-eval.test.ts
```

## Benchmark baselines

`bench.yml` runs exported `it()` perf guards and warns at a 10x regression
against `plans/bench-baselines.json` (shared runners cannot support a tighter
bound). `bench()` blocks only record timings as artifacts.

| guard | baseline (ms) |
|---|---|
| parseIntent throughput (`src/lib/nlp.bench.test.ts`) | 185.7 |
| indexed entity lookup smoke ceiling (`src/lib/ai/context.bench.test.ts`) | 18.7 |
| cached queries vs cold rebuild (`src/lib/search/retrieval.bench.test.ts`) | 386.1 |
| cold / warm / single-edit at 1k-10k docs (`src/lib/search/vector-store.bench.test.ts`) | 1235.7 |
| legacy JSON + IDB writes at 1k-10k records (`src/lib/studio/canonical-storage.bench.test.ts`) | 461.5 |
| claim scan smoke ceiling (`src/lib/studio/claim-parser.bench.test.ts`) | 54.8 |
| 150-node layout (`src/lib/studio/graph-layout.bench.test.ts`) | 44.1 |
| full matrix lookup (`src/lib/studio/triz-data.bench.test.ts`) | 4.4 |

Compare locally with `node scripts/check-bench-baseline.mjs bench-report.json`;
refresh with `--update` on the runner class that compares against it.
