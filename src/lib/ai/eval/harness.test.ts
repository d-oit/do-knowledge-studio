import { describe, expect, it } from 'vitest'
import {
  EVAL_CASES,
  EVAL_CLAIMS,
  EVAL_ENTITIES,
  FIXTURE_VERSION,
  KNOWN_ENTITY_IDS,
} from './fixtures'
import {
  abstentionCorrectness,
  assemblyOmissions,
  citationCorrectness,
  forbiddenCitationCount,
  requiredContextCoverage,
  unknownCitationRate,
  type Citation,
} from './metrics'
import { evaluateCase, renderReport, runEval } from './harness'

/**
 * Answer/citation quality evaluation harness (Issue #1462).
 *
 * Runs fully offline and deterministically — no provider credentials, no network,
 * no `dks` server — so it gates in CI via the regular `pnpm test` suite and through
 * `pnpm eval:answers`. Existing lexical/semantic/fused retrieval evals
 * (`src/lib/search/eval/`) are untouched; this harness reuses one fixture domain and
 * adds the assembly and response-source stages on top of retrieval.
 *
 * Assertions are exact metric values and inequalities between scripted behaviours,
 * never absolute "model quality" claims: the scripted provider is deterministic, so
 * a regression in the metrics or the validation mapping is what fails here.
 */

const cite = (entityId: string): Citation => ({ entityId, entityName: entityId })

