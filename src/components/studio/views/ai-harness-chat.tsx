'use client'

import { useState, useEffect, useRef } from 'react'
import { Bot, User, Send, Square, Sparkles, Lightbulb, Cpu, Cloud, Route } from 'lucide-react'
import { cn } from '@/lib/utils'
import { motion } from 'framer-motion'
import { translate as announceT } from '@/lib/i18n/messages/announce'
import { translate as aiT } from '@/lib/i18n/messages/ai'
import type { ChatMessage, ChatReplyMeta, RetrievedSource } from '@/lib/ai'
import { PROVIDER_LABELS } from '@/lib/ai'
import { AiAnswerContent, AiAnswerEvidence } from './ai-harness-evidence'

interface PromptSuggestion {
  label: string
  prompt: string
}

interface ChatPanelProps {
  messages: ChatMessage[]
  isLoading: boolean
  /**
   * Count of turns the session finished successfully (from
   * `useAiHarnessChat`). This — not `isLoading` — drives the completion
   * announcement, because a failed or stopped turn also clears `isLoading`.
   */
  completedTurns?: number
  failedTurns?: number
  input: string
  setInput: (v: string) => void
  handleSend: (overrideInput?: string) => void | Promise<void>
  onStop?: () => void
  reducedMotion: boolean
  augment: boolean
  effectiveModel: string
  cooldownMs?: number
  suggestions?: PromptSuggestion[]
  /**
   * Entity ids that still exist, so a citation whose source was deleted after
   * retrieval is flagged as stale instead of linking to nothing (#1447).
   */
  availableEntityIds?: ReadonlySet<string>
  /** Navigate from a citation marker or evidence row to its source (#1447). */
  onNavigateSource?: (source: RetrievedSource) => void
}

/** Providers that run fully on this device (no remote inference). */
const LOCAL_PROVIDERS = new Set(['local', 'chrome-ai', 'ollama'])

/**
 * Compact accessible reply attribution shown under an assistant bubble.
 *
 * Displays the provider context (local vs remote) and the requested model or
 * router slug snapped at dispatch time. The actually-served model is shown
 * only when the provider explicitly reported it — never inferred from a
 * router slug. Provider-reported request ID, token usage, and finish reason
 * are shown when present (#1463). Rendered as a non-interactive detail
 * region; keyboard users reach it through standard browse mode since it
 * carries no focusable elements.
 */
