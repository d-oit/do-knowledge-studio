'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import { toast } from 'sonner'
import { sendChatStream, buildMessagesAsync, useRateLimiter } from '@/lib/ai'
import { translate } from '@/lib/i18n/messages/ai'
import type { ChatMessage } from '@/lib/ai'
import type { Entity, Claim } from '@/lib/studio/types'
import type { AIProvider } from '@/lib/studio/ai-settings'
import { logger } from '@/lib/logging/logger'
import { runResearchTurn } from '@/lib/ai/research-turn'
import type { ResearchReceipt } from '@/lib/ai/research-receipt'
import { saveResearchReceipt } from '@/lib/studio/research-receipt-repository'
import { leavesDevice } from '@/lib/synthesis/extraction'
import {
  armRequestTimeout,
  friendlyErrorMessage,
  snapshotReplyMeta,
  withMergedAttribution,
  withTrailingAssistantMessage,
} from './ai-harness-chat-helpers'

/** Subsystem tag for AI-harness chat-turn logs. */
const log = logger.child({ area: 'ai' })

const INITIAL_ASSISTANT_MESSAGE: ChatMessage = {
  id: 'init-assistant',
  role: 'assistant',
  content:
    'AI agent ready to assist with knowledge synthesis. Ask me anything about your local knowledge base.',
}

const RATE_LIMIT_MESSAGE =
  'I\u2019m being rate-limited \u2014 please slow down and try again in a few seconds.'

const REQUEST_TIMEOUT_MS = 120_000

/** Options controlling one AI Harness chat session. */
export interface UseAiHarnessChatOptions {
  provider: AIProvider
  model: string
  apiKey: string
  augment: boolean
  allowWebResearch: boolean
  ollamaCpuOnly: boolean
  ollamaBaseUrl: string
  localDevice: 'wasm' | 'webgpu'
  entities: Entity[]
  claims: Claim[]
  requiresKey: boolean
  /** Opt in to fused lexical + semantic retrieval for the local context. */
  semanticSearchEnabled?: boolean
  /**
   * Consent to retain a bounded excerpt of each fetched page in the research
   * receipt (#1459). Off means raw page text stays memory-only.
   */
  retainResearchExcerpts?: boolean
  /**
   * Active durable-session ID (#1446 PR 3). When it changes, any in-flight
   * stream is aborted so a stale turn cannot leak into the newly active
   * session's transcript. Absent/null means an ephemeral conversation and
   * leaves the session guard neutral.
   */
  activeSessionId?: string | null
}

/**
 * Owns the AI Harness chat session: message history, input, loading state,
 * rate limiting, the completion signal, and the streaming send pipeline. Kept
 * outside the view component so the view stays small and the send flow is
 * unit-testable.
 */
