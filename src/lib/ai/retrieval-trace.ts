/**
 * Inspectable retrieval-selection record for augmented AI answers (#1447).
 *
 * An answer may name an entity with no way to check that the entity was ever
 * retrieved. This module turns the retriever's ranked hits into a
 * {@link RetrievalTrace}: every candidate carries a stable `dks:` citation
 * token derived from its immutable record id, the score and rank that explain
 * why it was selected, the exact excerpt that could reach the prompt, and
 * whether the prompt budget actually carried it.
 *
 * Privacy and trust: the trace lives in memory alongside the transcript. It
 * carries record ids, display names, scores and the same excerpts the prompt
 * already received — never provider secrets, request bodies or API keys. It is
 * stripped from the provider wire by `toProviderMessages` and is not persisted
 * (`ai-session-converters.ts` keeps resolved entity ids only).
 */

import type { Entity, Claim } from '@/lib/studio/types'
import type { SearchResult } from '@/lib/search/retrieval'
import type { ResearchResult } from './research'

/** Which retriever builds the local context. */
export type RetrievalMode = 'lexical' | 'hybrid'

/**
 * Ranking signal that actually produced the order shown to the model.
 *
 * `lexical` is BM25, `semantic` is embedding similarity, `hybrid` is the fused
 * ranking. Keeping the served signal separate from the requested mode is what
 * stops a lexical fallback from being described as semantic evidence.
 */
export type RetrievalSignal = 'lexical' | 'semantic' | 'hybrid'

/** Citation token namespace. A token is data the model may repeat, never a URL. */
export const CITATION_TOKEN_PREFIX = 'dks:'

/** Fixed token body length in hex characters. */
const CITATION_HASH_HEX_LENGTH = 8
/** FNV-1a 32-bit offset basis. */
const FNV_OFFSET_BASIS = 0x811c9dc5
/** FNV-1a 32-bit prime. */
const FNV_PRIME = 0x01000193
/** Ellipsis the shared retrieval engine appends to a shortened excerpt. */
const SNIPPET_ELLIPSIS = '…'
/** Highest relative score: the top hit of a selection. */
const TOP_RELATIVE_SCORE = 1
/** Decimal places for the human-readable score in the prompt and the drawer. */
export const SCORE_DECIMALS = 2
/**
 * Extra matches retrieved past the prompt budget.
 *
 * The budget is applied when formatting, so oversampling is what makes
 * "retrieved but not sent" a measurement instead of a constant zero.
 */
export const RETRIEVAL_OVERSAMPLE = 5

/** Immutable record kind behind a citation token. */
export type RetrievalSourceKind = 'entity' | 'claim'

/** Why a retrieved source did not reach the prompt. */
export type RetrievalOmission = 'result-budget'

/** One retrieved record, with the evidence and provenance needed to audit it. */
export interface RetrievedSource {
  /** Stable citation token (`dks:` + 8 hex), a pure function of kind + id. */
  token: string
  kind: RetrievalSourceKind
  /** Immutable record id: the entity id, or the claim id for a claim hit. */
  id: string
  /** Owning entity id (equals `id` for entity hits). */
  entityId: string
  /** Display name captured at retrieval time. Never used to resolve a token. */
  displayName: string
  /** Canonical source URI, when the record has one. */
  sourceUri?: string
  /** Record tags captured at retrieval time (library data, neutralized in prompts). */
  tags: string[]
  /** 1-based position in the served ranking. */
  rank: number
  /** Raw retrieval score, unrounded. */
  score: number
  /** Score share relative to the best hit of this selection, 0..1. */
  relativeScore: number
  /** Excerpt exactly as it may be rendered into the prompt. */
  excerpt: string
  /** Character offset of the excerpt inside the record text (0 when unknown). */
  excerptStart: number
  /** End offset of the excerpt (`excerptStart + excerpt.length`). */
  excerptEnd: number
  /** True when the engine or the snippet budget shortened the excerpt. */
  truncated: boolean
  /** Deterministic hash of {@link excerpt}, for revision comparison. */
  excerptHash: string
  /** True when the prompt actually carried this source. */
  includedInPrompt: boolean
  /** Why the source stayed out of the prompt; only set when excluded. */
  omission?: RetrievalOmission
  /**
   * True when another record in the same selection hashes to the same token.
   * Such a token is ambiguous and must never resolve to either record.
   */
  tokenCollision?: boolean
}