const ReplyMetaDetail = ({ meta }: { meta: ChatReplyMeta }) => {
  const isLocal = LOCAL_PROVIDERS.has(meta.provider)
  const ContextIcon = isLocal ? Cpu : Cloud
  const contextLabel = isLocal
    ? aiT('ai.chat.replyMeta.localContext')
    : aiT('ai.chat.replyMeta.remoteContext')
  const providerLabel = PROVIDER_LABELS[meta.provider]
  const kindLabel = meta.targetKind === 'router'
    ? aiT('ai.chat.replyMeta.router')
    : meta.targetKind === 'model'
      ? aiT('ai.chat.replyMeta.model')
      : null

  // Format token usage compactly: only fields the provider reported (#1463).
  // Labels go through aiT so non-English locales are not stuck with English.
  const usageParts: string[] = []
  if (meta.usage?.promptTokens !== undefined) {
    usageParts.push(aiT('ai.chat.replyMeta.usageIn', String(meta.usage.promptTokens)))
  }
  if (meta.usage?.completionTokens !== undefined) {
    usageParts.push(aiT('ai.chat.replyMeta.usageOut', String(meta.usage.completionTokens)))
  }
  if (meta.usage?.totalTokens !== undefined) {
    usageParts.push(aiT('ai.chat.replyMeta.usageTotal', String(meta.usage.totalTokens)))
  }
  const usageLabel = usageParts.length > 0 ? usageParts.join(' · ') : null

  return (
    <div
      className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-caption text-ink-faint"
      role="note"
      aria-label={aiT('ai.chat.replyMeta.ariaLabel')}
    >
      <span className="flex items-center gap-1">
        <ContextIcon className="h-3 w-3" aria-hidden="true" />
        <span>{contextLabel}</span>
        <span aria-hidden="true">·</span>
        <span>{providerLabel}</span>
      </span>
      <span className="flex items-center gap-1">
        {meta.targetKind === 'router' && <Route className="h-3 w-3" aria-hidden="true" />}
        <span>
          {aiT('ai.chat.replyMeta.requestedTarget')}:{' '}
          <span className="font-mono">{meta.requestedTarget}</span>
          {kindLabel && <span className="text-ink-faint"> ({kindLabel})</span>}
        </span>
      </span>
      {meta.servingModel && meta.servingModel !== meta.requestedTarget && (
        <span className="flex items-center gap-1">
          <span aria-hidden="true">·</span>
          <span>
            {aiT('ai.chat.replyMeta.servingModel')}:{' '}
            <span className="font-mono">{meta.servingModel}</span>
          </span>
        </span>
      )}
      {meta.requestId !== undefined && (
        <span className="flex items-center gap-1">
          <span aria-hidden="true">·</span>
          <span>
            {aiT('ai.chat.replyMeta.requestId')}:{' '}
            <span className="font-mono">{meta.requestId}</span>
          </span>
        </span>
      )}
      {usageLabel !== null && (
        <span className="flex items-center gap-1">
          <span aria-hidden="true">·</span>
          <span>
            {aiT('ai.chat.replyMeta.usage')}:{' '}
            <span className="font-mono">{usageLabel}</span>
          </span>
        </span>
      )}
      {meta.finishReason !== undefined && (
        <span className="flex items-center gap-1">
          <span aria-hidden="true">·</span>
          <span>
            {aiT('ai.chat.replyMeta.finishReason')}:{' '}
            <span className="font-mono">{meta.finishReason}</span>
          </span>
        </span>
      )}
    </div>
  )
}

/** Single chat message row with avatar, bubble styling, citations and evidence. */
const ChatMessageRow = ({
  message,
  reducedMotion,
  availableEntityIds,
  onNavigateSource,
}: {
  message: ChatMessage
  reducedMotion: boolean
  availableEntityIds?: ReadonlySet<string>
  onNavigateSource?: (source: RetrievedSource) => void
}) => (
  <motion.div
    initial={reducedMotion ? false : { opacity: 0, y: 6 }}
    animate={reducedMotion ? undefined : { opacity: 1, y: 0 }}
    transition={reducedMotion ? { duration: 0 } : { duration: 0.25 }}
    className={cn('flex gap-2.5', message.role === 'user' ? 'flex-row-reverse' : 'flex-row')}
  >
    <div
      className={cn(
        'flex h-7 w-7 shrink-0 items-center justify-center rounded-full',
        message.role === 'user'
          ? 'bg-primary text-primary-foreground'
          : 'bg-saffron-soft text-saffron-deep',
      )}
    >
      {message.role === 'user' ? <User className="h-3.5 w-3.5" /> : <Bot className="h-3.5 w-3.5" />}
    </div>
    <div className={cn('max-w-[80%]', message.role === 'user' && 'flex flex-col items-end')}>
      <div
        className={cn(
          'rounded-2xl px-3.5 py-2.5 text-body-sm leading-relaxed',
          message.role === 'user'
            ? 'bg-primary text-primary-foreground rounded-tr-sm'
            : 'bg-muted text-ink rounded-tl-sm',
        )}
      >
        {message.role === 'assistant'
          ? (
            <AiAnswerContent
              content={message.content}
              trace={message.retrievalTrace}
              {...(availableEntityIds !== undefined ? { availableEntityIds } : {})}
              {...(onNavigateSource !== undefined ? { onNavigateSource } : {})}
            />
          )
          : message.content}
      </div>
      {message.role === 'assistant' && message.interrupted && (
        <div className="mt-1 flex items-center gap-2 text-label text-ink-mute">
          <span className="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-label font-medium text-ink-soft">
            {aiT('ai.chat.interrupted')}
          </span>
          <span className="text-ink-faint">{aiT('ai.chat.interruptedHint')}</span>
        </div>
      )}
      {message.role === 'assistant' && (
        <AiAnswerEvidence
          content={message.content}
          trace={message.retrievalTrace}
          {...(availableEntityIds !== undefined ? { availableEntityIds } : {})}
          {...(onNavigateSource !== undefined ? { onNavigateSource } : {})}
        />
      )}
      {message.role === 'assistant' && message.replyMeta && (
        <ReplyMetaDetail meta={message.replyMeta} />
      )}
    </div>
  </motion.div>
)

