/**
 * End-to-end deterministic evaluation harness for answer/citation quality (#1462).
 *
 * For each case the harness runs three separately-modelled stages:
 *   1. retrieval  — BM25 (`search`) over the fixture corpus produces ranked ids.
 *   2. assembly   — the context budget (`maxResults`) truncates the ranked list to
 *                   the ids actually formatted into the prompt. A required id that
 *                   was retrieved but truncated is an assembly omission.
 *   3. response   — the deterministic scripted provider emits an answer + citations,
 *                   which are validated against the approved source mapping.
 *
 * Pure and offline: no store, no network, no provider credentials, no randomness.
 * The same code runs in CI (via `harness.test.ts`) and through `pnpm eval:answers`.
 */

import type { Entity, Claim } from '@/lib/studio/types'
import { search } from '@/lib/search/retrieval'
import {
  EVAL_CASES,
  EVAL_CLAIMS,
  EVAL_ENTITIES,
  KNOWN_ENTITY_IDS,
  type EvalCase,
} from './fixtures'
import {
  abstentionCorrectness,
  assemblyOmissions,
  citationCorrectness,
  forbiddenCitationCount,
  requiredContextCoverage,
  unknownCitationRate,
  type CaseMetrics,
  type Citation,
} from './metrics'
import { scriptedAnswer } from './scripted-provider'

/** Full report for one evaluated case. */
export interface CaseReport {
  caseId: string
  note: string
  retrievedIds: string[]
  includedIds: string[]
  citations: Citation[]
  abstained: boolean
  metrics: CaseMetrics
}

/**
 * Evaluate a single case. `entities`/`claims` default to the fixture corpus so the
 * same code can score a different domain without changing the metrics.
 */
export const evaluateCase = (
  testCase: EvalCase,
  entities: readonly Entity[] = EVAL_ENTITIES,
  claims: readonly Claim[] = EVAL_CLAIMS,
): CaseReport => {
  // Stage 1 — retrieval: rank the whole corpus, then take up to the budget.
  const ranked = search([...entities], [...claims], testCase.query, entities.length)
  const retrievedIds = ranked.map((r) => r.id)

  // Stage 2 — assembly: the budget truncates retrieved ids to what is formatted.
  const includedIds = retrievedIds.slice(0, testCase.maxResults)
  const includedSet = new Set(includedIds)
  const includedEntities = entities.filter((e) => includedSet.has(e.id))

  // Stage 3 — response: deterministic scripted answer over the included context.
  const answer = scriptedAnswer(testCase, includedEntities, entities)

  // Approved source mapping: included ids minus forbidden distractors. A citation is
  // correct only when it points at an approved, actually-supplied source.
  const forbiddenSet = new Set(testCase.forbiddenIds)
  const allowedIds = includedIds.filter((id) => !forbiddenSet.has(id))

  const metrics: CaseMetrics = {
    requiredContextCoverage: requiredContextCoverage(includedIds, testCase.requiredIds),
    assemblyOmissions: assemblyOmissions(retrievedIds, includedIds, testCase.requiredIds),
    citationCorrectness: citationCorrectness(answer.citations, allowedIds),
    unknownCitationRate: unknownCitationRate(answer.citations, KNOWN_ENTITY_IDS),
    forbiddenCitationCount: forbiddenCitationCount(answer.citations, testCase.forbiddenIds),
    abstentionCorrectness: abstentionCorrectness(testCase.expectAbstain, answer.abstained),
  }

  return {
    caseId: testCase.id,
    note: testCase.note,
    retrievedIds,
    includedIds,
    citations: answer.citations,
    abstained: answer.abstained,
    metrics,
  }
}

/** Evaluate every fixture case and return their reports in order. */
export const runEval = (): CaseReport[] => EVAL_CASES.map((c) => evaluateCase(c))

/** Render a compact, deterministic text report (used by `pnpm eval:answers`). */
export const renderReport = (reports: readonly CaseReport[]): string => {
  const lines = reports.map((r) => {
    const m = r.metrics
    return [
      `${r.caseId}`,
      `coverage=${m.requiredContextCoverage.toFixed(3)}`,
      `omissions=[${m.assemblyOmissions.join(',')}]`,
      `citationCorrectness=${m.citationCorrectness.toFixed(3)}`,
      `unknownCitationRate=${m.unknownCitationRate.toFixed(3)}`,
      `forbiddenCitations=${m.forbiddenCitationCount}`,
      `abstention=${m.abstentionCorrectness.toFixed(3)}`,
    ].join('  ')
  })
  return lines.join('\n')
}