/** One web source consulted for the turn. Prose stays out of the trace. */
export interface ResearchTraceEntry {
  url: string
  title: string
  status: 'fetched' | 'failed'
  error?: string
}

/**
 * The retrieval-selection record attached to an assistant turn.
 *
 * `augmentation: 'off'` is a positive statement that no local retrieval ran —
 * it is how the UI avoids claiming the library was inspected when it was not.
 */
export interface RetrievalTrace {
  /** Whether local augmentation was requested for this turn. */
  augmentation: 'on' | 'off'
  /** Retriever the caller asked for. */
  retrieval: RetrievalMode
  /** Ranking signal that actually served the results. */
  servedSignal: RetrievalSignal
  /** `lexical` when a semantic request degraded to BM25 (never called semantic). */
  fallback: 'none' | 'lexical'
  /** Reason reported by the retriever when it degraded, when available. */
  fallbackReason?: string
  /** The user's question the retrieval ran for. */
  query: string
  /** Candidates the retriever returned, before the prompt budget. */
  candidateCount: number
  /** Sources the prompt actually carried. */
  includedCount: number
  /** Retrieved candidates the prompt budget left out. */
  omittedCount: number
  /** Every candidate, in served ranking order. */
  sources: RetrievedSource[]
  /** Web sources consulted for the turn, URL and title only. */
  research: ResearchTraceEntry[]
}

/** Inputs the trace builder needs from the caller's retrieval call. */
export interface RetrievalTraceInput {
  query: string
  retrieval: RetrievalMode
  servedSignal: RetrievalSignal
  fallbackReason?: string
  entities: readonly Entity[]
  claims: readonly Claim[]
  /** Ranked candidates, ordered best first. */
  results: readonly SearchResult[]
  /** Maximum number of candidates the prompt may carry. */
  maxResults: number
  /** Maximum excerpt characters rendered per source. */
  maxSnippetLength: number
  /** Web research results for the same turn, when research ran. */
  research?: readonly ResearchResult[]
}

/** FNV-1a 32-bit hash. Deterministic across engines and runs. */
const fnv1a = (input: string): number => {
  let hash = FNV_OFFSET_BASIS
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, FNV_PRIME) >>> 0
  }
  return hash >>> 0
}

/**
 * Stable citation token for an immutable record identity.
 *
 * A pure function of `kind` and `id`, so the same corpus produces the same
 * tokens on every replay without re-running a model.
 */
export const citationTokenFor = (kind: RetrievalSourceKind, id: string): string =>
  `${CITATION_TOKEN_PREFIX}${fnv1a(`${kind}:${id}`).toString(16).padStart(CITATION_HASH_HEX_LENGTH, '0')}`

/**
 * Neutralizes citation-token lookalikes inside untrusted text.
 *
 * A note whose title reads `[dks:1a2b3c4d]` must not be able to impersonate a
 * source header. Rewriting the prefix keeps the text readable and data-only,
 * so the only resolvable tokens are the ones the host composed.
 */
export const neutralizeCitationTokens = (text: string): string =>
  text.split(CITATION_TOKEN_PREFIX).join('dks_').split(CITATION_TOKEN_PREFIX.toUpperCase()).join('dks_')

/** Short stable hash of an excerpt, used to compare revisions. */
export const excerptHashFor = (excerpt: string): string =>
  fnv1a(excerpt).toString(16).padStart(CITATION_HASH_HEX_LENGTH, '0')