/** Animated typing indicator shown while the AI is processing. */
const ChatTypingIndicator = () => (
  <div className="flex gap-2.5">
    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-saffron-soft text-saffron-deep">
      <Bot className="h-3.5 w-3.5" />
    </div>
    <div className="rounded-2xl rounded-tl-sm bg-muted px-3.5 py-2.5 text-body-sm text-ink-mute">
      Thinking…
    </div>
  </div>
)

/** Row of clickable prompt suggestion chips. */
const ChatSuggestionChips = ({
  suggestions,
  onSend,
}: {
  suggestions: PromptSuggestion[]
  onSend: (prompt: string) => void | Promise<void>
}) => (
  <div className="border-t border-border bg-muted/20 px-3 py-2">
    <p className="mb-1.5 flex items-center gap-1 text-label font-semibold uppercase tracking-wide text-ink-faint">
      <Lightbulb className="h-3 w-3 text-saffron" aria-hidden="true" />
      {aiT('ai.harness.suggestions.label')}
    </p>
    <div className="flex flex-wrap gap-1.5">
      {suggestions.map((s) => (
        <button
          key={s.label}
          type="button"
          onClick={() => { void onSend(s.prompt) }}
          className="rounded-full border border-border bg-background px-2.5 py-1 text-label font-medium text-ink-soft transition-all hover:border-saffron/40 hover:text-ink press-scale focus-ring min-h-touch"
        >
          {s.label}
        </button>
      ))}
    </div>
  </div>
)

/** Message input area with send button, cooldown timer, and augmentation status. */
const ChatComposer = ({
  input,
  setInput,
  handleSend,
  onStop,
  isLoading,
  cooldownMs,
  augment,
  effectiveModel,
}: {
  input: string
  setInput: (v: string) => void
  handleSend: (overrideInput?: string) => void | Promise<void>
  onStop?: () => void
  isLoading: boolean
  cooldownMs: number
  augment: boolean
  effectiveModel: string
}) => (
  <div className="border-t border-border p-3">
    <div className="flex items-end gap-2 rounded-lg border border-border bg-background p-1.5 focus-within:border-saffron/40">
      <textarea
        value={input}
        onChange={(e) => { setInput(e.target.value) }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !isLoading) {
            e.preventDefault()
            void handleSend()
          }
        }}
        placeholder={aiT('ai.harness.input.placeholder')}
        rows={1}
        disabled={isLoading || cooldownMs > 0}
        aria-label={aiT('ai.harness.input.ariaLabel')}
        className="max-h-24 flex-1 resize-none bg-transparent px-2 py-1 text-body-sm text-ink placeholder:text-ink-faint focus:outline-none disabled:opacity-50"
      />
      {isLoading ? (
        <button
          type="button"
          onClick={onStop}
          className="flex min-h-touch min-w-touch items-center justify-center rounded-md bg-destructive text-destructive-foreground shadow-sm transition-all hover:opacity-90 press-scale focus-ring"
          aria-label={aiT('ai.harness.stop')}
          title={aiT('ai.harness.stop')}
        >
          <Square className="h-3.5 w-3.5 fill-current" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => { void handleSend() }}
          disabled={!input.trim() || cooldownMs > 0}
          className="flex min-h-touch min-w-touch items-center justify-center rounded-md bg-primary text-primary-foreground shadow-sm transition-all hover:opacity-90 disabled:opacity-40 press-scale focus-ring"
          aria-label={aiT('ai.harness.send')}
          title={aiT('ai.harness.send')}
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
    {cooldownMs > 0 && (
      <p className="mt-1 text-center text-label text-amber-700">
        {aiT('ai.harness.cooldown', String(Math.ceil(cooldownMs / 1000)))}
      </p>
    )}
    <div className="mt-1.5 flex items-center justify-between px-1 text-caption text-ink-faint">
      <span className="flex items-center gap-1">
        <Sparkles className="h-2.5 w-2.5" />
        {augment ? 'Augmented with local knowledge' : 'No augmentation'}
      </span>
      <span className="font-mono">{effectiveModel}</span>
    </div>
  </div>
)

