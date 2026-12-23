'use client'

import { readBreakpointPx } from '@/lib/studio/breakpoints'
import { applyEditorFormat, restoreEditorSelection } from './editor-formatting'
import { useStudioStore } from '@/lib/studio/store'
import { type AnyEntityType } from '@/lib/studio/types'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAnnouncer } from '@/lib/a11y/announcer'
import { translate as confirmT } from '@/lib/i18n/messages/confirm'
import { translate as mentionsT } from '@/lib/i18n/messages/mentions'
import { translate as editorT } from '@/lib/i18n/messages/editor'
import { ConfirmDialog } from '@/components/studio/ui/shared-primitives'
import { EditorToolbar } from './editor-toolbar'
const CursorTracker = lazy(() => import('../remote-cursors').then((module) => ({ default: module.CursorTracker })))
import { ClaimsPanel } from './editor-claims-panel'
import { SynthesisInboxPanel } from './synthesis-inbox-panel'
import { EntityRevisionsPanel } from './editor-revisions-panel'
import { useRestoreEntityRevision } from './use-restore-entity-revision'
import { EditorHeader, EditorTags, SERIF_FONT_STYLE } from './editor-helpers'
import { EditorTemplatePicker } from './editor-template-picker'
import { useEditorAliases, useEditorProperties, useTemplateApplier } from './use-editor-draft-fields'
import { useEditorCommit } from './use-editor-commit'
import { removeDraft } from '@/lib/editor'
import { useEditorDraft, valuesEqual, baselineFromEntity } from '../use-editor-draft'

import {
  EditorMentionPicker,
  MENTION_LISTBOX_ID,
} from './editor-mention-picker'
import { useMentionAutocomplete } from './use-mention-autocomplete'
import {
  useEditorKeyboardShortcuts,
  EditorModeSelector,
  EditorStatusBar,
} from '../editor-hooks'
import { EditorAdvancedFields } from './editor-advanced-fields'
import { cn } from '@/lib/utils'
import { VIEW_CONTAINER_CLASS } from '../ui/shared-primitives'
const EditorPreview = lazy(() => import('./editor-preview').then((module) => ({ default: module.EditorPreview })))


