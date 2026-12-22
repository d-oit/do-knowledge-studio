/**
 * Local chat slice (Plan 157 Phase 3).
 *
 * The send path runs BM25 retrieval in a worker with a synchronous fallback,
 * and aborts any in-flight retrieval when the conversation is cleared, reset,
 * or replaced by an import. The abort controller is module-scoped so the
 * in-flight request is owned across action boundaries, not per-caller.
 */
import { isAbortError } from '@/lib/abort'
import { search, resetSearchCache as resetLexicalSearchCache, type SearchResult } from '@/lib/search/retrieval'
import { searchAsync, searchSemantic, resetSearchWorker } from '@/lib/search/search-worker-client'
import type { ChatMessage, Claim, Entity } from '../types'
import type { StudioState } from '../store-types'
import { generateId } from './claims-slice'
import type { StudioSlice } from './slice-types'
import { logger } from '@/lib/logging/logger'

/** Subsystem tag for local-chat slice logs. */
const log = logger.child({ area: 'chat' })

/** Keys owned by the local chat slice. */
export type ChatSlice = Pick<StudioState, 'chat' | 'chatLoading' | 'sendMessage' | 'clearChat'>

/** Maximum BM25 results requested for a local chat turn. */
const CHAT_RESULT_LIMIT = 5

/** Results quoted in a local answer; the rest stay available as citations. */
const MAX_ANSWER_SOURCES = 3
/** Longest excerpt quoted for one source, in characters. */
const MAX_EXCERPT_CHARS = 280
/** Blank-line separator between Markdown blocks. */
const MARKDOWN_BLOCK_GAP = /\n{2,}/

/** Intent words that matching them would not make an excerpt more relevant. */
const QUERY_STOPWORDS = new Set([
  'a', 'about', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'could', 'did',
  'do', 'does', 'explain', 'for', 'from', 'give', 'had', 'has', 'have', 'how', 'in',
  'is', 'it', 'its', 'list', 'me', 'my', 'not', 'of', 'on', 'or', 'should', 'show',
  'summarize', 'summary', 'tell', 'that', 'the', 'these', 'this', 'those', 'to',
  'use', 'useful', 'was', 'were', 'what', 'when', 'where', 'which', 'who', 'why',
  'with', 'would', 'you', 'your',
])

/** Abort controller for the in-flight local-chat retrieval. */
let chatSendAbort: AbortController | null = null

/**
 * Abort and drop any in-flight chat retrieval. Called by `clearChat`,
 * `importData`/`importWithRollback`, and `resetStore` so a pending send can't
 * append its assistant reply into a conversation that has been replaced.
 *
 * `set` is threaded in because clearing the controller is NOT enough: the
 * aborted send's catch sees `chatSendAbort !== controller` and returns early,
 * so `chatLoading` would stay `true` forever — the chat view renders a
 * permanent typing indicator and refuses further sends. Whoever cancels the
 * request owns clearing the indicator.
 */
export const abortChatSend = (
  get?: () => StudioState,
  set?: (partial: Partial<StudioState>) => void,
): void => {
  chatSendAbort?.abort()
  chatSendAbort = null
  // Only write when the flag is actually set. A redundant `set` here would
  // trigger a persist write, which is a real cost on every import/reset and
 // perturbs failure-injection tests that count setItem calls.
  if (get?.().chatLoading) set?.({ chatLoading: false })
}

/** Query terms worth matching against an excerpt, lowercased. */
const queryTerms = (query: string): string[] =>
  [...new Set(query.toLowerCase().split(/[^\p{L}\p{N}]+/u))]
    .filter((term) => term.length > 1 && !QUERY_STOPWORDS.has(term))

/** Markdown blocks, kept verbatim so formatting survives into the chat bubble. */
const blocksOf = (text: string): string[] =>
  text
    .split(MARKDOWN_BLOCK_GAP)
    .map((block) => block.trim())
    .filter((block) => block.length > 0)

/** Number of query terms a block contains. */
const blockScore = (block: string, terms: string[]): number => {
  const lower = block.toLowerCase()
  return terms.reduce((total, term) => (lower.includes(term) ? total + 1 : total), 0)
}