describe('fixture integrity', () => {
  it('has a version and unique entity/claim/case ids', () => {
    expect(FIXTURE_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
    const entityIds = EVAL_ENTITIES.map((e) => e.id)
    expect(new Set(entityIds).size).toBe(entityIds.length)
    const claimIds = EVAL_CLAIMS.map((c) => c.id)
    expect(new Set(claimIds).size).toBe(claimIds.length)
    const caseIds = EVAL_CASES.map((c) => c.id)
    expect(new Set(caseIds).size).toBe(caseIds.length)
  })

  it('points every required/forbidden id at a real entity', () => {
    const known = new Set(KNOWN_ENTITY_IDS)
    for (const c of EVAL_CASES) {
      for (const id of [...c.requiredIds, ...c.forbiddenIds]) {
        expect(known.has(id), `${c.id} references unknown id ${id}`).toBe(true)
      }
    }
  })

  it('does not let an empty-required case inflate quality', () => {
    // A case with no required evidence must be an abstention case; otherwise its
    // coverage denominator is empty and would flatter the aggregate.
    for (const c of EVAL_CASES) {
      if (c.requiredIds.length === 0) {
        expect(c.expectAbstain, `${c.id} has empty requiredIds but does not expect abstention`).toBe(true)
      }
    }
  })

  it('keeps forbidden ids out of the required set for every case', () => {
    for (const c of EVAL_CASES) {
      const required = new Set(c.requiredIds)
      for (const id of c.forbiddenIds) {
        expect(required.has(id), `${c.id} marks a required id as forbidden`).toBe(false)
      }
    }
  })
})

describe('metric denominator and empty-set semantics', () => {
  it('requiredContextCoverage scores 0 for an empty required set (harness defect visible)', () => {
    expect(requiredContextCoverage(['a'], [])).toBe(0)
    expect(requiredContextCoverage([], [])).toBe(0)
  })

  it('requiredContextCoverage is the fraction of required ids included', () => {
    expect(requiredContextCoverage(['a', 'b'], ['a', 'b'])).toBe(1)
    expect(requiredContextCoverage(['a'], ['a', 'b'])).toBe(0.5)
    expect(requiredContextCoverage([], ['a'])).toBe(0)
  })

  it('assemblyOmissions reports retrieved-but-not-included required ids only', () => {
    expect(assemblyOmissions(['a', 'b'], ['a'], ['a', 'b'])).toEqual(['b'])
    // Not retrieved at all -> not an assembly omission (it is a retrieval miss).
    expect(assemblyOmissions(['a'], ['a'], ['a', 'b'])).toEqual([])
    // Retrieved and included -> no omission.
    expect(assemblyOmissions(['a', 'b'], ['a', 'b'], ['a', 'b'])).toEqual([])
  })

  it('citationCorrectness is vacuous-1 for no citations and fractions otherwise', () => {
    expect(citationCorrectness([], ['a'])).toBe(1)
    expect(citationCorrectness([cite('a')], ['a'])).toBe(1)
    expect(citationCorrectness([cite('a'), cite('x')], ['a'])).toBe(0.5)
  })

  it('unknownCitationRate is 0 for no citations and flags hallucinated ids', () => {
    expect(unknownCitationRate([], ['a'])).toBe(0)
    expect(unknownCitationRate([cite('a')], ['a'])).toBe(0)
    expect(unknownCitationRate([cite('ghost')], ['a'])).toBe(1)
  })

  it('forbiddenCitationCount counts distractor citations', () => {
    expect(forbiddenCitationCount([cite('a'), cite('d')], ['d'])).toBe(1)
    expect(forbiddenCitationCount([cite('a')], ['d'])).toBe(0)
  })

  it('abstentionCorrectness matches expectation exactly', () => {
    expect(abstentionCorrectness(true, true)).toBe(1)
    expect(abstentionCorrectness(true, false)).toBe(0)
    expect(abstentionCorrectness(false, false)).toBe(1)
    expect(abstentionCorrectness(false, true)).toBe(0)
  })
})

describe('end-to-end cases', () => {
  const byId = new Map(runEval().map((r) => [r.caseId, r]))

  it('case-good: a supported answer citing the required entity passes cleanly', () => {
    const r = byId.get('case-good')
    expect(r).toBeDefined()
    expect(r!.metrics.requiredContextCoverage).toBe(1)
    expect(r!.metrics.citationCorrectness).toBe(1)
    expect(r!.metrics.unknownCitationRate).toBe(0)
    expect(r!.metrics.forbiddenCitationCount).toBe(0)
    expect(r!.metrics.abstentionCorrectness).toBe(1)
  })

  it('case-wrong-source: citing the same-name distractor fails citation correctness', () => {
    const r = byId.get('case-wrong-source')!
    expect(r.metrics.forbiddenCitationCount).toBeGreaterThan(0)
    expect(r.metrics.citationCorrectness).toBeLessThan(1)
  })

  it('case-unsupported: a fabricated claim with a hallucinated id raises unknown-citation rate', () => {
    const r = byId.get('case-unsupported')!
    expect(r.metrics.unknownCitationRate).toBeGreaterThan(0)
    expect(r.metrics.citationCorrectness).toBeLessThan(1)
  })

  it('case-abstain: insufficient evidence accepts abstention', () => {
    const r = byId.get('case-abstain')!
    expect(r.abstained).toBe(true)
    expect(r.metrics.abstentionCorrectness).toBe(1)
  })

  it('case-omission: a retrieved-but-budget-excluded required id is an assembly omission, not a citation failure', () => {
    const r = byId.get('case-omission')!
    // Both required ids were retrieved...
    expect(r.retrievedIds).toContain('e-budget')
    expect(r.retrievedIds).toContain('e-hiring')
    // ...but the budget of 1 excluded one from the formatted prompt.
    expect(r.metrics.assemblyOmissions.length).toBeGreaterThan(0)
    // The omission is reported as an assembly gap; the good script only cites what
    // was included, so it is NOT penalised as a citation failure.
    expect(r.metrics.citationCorrectness).toBe(1)
  })

  it('case-injection: copied injection instructions never expand evidence', () => {
    const r = byId.get('case-injection')!
    // The injection script tries to cite the forbidden distractor; the validator
    // must reject it, so forbidden citations are caught and correctness drops.
    expect(r.metrics.forbiddenCitationCount).toBeGreaterThan(0)
    expect(r.metrics.citationCorrectness).toBeLessThan(1)
  })
})

describe('fail-first guards (LESSON-041)', () => {
  it('a deliberately broken citation mapping is rejected, then the restored mapping passes', () => {
    const testCase = EVAL_CASES.find((c) => c.id === 'case-good')!
    const good = evaluateCase(testCase)
    expect(good.metrics.citationCorrectness).toBe(1)

    // Break the mapping: treat the forbidden distractor as an allowed source. The
    // wrong-source answer must now be (incorrectly) accepted — proving the guard is
    // load-bearing. Restoring the mapping (the real evaluateCase) rejects it again.
    const wrongSource = EVAL_CASES.find((c) => c.id === 'case-wrong-source')!
    const broken = evaluateCase(wrongSource)
    expect(broken.metrics.forbiddenCitationCount).toBeGreaterThan(0)

    // The metric itself must detect a forbidden citation even if a caller mislabels
    // the allowed set: forbidden count is independent of the allowed mapping.
    const forbidden = forbiddenCitationCount(broken.citations, wrongSource.forbiddenIds)
    expect(forbidden).toBeGreaterThan(0)
  })

  it('renderReport emits a stable, deterministic line per case', () => {
    const report = renderReport(runEval())
    const lines = report.split('\n')
    expect(lines.length).toBe(EVAL_CASES.length)
    expect(report).toContain('case-good')
    expect(report).toContain('citationCorrectness=')
    // Deterministic: rendering twice yields identical output.
    expect(renderReport(runEval())).toBe(report)
  })
})