/** Full AI harness chat panel with messages, suggestions, and composer. */
export const AiHarnessChatPanel = ({
  messages,
  isLoading,
  completedTurns = 0,
  failedTurns = 0,
  input,
  setInput,
  handleSend,
  onStop,
  reducedMotion,
  augment,
  effectiveModel,
  cooldownMs = 0,
  suggestions = [],
  availableEntityIds,
  onNavigateSource,
}: ChatPanelProps) => {
  const showSuggestions = suggestions.length > 0 && messages.length <= 1 && !isLoading && input.trim() === ''
  const [announceCompletion, setAnnounceCompletion] = useState(false)
  const [announceFailure, setAnnounceFailure] = useState(false)
  // Last counter value already spoken; initialised from the incoming value so
  // a panel that mounts mid-conversation does not re-announce an old turn.
  const announcedTurnsRef = useRef(completedTurns)
  const announcedFailuresRef = useRef(failedTurns)

  // A live region only re-speaks when its text changes, so each turn starts by
  // clearing the previous completion message.
  useEffect(() => {
    if (!isLoading) return
    setAnnounceCompletion(false)
    setAnnounceFailure(false)
  }, [isLoading])

  // Guarding on the last spoken value keeps this idempotent: StrictMode
  // double-invokes effects, and re-running with an unchanged counter must not
  // announce the same turn twice.
  useEffect(() => {
    if (completedTurns === announcedTurnsRef.current) return
    announcedTurnsRef.current = completedTurns
    setAnnounceCompletion(true)
  }, [completedTurns])

  // Failures need their own announcement: the transcript is `aria-live="off"`,
  // so the `[Error] …` bubble it appends is silent, and a screen-reader user
  // would hear nothing at all about a failed turn (review on #926). `role`
  // "alert" rather than a second polite region because a provider failure is
  // the one outcome worth interrupting for.
  useEffect(() => {
    if (failedTurns === announcedFailuresRef.current) return
    announcedFailuresRef.current = failedTurns
    setAnnounceFailure(true)
  }, [failedTurns])

  return (
    <div className="flex h-[520px] flex-col rounded-lg border border-border bg-card">
      <div
        className="flex-1 space-y-4 overflow-y-auto p-4"
        role="log"
        aria-live="off"
        aria-label={announceT('announce.chatTranscript')}
      >
        {messages.map((m, index) => (
          <ChatMessageRow
            key={m.id ?? `${index}-${m.role}`}
            message={m}
            reducedMotion={reducedMotion}
            {...(availableEntityIds !== undefined ? { availableEntityIds } : {})}
            {...(onNavigateSource !== undefined ? { onNavigateSource } : {})}
          />
        ))}
        {isLoading && <ChatTypingIndicator />}
      </div>

      <span role="status" aria-live="polite" className="sr-only">
        {announceCompletion ? announceT('announce.aiResponseComplete') : ''}
      </span>

      <span role="alert" className="sr-only">
        {announceFailure ? announceT('announce.aiResponseFailed') : ''}
      </span>

      {showSuggestions && (
        <ChatSuggestionChips
          suggestions={suggestions}
          onSend={async (prompt) => { await handleSend(prompt) }}
        />
      )}

      <ChatComposer
        input={input}
        setInput={setInput}
        handleSend={handleSend}
        onStop={onStop}
        isLoading={isLoading}
        cooldownMs={cooldownMs}
        augment={augment}
        effectiveModel={effectiveModel}
      />
    </div>
  )
}