/** Drops a first line that only repeats the source name shown above it. */
const withoutRepeatedTitle = (text: string, name: string): string => {
  const title = name.trim().toLowerCase()
  if (title === '') return text
  const [first = '', ...rest] = text.split('\n')
  const plainFirst = first
    .replace(/^[#>\s-]+/, '')
    .replace(/[*_`]/g, '')
    .trim()
    .toLowerCase()
  if (plainFirst !== title) return text
  const remainder = rest.join('\n').trim()
  return remainder.length > 0 ? remainder : text
}

/** Markup-free lowercase text, for detecting duplicated prose. */
const normalizeProse = (text: string): string =>
  text.replace(/[#*_`>]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase()

interface AnswerExcerpt {
  name: string
  excerpt: string
  /** Whether the excerpt contains at least one query term. */
  matched: boolean
}

/**
 * A contiguous Markdown window starting at the block that best matches the
 * question. Blocks are never flattened: headings, quotes, and lists are what
 * make a note readable in chat, so the excerpt keeps its structure and is only
 * bounded by length.
 */
const markdownExcerpt = (
  text: string,
  terms: string[],
  name: string,
): { excerpt: string; matched: boolean } | null => {
  const blocks = blocksOf(text)
  if (blocks.length === 0) return null
  let start = 0
  let bestScore = 0
  blocks.forEach((block, index) => {
    const score = blockScore(block, terms)
    if (score > bestScore) {
      bestScore = score
      start = index
    }
  })
  const chunks: string[] = []
  let length = 0
  for (let index = start; index < blocks.length; index += 1) {
    const block = blocks[index] ?? ''
    if (length > 0 && length + block.length > MAX_EXCERPT_CHARS) break
    chunks.push(block)
    length += block.length + 2
  }
  const excerpt = withoutRepeatedTitle(chunks.join('\n\n'), name)
  return {
    excerpt:
      excerpt.length > MAX_EXCERPT_CHARS
        ? `${excerpt.slice(0, MAX_EXCERPT_CHARS).trimEnd()}…`
        : excerpt,
    matched: bestScore > 0,
  }
}

/** Searchable prose for a matched result, from live state rather than the snippet. */
const resultText = (
  result: SearchResult,
  entitiesById: Map<string, Entity>,
  claimsById: Map<string, Claim>,
): string => {
  if (result.type === 'claim') {
    const claim = claimsById.get(result.id)
    return claim === undefined
      ? result.snippet
      : [claim.statement, claim.evidence, claim.source].filter(Boolean).join('\n\n')
  }
  const entity = entitiesById.get(result.id)
  if (entity === undefined) return result.snippet
  const description = entity.description.trim()
  const content = entity.content.trim()
  // The editor derives a description from the content when the author leaves
  // it blank, so quoting both would repeat the same passage twice.
  const descriptionIsDerived =
    description !== '' && normalizeProse(content).includes(normalizeProse(description))
  return [descriptionIsDerived ? '' : description, content].filter(Boolean).join('\n\n')
}

/** One quote per cited entity, so several claims cannot crowd out other sources. */
const answerExcerpts = (
  results: SearchResult[],
  query: string,
  entities: Entity[],
  claims: Claim[],
): AnswerExcerpt[] => {
  const terms = queryTerms(query)
  const entitiesById = new Map(entities.map((entity) => [entity.id, entity]))
  const claimsById = new Map(claims.map((claim) => [claim.id, claim]))
  const seen = new Set<string>()
  const excerpts: AnswerExcerpt[] = []
  for (const result of results) {
    const sourceKey = result.entityId ?? result.id
    if (seen.has(sourceKey)) continue
    const name = result.entityName ?? result.name
    const best = markdownExcerpt(resultText(result, entitiesById, claimsById), terms, name)
    if (best === null) continue
    seen.add(sourceKey)
    excerpts.push({ name, ...best })
    if (excerpts.length === MAX_ANSWER_SOURCES) break
  }
  return excerpts
}

/** Builds the local assistant chat reply from BM25 results. Shared by the
 * worker-backed async path and the synchronous fallback so both render an
 * identical, deterministic answer (AGENTS.md: local-first, never hang the UI). */
const buildLocalChatReply = (
  results: SearchResult[],
  query: string,
  entities: Entity[],
  claims: Claim[],
): ChatMessage => {
  const cited = results.map((r) => ({
    entityId: r.entityId ?? r.id,
    entityName: r.entityName ?? r.name,
    snippet: r.snippet,
  }))
  const excerpts = results.length === 0 ? [] : answerExcerpts(results, query, entities, claims)
  const count = results.length === 1 ? '1 match' : `${results.length} matches`
  return {
    id: generateId(),
    role: 'assistant',
    content:
      results.length === 0
        ? "I could not find a direct match in your local library. Try rephrasing with keywords that appear in your entity names or descriptions, or capture a new entity first via the Editor."
        : excerpts.length > 0
          ? [
              `Based on ${count} in your library:`,
              ...excerpts.map((entry) => `**${entry.name}**\n\n${entry.excerpt}`),
              excerpts.some((entry) => entry.matched)
                ? 'Open a citation to read the full source.'
                : 'None of these directly answer the question. Open a source, or rephrase with terms from your notes.',
            ].join('\n\n')
          : `Based on ${count} in your library, but no passage directly answers that. Open a citation to read the full note, or ask about a specific entity.`,
    citations: cited,
    timestamp: new Date().toISOString(),
  }
}

/** Builds the chat slice of the studio store. */
export const createChatSlice: StudioSlice<ChatSlice> = (set, get) => ({
  chat: [],
  chatLoading: false,

  sendMessage: (content) => {
    const userMsg: ChatMessage = {
      id: generateId(),
      role: 'user',
      content,
      timestamp: new Date().toISOString(),
    }
    set((state) => ({ chat: [...state.chat, userMsg], chatLoading: true }))

    // Cancel any in-flight retrieval from a previous send so a newer message
    // never races a stale search result (AGENTS.md: AbortController for all
    // async work). The active controller owns state updates; stale ones are
    // dropped on abort.
    chatSendAbort?.abort()
    const controller = new AbortController()
    chatSendAbort = controller

    const { entities, claims, semanticSearchEnabled } = get()
    // Hybrid retrieval only when semantic search is on: it runs on the main
    // thread and may pay a one-off model download, so the default chat path
    // stays the worker-backed lexical one. `searchSemantic` falls back to
    // lexical internally, so a failed embedder still answers from BM25.
    const retrieval: Promise<SearchResult[]> = semanticSearchEnabled
      ? searchSemantic(entities, claims, content, CHAT_RESULT_LIMIT, controller.signal).then(
          (outcome) => outcome.results,
        )
      : searchAsync(entities, claims, content, CHAT_RESULT_LIMIT, controller.signal)
    return retrieval
      .then((results) => {
        if (controller.signal.aborted) return
        const reply = buildLocalChatReply(results, content, entities, claims)
        set((state) => ({ chat: [...state.chat, reply], chatLoading: false }))
      })
      .catch((err: unknown) => {
        // A stale send no longer owns chat state; the active controller owns
        // the reply and the typing indicator.
        if (chatSendAbort !== controller) return
        set({ chatLoading: false })
        if (isAbortError(err)) return

        // The worker-backed async path failed (worker error, late module
        // load, etc.). Fall back to the synchronous engine so the local-
        // first chat still answers instead of hanging on the indicator.
        let results: SearchResult[] = []
        const current = get()
        try {
          results = search(current.entities, current.claims, content, CHAT_RESULT_LIMIT)
        } catch (fallbackErr) {
          log.error('Local chat synchronous fallback failed', { error: fallbackErr })
        }
        const reply = buildLocalChatReply(results, content, current.entities, current.claims)
        set((state) => ({ chat: [...state.chat, reply], chatLoading: false }))
      })
  },

  clearChat: () => {
    abortChatSend(get, set)
    set({ chat: [], chatLoading: false })
  },
})

/** Drops both the main-thread index and the worker corpus on import/reset/lock. */
export const resetSearchCache = (): void => {
  resetLexicalSearchCache()
  resetSearchWorker()
}