/** Rich-text entity editor with markdown preview, claims panel, and draft persistence. */
export const EditorView = () => {
  const entities = useStudioStore((s) => s.entities)
  const editingEntityId = useStudioStore((s) => s.editingEntityId)
  const pendingEntityName = useStudioStore((s) => s.pendingEntityName)
  const clearPendingEntityName = useStudioStore((s) => s.clearPendingEntityName)
  const pendingResumeDraft = useStudioStore((s) => s.pendingResumeDraft)
  const clearPendingResumeDraft = useStudioStore((s) => s.clearPendingResumeDraft)
  const commitEntities = useStudioStore((s) => s.commitEntities)
  const startEdit = useStudioStore((s) => s.startEdit)
  const announce = useAnnouncer()
  const finishEditing = useStudioStore((s) => s.finishEditing)
  const claims = useStudioStore((s) => s.claims)
  const addClaim = useStudioStore((s) => s.addClaim)
  const addClaims = useStudioStore((s) => s.addClaims)
  const updateClaim = useStudioStore((s) => s.updateClaim)
  const deleteClaim = useStudioStore((s) => s.deleteClaim)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const editing = useMemo(
    () => entities.find((e) => e.id === editingEntityId) || null,
    [entities, editingEntityId],
  )

  const entityClaims = useMemo(
    () => (editingEntityId ? claims.filter((c) => c.entityId === editingEntityId) : []),
    [claims, editingEntityId],
  )

  const [name, setName] = useState(editing?.name || pendingEntityName || '')
  const [type, setType] = useState<AnyEntityType>(editing?.type ?? 'note')
  const [content, setContent] = useState(editing?.content || '')
  const [description, setDescription] = useState(editing?.description || '')
  const [sourceUrl, setSourceUrl] = useState(editing?.sourceUrl || '')
  const [tags, setTags] = useState<string[]>(editing?.tags || [])
  const [aliases, setAliases] = useEditorAliases(editing)
  const [properties, setProperties] = useEditorProperties(editing)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [showTypeMenu, setShowTypeMenu] = useState(false)

  const handleRestoreRevision = useRestoreEntityRevision({
    editing,
    setName,
    setType,
    setContent,
    setDescription,
    setSourceUrl,
    setTags,
    setAliases,
    setProperties,
  })
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false)
  const [editMode, setEditMode] = useState<'edit' | 'preview' | 'split'>('edit')
  // Caret position driving the mention trigger (updated on change/click/keys).
  const [caret, setCaret] = useState(0)

  const { draftStatus, forgetDraft, retryDraftFlush } = useEditorDraft({
    editing,
    name,
    content,
    description,
    type,
    sourceUrl,
    tags,
    aliases,
    properties,
    setName,
    setContent,
    setDescription,
    setType,
    setSourceUrl,
    setTags,
    setAliases,
    setProperties,
    resumeDraft: pendingResumeDraft,
    onResumeConsumed: clearPendingResumeDraft,
  })
  // A create adopts its committed id: the editor binds to the new entity
  // instead of navigating away, so a second save updates rather than
  // duplicates (#1335).
  const { handleSave, commitCount, renameOffer, confirmRenameOffer, declineRenameOffer } = useEditorCommit({
    editing,
    entities,
    name,
    type,
    description,
    content,
    sourceUrl,
    tags,
    aliases,
    properties,
    setContent,
    commitEntities,
    adoptCommittedEntity: startEdit,
    forgetDraft,
    announce,
  })

  // A create command (command palette) hands its typed query over as
  // `pendingEntityName`. Applied in an effect rather than only as the `name`
  // state's initial value because the editor is often *already* mounted when
  // the palette creates an entity (palette create while in the editor view) —
  // the state initializer alone would drop the query there. Clearing it keeps
  // the handoff one-shot: a later plain `startNew()` starts blank.
  useEffect(() => {
    if (!pendingEntityName) return
    setName(pendingEntityName)
    clearPendingEntityName()
  }, [pendingEntityName, clearPendingEntityName])

  useEffect(() => {
    const mdPx = readBreakpointPx('--breakpoint-md')
    if (mdPx === null || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(`(max-width: ${mdPx - 0.02}px)`)
    const handleChange = (e: MediaQueryListEvent | MediaQueryList) => {
      if (e.matches) {
        setEditMode((prev) => prev === 'split' ? 'edit' : prev)
      }
    }
    handleChange(mq)
    mq.addEventListener('change', handleChange)
    return () => { mq.removeEventListener('change', handleChange) }
  }, [])

  const wordCount = useMemo(
    () => content.trim().split(/\s+/).filter(Boolean).length,
    [content],
  )
  const charCount = content.length
  // Field snapshot reuses the draft module's comparison (plan 264, finding 15)
  // instead of a hand-rolled per-keystroke duplicate; memoized so each
  // keystroke does one structural compare.
  const isDirty = useMemo(() => {
    if (!editing) return name.trim() !== '' || content.trim() !== ''
    const current = { name, content, description, type, sourceUrl, tags, aliases, properties }
    return !valuesEqual(current, baselineFromEntity(editing))
  }, [editing, name, content, description, type, sourceUrl, tags, aliases, properties])

  /**
   * Mention autocomplete (`@` and `[[` openers, N3 + #1055): the trigger
   * derives from the live content and caret, and the inserted token is a
   * plain markdown link `[@Name](dks://entity/<id>)` (see
   * src/lib/editor/mention.ts for the token convention and save-time link
   * derivation). The picker can also mint a stub entity for the query.
   */
  const {
    mentionTrigger,
    mentionOpen,
    candidates: mentionCandidates,
    highlight: mentionHighlight,
    createHighlighted,
    showCreate: mentionShowCreate,
    createLabel: mentionCreateLabel,
    createAriaLabel: mentionCreateAriaLabel,
    activeDescendantId: mentionActiveDescendantId,
    onHighlight: handleMentionHighlight,
    onHighlightCreate: handleMentionHighlightCreate,
    onSelect: selectMention,
    onCreate: createMentionEntity,
    onBlur: blurMention,
    handleKeyDown: handleMentionKeyDown,
  } = useMentionAutocomplete({
    content,
    caret,
    setContent,
    setCaret,
    textareaRef,
    entities,
    editingEntityId,
    entityType: type,
    commitEntities,
    announce,
  })

  const handleFormat = useCallback((command: string) => {
    const textarea = textareaRef.current
    if (!textarea) return
    const result = applyEditorFormat(content, command, textarea)
    if (!result) return
    setContent(result.text)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (el) restoreEditorSelection(el, result.selection.start, result.selection.end)
    })
  }, [content])

  const discardDraft = () => {
    // Invalidate the draft id first: the outgoing editor instance's flush
    // must not resurrect the discarded draft (#1336).
    const forgottenId = forgetDraft()
    if (forgottenId) removeDraft(forgottenId)
    finishEditing()
    setShowDiscardConfirm(false)
  }

  // Templates fill only blank fields, so applying one after typing never
  // replaces the user's text.
  const applyTemplate = useTemplateApplier({
    description,
    content,
    tags,
    type,
    isNewEntity: editing === null,
    setDescription,
    setContent,
    setTags,
    setType,
  })

  useEditorKeyboardShortcuts({ handleFormat, handleSave })

  return (
    // pb reserves the height of the sticky status bar (69px measured) so the
    // last row can always be scrolled clear of it. scroll-padding alone does
    // NOT fix WCAG 2.2 SC 2.4.11 here: the status bar is a sibling inside the
    // scrolled content, so at maximum scroll it permanently overlays the last
    // 69px no matter how the browser positions a focused element (verified in
    // Chromium — the element was still 100% covered at scrollTop max).
    <div className={cn(VIEW_CONTAINER_CLASS, 'max-w-3xl pb-24 lg:pb-28')}>
      <EditorHeader
        editing={editing}
        name={name}
        onNameChange={setName}
        type={type}
        description={description}
        onDescriptionChange={setDescription}
      />

      <EditorTags
        tags={tags}
        onTagsChange={setTags}
        type={type}
        showTypeMenu={showTypeMenu}
        onToggleTypeMenu={() => { setShowTypeMenu(!showTypeMenu) }}
        onSelectType={(t) => { setType(t); setShowTypeMenu(false) }}
      />

      {!editing && <EditorTemplatePicker draftType={type} onApply={applyTemplate} />}

      <EditorToolbar
        showAdvanced={showAdvanced}
        onToggleAdvanced={() => { setShowAdvanced(!showAdvanced) }}
        onFormat={handleFormat}
        onVoiceTranscript={(text) => { setContent((prev) => `${prev} ${text}`) }}
      />

      {showAdvanced && (
        <EditorAdvancedFields
          sourceUrl={sourceUrl}
          onSourceUrlChange={setSourceUrl}
          aliases={aliases}
          onAliasesChange={setAliases}
          entityType={type}
          properties={properties}
          onPropertiesChange={setProperties}
        />
      )}

      <EditorModeSelector editMode={editMode} onEditModeChange={setEditMode} />

      <Suspense fallback={
        <div
          className="min-h-[420px] whitespace-pre-wrap rounded-lg border border-border bg-background p-4 font-serif text-base leading-[1.75] text-ink"
          role="status"
          aria-label={editorT('editor.content.loading')}
        >
          {content || editorT('editor.content.placeholder')}
        </div>
      }>
      <CursorTracker view="editor">
        <div className={editMode === 'split' ? 'grid grid-cols-2 gap-4' : ''}>
        {(editMode === 'edit' || editMode === 'split') && (
          <div className="relative">
            <textarea
              ref={textareaRef}
              value={content}
              onChange={(e) => {
                setContent(e.target.value)
                setCaret(e.target.selectionStart)
              }}
              onClick={(e) => { setCaret(e.currentTarget.selectionStart) }}
              onKeyUp={(e) => { setCaret(e.currentTarget.selectionStart) }}
              onKeyDown={handleMentionKeyDown}
              onBlur={blurMention}
              placeholder={editorT('editor.content.placeholder')}
              className={`min-h-[420px] w-full resize-none bg-transparent font-serif text-base leading-[1.75] text-ink placeholder:text-ink-faint focus:outline-none focus-visible:ring-2 focus-visible:ring-saffron/40 focus-visible:ring-inset ${editMode === 'split' ? 'rounded-lg border border-border p-4' : ''}`}
              style={SERIF_FONT_STYLE}
              aria-label={editorT('editor.content.ariaLabel')}
              role="combobox"
              aria-expanded={mentionOpen}
              aria-controls={mentionOpen ? MENTION_LISTBOX_ID : undefined}
              aria-activedescendant={mentionOpen ? mentionActiveDescendantId : undefined}
              aria-autocomplete="list"
            />
            <EditorMentionPicker
              open={mentionOpen}
              query={mentionTrigger.query}
              candidates={mentionCandidates}
              highlightedIndex={mentionHighlight}
              triggerStart={mentionTrigger.start}
              content={content}
              textarea={textareaRef}
              onHighlight={handleMentionHighlight}
              onSelect={selectMention}
              showCreate={mentionShowCreate}
              createLabel={mentionCreateLabel}
              createAriaLabel={mentionCreateAriaLabel}
              createHighlighted={createHighlighted}
              onCreate={createMentionEntity}
              onHighlightCreate={handleMentionHighlightCreate}
            />
          </div>
        )}
        {(editMode === 'preview' || editMode === 'split') && <EditorPreview content={content} />}
        </div>
      </CursorTracker>
      </Suspense>

      {editing && (
        <ClaimsPanel
          claims={entityClaims}
          editingEntityId={editing.id}
          entityContent={content}
          addClaim={addClaim}
          addClaims={addClaims}
          updateClaim={updateClaim}
          deleteClaim={deleteClaim}
        />
      )}

      {editing && (
        <SynthesisInboxPanel note={{ ...editing, content }} />
      )}

      {editing && (
        <EntityRevisionsPanel entity={editing} onRestore={handleRestoreRevision} />
      )}

      <EditorStatusBar
        wordCount={wordCount}
        charCount={charCount}
        isDirty={isDirty}
        draftStatus={draftStatus}
        editing={editing}
        onDiscard={() => { setShowDiscardConfirm(true) }}
        onSave={handleSave}
        onRetry={retryDraftFlush}
        nameValid={name.trim().length > 0}
        saveSignal={commitCount}
      />

      <ConfirmDialog
        open={showDiscardConfirm}
        onConfirm={discardDraft}
        onCancel={() => { setShowDiscardConfirm(false) }}
        title={confirmT('confirm.discardDraft.title')}
        body={confirmT('confirm.discardDraft.body')}
        confirmLabel={confirmT('confirm.discardDraft.confirm')}
        destructive
      />

      <ConfirmDialog
        open={renameOffer !== null}
        onConfirm={confirmRenameOffer}
        onCancel={declineRenameOffer}
        title={mentionsT('mentions.rename.title')}
        body={renameOffer ? mentionsT('mentions.rename.body', renameOffer.affectedCount, renameOffer.oldName, renameOffer.newName) : ''}
        confirmLabel={mentionsT('mentions.rename.confirm')}
      />
    </div>
  )
}