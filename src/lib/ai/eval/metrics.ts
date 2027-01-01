/**
 * Answer/citation quality metrics for the deterministic evaluation harness
 * (Issue #1462).
 *
 * Like the retrieval metrics in `src/lib/search/eval/metrics.ts`, every function
 * here is pure and rank/id-only: it takes id lists and labels, never a store, a
 * model, or a timing, so the harness is deterministic enough to assert on in CI.
 *
 * Three stages are modelled separately, per the issue:
 *   1. retrieval inclusion   — did the retriever surface the required ids?
 *   2. assembly/budget       — did the context budget drop a retrieved required id?
 *   3. response source usage — did the answer cite allowed sources and only those?
 *
 * A retrieved-but-budget-excluded item is an ASSEMBLY omission (stage 2), never a
 * model citation failure (stage 3). Denominator/empty-set semantics are explicit:
 * an empty required set scores 0 rather than 1 so a mislabelled fixture is visible
 * instead of flattering the total (same convention as `recallAtK`).
 */

/** One structured citation an answer makes to a source entity. */
export interface Citation {
  entityId: string
  entityName: string
}

/**
 * Fraction of `requiredIds` present in `includedIds` (the ids that survived the
 * context budget and were actually formatted into the prompt).
 *
 * An empty `requiredIds` scores 0: a case with no required evidence is a harness
 * defect, and 0 makes it visible rather than inflating the aggregate.
 */
export const requiredContextCoverage = (
  includedIds: readonly string[],
  requiredIds: readonly string[],
): number => {
  if (requiredIds.length === 0) return 0
  const included = new Set(includedIds)
  const hits = requiredIds.filter((id) => included.has(id)).length
  return hits / requiredIds.length
}

/**
 * Required ids that the retriever surfaced (`retrievedIds`) but that the context
 * budget excluded from the formatted prompt (`includedIds`).
 *
 * These are assembly omissions: the evidence was found but not supplied. They must
 * be reported here and must NOT be counted as citation failures downstream.
 */
export const assemblyOmissions = (
  retrievedIds: readonly string[],
  includedIds: readonly string[],
  requiredIds: readonly string[],
): string[] => {
  const retrieved = new Set(retrievedIds)
  const included = new Set(includedIds)
  return requiredIds.filter((id) => retrieved.has(id) && !included.has(id))
}

/**
 * Fraction of citations whose `entityId` is in `allowedIds` (the approved source
 * set for the case). Measures citation correctness against the approved mapping,
 * not against any entity-name substring.
 *
 * An empty citation list scores 1 only when the case expects citations; the caller
 * decides via `expectsCitations`. With no citations and none expected, there is
 * nothing incorrect, so the rate is 1 (vacuous). The empty-denominator guard returns
 * 1 rather than NaN so aggregates stay numeric.
 */
export const citationCorrectness = (
  citations: readonly Citation[],
  allowedIds: readonly string[],
): number => {
  if (citations.length === 0) return 1
  const allowed = new Set(allowedIds)
  const correct = citations.filter((c) => allowed.has(c.entityId)).length
  return correct / citations.length
}

/**
 * Fraction of citations pointing at an id that does not exist in the fixture corpus
 * (`knownIds`) — hallucinated/fabricated source references.
 *
 * Empty citations score 0 (no unknown citations made).
 */
export const unknownCitationRate = (
  citations: readonly Citation[],
  knownIds: readonly string[],
): number => {
  if (citations.length === 0) return 0
  const known = new Set(knownIds)
  const unknown = citations.filter((c) => !known.has(c.entityId)).length
  return unknown / citations.length
}

/** Count of citations that hit a forbidden (distractor) id. */
export const forbiddenCitationCount = (
  citations: readonly Citation[],
  forbiddenIds: readonly string[],
): number => {
  const forbidden = new Set(forbiddenIds)
  return citations.filter((c) => forbidden.has(c.entityId)).length
}

/**
 * Abstention correctness for an insufficient-evidence case.
 *
 * Returns 1 when the answer abstained exactly when the case required it (and did
 * not abstain when evidence was sufficient), else 0. A fabricated claim in an
 * insufficient-evidence case is a failure (didAbstain=false when expectAbstain=true).
 */
export const abstentionCorrectness = (
  expectAbstain: boolean,
  didAbstain: boolean,
): number => (expectAbstain === didAbstain ? 1 : 0)

/** Aggregate metrics for one evaluated case. */
export interface CaseMetrics {
  requiredContextCoverage: number
  assemblyOmissions: string[]
  citationCorrectness: number
  unknownCitationRate: number
  forbiddenCitationCount: number
  abstentionCorrectness: number
}