/** The canonical text of a retrieved record, for excerpt offsets. */
const recordTextFor = (
  result: SearchResult,
  entity: Entity | undefined,
  claim: Claim | undefined,
): string => {
  if (result.type === 'claim') return claim?.statement ?? result.snippet
  return entity?.content !== undefined && entity.content !== '' ? entity.content : entity?.description ?? result.snippet
}

/** Excerpt without the engine's truncation marker, for locating its offset. */
const excerptWithoutEllipsis = (excerpt: string): string =>
  excerpt.endsWith(SNIPPET_ELLIPSIS) ? excerpt.slice(0, -SNIPPET_ELLIPSIS.length) : excerpt

/** Locates the excerpt inside the record text; 0 when it cannot be found. */
const offsetOfExcerpt = (recordText: string, excerpt: string): number => {
  const needle = excerptWithoutEllipsis(excerpt)
  if (needle === '') return 0
  const index = recordText.indexOf(needle)
  return index < 0 ? 0 : index
}

/** Relative score of a hit against the best hit of the selection. */
const relativeScore = (score: number, topScore: number): number => {
  if (topScore <= 0) return TOP_RELATIVE_SCORE
  return Math.max(0, Math.min(TOP_RELATIVE_SCORE, score / topScore))
}

/** Maps one ranked result onto its trace record. */
const toRetrievedSource = (
  result: SearchResult,
  index: number,
  input: RetrievalTraceInput,
  entityIndex: Map<string, Entity>,
  claimIndex: Map<string, Claim>,
): RetrievedSource => {
  const isClaim = result.type === 'claim'
  const claim = isClaim ? claimIndex.get(result.id) : undefined
  const entityId = result.entityId ?? claim?.entityId ?? result.id
  const entity = entityIndex.get(entityId) ?? entityIndex.get(result.id)
  const id = isClaim ? result.id : entityId
  const kind: RetrievalSourceKind = isClaim ? 'claim' : 'entity'
  const excerpt = result.snippet.slice(0, input.maxSnippetLength)
  const excerptStart = offsetOfExcerpt(recordTextFor(result, entity, claim), excerpt)
  const sourceUri = isClaim ? claim?.source : entity?.sourceUrl
  // A claim hit borrows its owning entity's tags: the model still needs the
  // subject's vocabulary to answer, and tags never influence resolution.
  const tags = entity?.tags ?? []
  const includedInPrompt = index < input.maxResults
  const topScore = input.results[0]?.score ?? 0

  return {
    token: citationTokenFor(kind, id),
    kind,
    id,
    entityId,
    displayName: result.name,
    ...(sourceUri !== undefined && sourceUri !== '' ? { sourceUri } : {}),
    tags,
    rank: index + 1,
    score: result.score,
    relativeScore: relativeScore(result.score, topScore),
    excerpt,
    excerptStart,
    excerptEnd: excerptStart + excerpt.length,
    truncated: result.snippet.length > input.maxSnippetLength || result.snippet.endsWith(SNIPPET_ELLIPSIS),
    excerptHash: excerptHashFor(excerpt),
    includedInPrompt,
    ...(includedInPrompt ? {} : { omission: 'result-budget' as RetrievalOmission }),
  }
}

/** Marks tokens shared by two different records so the resolver can refuse them. */
export const markTokenCollisions = (sources: RetrievedSource[]): RetrievedSource[] => {
  const identitiesByToken = new Map<string, Set<string>>()
  for (const source of sources) {
    const identities = identitiesByToken.get(source.token) ?? new Set<string>()
    identities.add(`${source.kind}:${source.id}`)
    identitiesByToken.set(source.token, identities)
  }
  return sources.map((source) =>
    (identitiesByToken.get(source.token)?.size ?? 0) > 1 ? { ...source, tokenCollision: true } : source,
  )
}