export const useAiHarnessChat = ({
  provider,
  model,
  apiKey,
  augment,
  allowWebResearch,
  ollamaCpuOnly,
  ollamaBaseUrl,
  localDevice,
  entities,
  claims,
  requiresKey,
  semanticSearchEnabled = false,
  retainResearchExcerpts = false,
  activeSessionId = null,
}: UseAiHarnessChatOptions) => {
  const [messages, setMessages] = useState<ChatMessage[]>([INITIAL_ASSISTANT_MESSAGE])
  const [input, setInput] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [cooldownMs, setCooldownMs] = useState(0)
  // Bumped once per turn that genuinely completed (assistant content produced,
  // no abort, no provider error). `isLoading` alone cannot carry this signal:
  // it also drops when a turn fails or is stopped, so a consumer keyed on it
  // would announce those turns as successful.
  const [completedTurns, setCompletedTurns] = useState(0)
  const [failedTurns, setFailedTurns] = useState(0)
  // Receipt of the turn's web research, for the review panel (#1459). Null when
  // the turn researched nothing, so the panel never shows a stale record.
  const [researchReceipt, setResearchReceipt] = useState<ResearchReceipt | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  // Current durable-session ID, mirrored into a ref so stream callbacks read the
  // latest value without re-creating `handleSend` mid-stream. Updated after
  // commit (never during render); the view also aborts synchronously on switch
  // (ai-harness-view.tsx) so no provider delta can land in the commit window.
  const sessionRef = useRef<string | null>(activeSessionId)
  // Latest transcript for `handleSend`, so a streamed chunk does not change
  // the callback's identity and re-render every child that receives it. The
  // ref is updated after commit (never during render); a send always runs
  // after the previous commit's effects.
  const messagesRef = useRef(messages)
  useEffect(() => {
    messagesRef.current = messages
  }, [messages])
  const { canRequest } = useRateLimiter()

  useEffect(() => {
    if (cooldownMs <= 0) return
    const timer = setTimeout(() => { setCooldownMs((ms) => Math.max(0, ms - 1000)) }, 1000)
    return () => { clearTimeout(timer) }
  }, [cooldownMs])

  // Abort any in-flight turn when the view unmounts. Without this the
  // provider stream keeps running (and keeps invoking `setMessages` on an
  // unmounted hook) until the request settles, leaking the AbortController
  // and the partially rendered transcript.
  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [])

  // Abort any in-flight turn when the active durable session changes (#1446 PR 3):
  // a stream owned by the previous session must not write into the newly active
  // session's transcript. Clearing `abortRef` and `isLoading` here also means the
  // stale turn's `finally` (which only clears loading while it still owns the
  // ref) cannot re-enable the composer underneath a newer turn.
  useEffect(() => {
    const changed = sessionRef.current !== activeSessionId
    sessionRef.current = activeSessionId
    if (!changed) return
    abortRef.current?.abort()
    abortRef.current = null
    setIsLoading(false)
    // A receipt belongs to the turn that produced it; switching sessions must
    // not leave the previous session's evidence in the panel.
    setResearchReceipt(null)
  }, [activeSessionId])

  const handleSend = useCallback(async (overrideInput?: string) => {
    // Suggestion chips send explicitly via overrideInput (their click precedes
    // the setInput re-render); the composer sends its own state. Resolving the
    // text once keeps the guard, the user bubble, and the request identical.
    const text = (overrideInput ?? input).trim()
    if (!text) return
    if (requiresKey && !apiKey) {
      toast.error(translate('ai.chat.error.missingKey'))
      return
    }

    const decision = canRequest()
    if (!decision.allowed) {
      setMessages((m) => [
        ...m,
        { id: crypto.randomUUID(), role: 'assistant', content: RATE_LIMIT_MESSAGE },
      ])
      setCooldownMs(decision.retryAfterMs ?? 5000)
      return
    }

    const userMsg: ChatMessage = { id: crypto.randomUUID(), role: 'user', content: text }
    setMessages((m) => [...m, userMsg])
    // `messagesRef` normally syncs after commit. A second send dispatched in the
    // same batch (a double click, or a retry before the first render commits)
    // would otherwise build its prompt from a transcript that lacks the previous
    // user turn (plan 264 #22), so the ref is advanced here as well; the commit's
    // effect then replaces it with the authoritative list.
    messagesRef.current = [...messagesRef.current, userMsg]
    setInput('')
    setIsLoading(true)

    // Snapshot the requested provider and target now, before any await: the
    // user may switch targets mid-turn, and the reply must stay attributed to
    // what was actually requested at dispatch time.
    const replyMeta = snapshotReplyMeta(provider, model)

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    // Read through a function so static analysis does not narrow `signal.aborted`
    // to false across the awaited work below.
    const isAborted = (): boolean => controller.signal.aborted
    // The durable session this turn belongs to (#1446 PR 3), captured at dispatch.
    const turnSessionId = sessionRef.current
    // Whether this turn still owns the transcript: not aborted, not superseded by
    // a newer turn, and still in the session that was active at dispatch. A turn
    // that fails any of these must not write into the current transcript.
    const ownsTranscript = (): boolean =>
      !isAborted() && abortRef.current === controller && sessionRef.current === turnSessionId

    const requestTimeout = armRequestTimeout(controller, REQUEST_TIMEOUT_MS)

    try {
      // Research is a per-turn opt-in: with it off the turn has no URLs to
      // research, so no request is made and no receipt is written.
      const research = await runResearchTurn({
        text: allowWebResearch ? text : '',
        provider,
        sessionId: turnSessionId ?? null,
        turnId: userMsg.id ?? null,
        retainExcerpts: retainResearchExcerpts,
        providerDisclosed: leavesDevice(provider),
        signal: controller.signal,
        persist: saveResearchReceipt,
        onFetchStart: (count) => {
          toast.info(translate('ai.chat.fetch.urls', String(count)))
        },
        buildMessages: (results) =>
          buildMessagesAsync(
            messagesRef.current.filter((m) => m.role !== 'system'),
            text,
            entities,
            claims,
            augment,
            results.length > 0 ? results : undefined,
            { retrieval: semanticSearchEnabled ? 'hybrid' : 'lexical' },
            controller.signal,
          ),
      })
      if (research.receipt !== null) setResearchReceipt(research.receipt)
      if (research.failedCount > 0) {
        toast.warning(translate('ai.chat.fetch.urlsFailed', String(research.failedCount)))
      }

      // The turn may have been stopped or superseded while research or
      // retrieval was running; nothing below may touch the transcript then.
      if (isAborted()) return
      const apiMessages = research.messages

      // The assistant bubble is created with its first content, never as an
      // empty placeholder: a provider failure or an abort before the first
      // delta would otherwise leave a blank bubble in the transcript.
      let streamedContent = ''
      let assistantBubbleStarted = false

      const upsertAssistantBubble = (content: string) => {
        // A stopped, superseded, or session-switched turn keeps its partial text
        // and ignores every later delta: the provider forwards chunks until
        // generation settles, which can be well after the abort (#1446 PR 3).
        if (!ownsTranscript()) return
        if (assistantBubbleStarted) {
          setMessages((m) => withTrailingAssistantMessage(m, content))
          return
        }
        assistantBubbleStarted = true
        setMessages((m) => [
          ...m,
          { id: crypto.randomUUID(), role: 'assistant', content, replyMeta },
        ])
      }

      const result = await sendChatStream(
        {
          provider,
          model,
          apiKey,
          messages: apiMessages,
          signal: controller.signal,
          ollamaCpuOnly,
          ollamaBaseUrl,
          localDevice,
        },
        (chunk) => {
          streamedContent += chunk
          upsertAssistantBubble(streamedContent)
        },
      )

      // A stopped, superseded, or session-switched turn settles without touching
      // the transcript or the completion signal: the active turn owns them now
      // (#1446 PR 3). This guard also covers the attribution merge and the
      // completed-turn count below, which run with no await in between.
      if (!ownsTranscript()) return
      // A provider can answer without emitting any delta: the in-browser local
      // adapter returns the whole reply on the result when its streamer stayed
      // silent (a non-streamed fallback generation). Rendering only from
      // `onChunk` would leave the turn without a bubble, so fall back to the
      // awaited result whenever nothing was streamed.
      if (streamedContent === '' && result.content !== '') {
        upsertAssistantBubble(result.content)
      }

      // Merge provider-reported attribution (serving model, request ID, usage,
      // finish reason) into the turn's replyMeta now that the stream has
      // settled (#1463). Guarded by isAborted above: a stopped or superseded
      // turn must not receive a late response's identity.
      if (result.attribution !== undefined) {
        setMessages((m) => withMergedAttribution(m, result.attribution))
      }

      // Reached only by a turn that settled normally, so this is the success
      // signal: a provider failure lands in the catch below and an abort
      // returns from it, and a turn that produced no assistant content is not
      // an answer worth announcing either.
      if (streamedContent !== '' || result.content !== '') {
        setCompletedTurns((turns) => turns + 1)
      }
    } catch (err) {
      // A superseded or session-switched turn reports nothing: the newer turn (or
      // the newly active session) owns the transcript, the loading state, and its
      // own timeout. (`stop` and the timeout leave `abortRef` pointing at this
      // controller, so they keep their handling.)
      if (abortRef.current !== controller || sessionRef.current !== turnSessionId) return
      if (requestTimeout.didTimeOut()) {
        setMessages((m) => [
          ...m,
          {
            id: crypto.randomUUID(),
            role: 'assistant',
            content: `[Error] ${translate('ai.chat.error.timeout')}\n\n${translate('ai.chat.error.hint')}`,
          },
        ])
        // This branch never reaches the success signal below, which requires the
        // awaited result — so without this the quiet transcript would say nothing
        // at all about a failed turn. A partial bubble may already exist (chunks
        // are forwarded as they stream, and the reader can fail mid-stream), so
        // "failed" here means the turn did not complete, not that it produced no
        // content (review on #926).
        setFailedTurns((turns) => turns + 1)
        return
      }

      // Aborting (the turn was superseded, or generation was stopped) keeps
      // whatever already streamed and adds nothing: the bubble only exists once
      // content does, so an aborted turn never leaves an empty bubble behind.
      // Mark the partial assistant bubble as interrupted so the UI shows an
      // explicit "Interrupted" state with Retry — never auto-resumes (#1446 audit).
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (ownsTranscript()) {
          setMessages((m) => {
            const last = m[m.length - 1]
            if (last === undefined || last.role !== 'assistant' || last.interrupted) return m
            const updated = [...m]
            updated[updated.length - 1] = { ...last, interrupted: true }
            return updated
          })
        }
        return
      }
      log.error('AI harness send failed', { error: err })
      const friendly = friendlyErrorMessage(err)
      setMessages((m) => [
        ...m,
        { id: crypto.randomUUID(), role: 'assistant', content: `[Error] ${friendly}\n\n${translate('ai.chat.error.hint')}` },
      ])
      setFailedTurns((turns) => turns + 1)
    } finally {
      requestTimeout.clear()
      // Only the current turn may end loading: a superseded turn settling late
      // must not re-enable the composer mid-stream of the newer one.
      if (abortRef.current === controller) {
        abortRef.current = null
        setIsLoading(false)
      }
    }
  }, [
    input,
    requiresKey,
    semanticSearchEnabled,
    apiKey,
    canRequest,
    provider,
    model,
    augment,
    allowWebResearch,
    retainResearchExcerpts,
    ollamaCpuOnly,
    ollamaBaseUrl,
    localDevice,
    entities,
    claims,
  ])

  const stop = useCallback(() => {
    abortRef.current?.abort()
  }, [])

  return {
    messages,
    setMessages,
    input,
    setInput,
    isLoading,
    completedTurns,
    failedTurns,
    cooldownMs,
    researchReceipt,
    handleSend,
    stop,
  }
}