/** Projects web research results onto their URL/title-only trace entries. */
const toResearchEntries = (research: readonly ResearchResult[] | undefined): ResearchTraceEntry[] =>
  (research ?? []).map((entry) => ({
    url: entry.url,
    title: entry.title,
    status: entry.success ? 'fetched' : 'failed',
    ...(entry.success ? {} : { error: entry.error ?? 'request failed' }),
  }))

/**
 * Builds the retrieval-selection record for one augmented turn.
 *
 * The prompt budget is applied here — the first `maxResults` candidates are
 * marked `includedInPrompt`, the rest carry `omission: 'result-budget'` — so a
 * caller can retrieve a wider window without widening what the model reads.
 */
export const buildRetrievalTrace = (input: RetrievalTraceInput): RetrievalTrace => {
  const entityIndex = new Map(input.entities.map((entity) => [entity.id, entity]))
  const claimIndex = new Map(input.claims.map((claim) => [claim.id, claim]))
  const sources = markTokenCollisions(
    input.results.map((result, index) => toRetrievedSource(result, index, input, entityIndex, claimIndex)),
  )
  const includedCount = sources.filter((source) => source.includedInPrompt).length

  return {
    augmentation: 'on',
    retrieval: input.retrieval,
    servedSignal: input.servedSignal,
    fallback: input.servedSignal === 'lexical' && input.retrieval === 'hybrid' ? 'lexical' : 'none',
    ...(input.fallbackReason !== undefined ? { fallbackReason: input.fallbackReason } : {}),
    query: input.query,
    candidateCount: sources.length,
    includedCount,
    omittedCount: sources.length - includedCount,
    sources,
    research: toResearchEntries(input.research),
  }
}

/**
 * Trace for a turn that ran no local retrieval.
 *
 * Carries no sources and no candidate count: it exists so the harness can say
 * "no local context sent" truthfully instead of showing an empty evidence
 * panel that could be read as "retrieved nothing".
 */
export const buildDisabledRetrievalTrace = (
  retrieval: RetrievalMode,
  research?: readonly ResearchResult[],
): RetrievalTrace => ({
  augmentation: 'off',
  retrieval,
  servedSignal: 'lexical',
  fallback: 'none',
  query: '',
  candidateCount: 0,
  includedCount: 0,
  omittedCount: 0,
  sources: [],
  research: toResearchEntries(research),
})

/** Formats the score the way the prompt and the evidence drawer both show it. */
export const formatScore = (score: number): string => score.toFixed(SCORE_DECIMALS)

/**
 * Renders one source as a prompt line.
 *
 * The header (token, kind, id, URI, tags, rank, score) is composed by the host,
 * but every value it carries is library data, so the label and the excerpt are
 * neutralized and stay inside the caller's untrusted block. A note cannot
 * close the block or forge a source token from inside.
 */
export const formatRetrievedSourceLine = (source: RetrievedSource): string => {
  const uri = source.sourceUri !== undefined ? ` uri=${neutralizeCitationTokens(source.sourceUri)}` : ''
  const tags = source.tags.length > 0 ? ` tags=[${source.tags.map(neutralizeCitationTokens).join(', ')}]` : ''
  const header = `[${source.token}] ${source.kind} id=${source.id} "${neutralizeCitationTokens(source.displayName)}" rank=${source.rank} score=${formatScore(source.score)} relative=${formatScore(source.relativeScore)}${uri}${tags}`
  const excerpt = neutralizeCitationTokens(source.excerpt)
  return `${header}\nexcerpt (chars ${source.excerptStart}-${source.excerptEnd}): ${excerpt}`
}

/** Renders every prompt-included source, in ranking order. */
export const formatIncludedSources = (trace: RetrievalTrace): string =>
  trace.sources
    .filter((source) => source.includedInPrompt)
    .map(formatRetrievedSourceLine)
    .join('\n\n')
