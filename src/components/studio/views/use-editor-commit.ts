'use client'

import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { removeDraft } from '@/lib/editor'
import { applyMentionBacklinks, extractMentionLinks, findMentionTokens } from '@/lib/editor/mention'
import { convertWikilinksToTokens, updateMentionDisplayNames } from '@/lib/editor/wikilinks'
import type { AnyEntityType, Entity } from '@/lib/studio/types'
import { translate as announceT } from '@/lib/i18n/messages/announce'
import { translate as libraryT } from '@/lib/i18n/messages/library'
import { buildEditorEntity } from './editor-entity-builder'

/** Rename offer shown when saving a renamed entity referenced elsewhere. */
export interface RenameOffer {
  oldName: string
  newName: string
  affectedCount: string
}

/** Inputs the commit hook needs from the editor form state. */
export interface EditorCommitParams {
  editing: Entity | null
  entities: Entity[]
  name: string
  type: AnyEntityType
  description: string
  content: string
  sourceUrl: string
  tags: string[]
  aliases: string[]
  properties: Record<string, string>
  setContent: (value: string) => void
  commitEntities: (entities: Entity[]) => void
  finishEditing: () => void
  navigateToView: (view: 'library') => void
  draftIdRef: React.MutableRefObject<string>
  announce: (message: string) => void
}

/**
 * Editor save orchestration (Plan 244 extraction).
 *
 * Moved out of `editor-view.tsx` to keep that module under the repository's
 * 500-line ceiling. Save writes mention links DERIVED from the final content
 * (never accumulated), commits reciprocal backlinks under one history entry,
 * and offers to refresh visible link text on rename.
 */
export const useEditorCommit = ({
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
  finishEditing,
  navigateToView,
  draftIdRef,
  announce,
}: EditorCommitParams) => {
  const [renameOffer, setRenameOffer] = useState<RenameOffer | null>(null)

  const commitSave = useCallback((refreshLinkText: boolean, rename?: { oldName: string }) => {
    const entityId = editing?.id ?? crypto.randomUUID()
    const converted = convertWikilinksToTokens(content, entities, entityId).text
    const finalContent =
      refreshLinkText && rename && editing
        ? updateMentionDisplayNames(converted, editing.id, rename.oldName, name.trim())
        : converted
    const { mentionLinks, mentions } = extractMentionLinks(finalContent, entities, entityId)
    const entity = buildEditorEntity(
      entityId,
      editing,
      { name, type, description, content: finalContent, sourceUrl, tags, aliases, properties },
      mentionLinks,
    )
    const mentionedIds = new Set(mentions.map((m) => m.entityId))
    const backlinkUpdates = applyMentionBacklinks(entities, entityId, mentionedIds)
    const displayUpdates =
      refreshLinkText && rename && editing
        ? entities
            .filter(
              (e) =>
                e.id !== entityId &&
                findMentionTokens(e.content).some(
                  (t) => t.entityId === editing.id && t.name === rename.oldName,
                ),
            )
            .map((e) => ({
              ...e,
              content: updateMentionDisplayNames(e.content, editing.id, rename.oldName, name.trim()),
              updatedAt: new Date().toISOString(),
            }))
        : []
    if (finalContent !== content) setContent(finalContent)
    commitEntities([entity, ...backlinkUpdates, ...displayUpdates])
    announce(announceT(editing ? 'announce.entitySaved' : 'announce.entityCreated', entity.name))
    if (draftIdRef.current) removeDraft(draftIdRef.current)
    if (mentions.length > 0) {
      finishEditing()
      navigateToView('library')
    }
  }, [name, type, description, content, sourceUrl, tags, aliases, properties, editing, entities, setContent, commitEntities, finishEditing, navigateToView, draftIdRef, announce])

  const handleSave = useCallback(() => {
    if (!name.trim()) {
      toast.error(libraryT('library.entity.emptyName'))
      return
    }
    if (editing && name.trim() !== editing.name) {
      const affected = entities.filter(
        (e) =>
          findMentionTokens(e.content).some(
            (t) => t.entityId === editing.id && t.name === editing.name,
          ),
      )
      if (affected.length > 0) {
        setRenameOffer({
          oldName: editing.name,
          newName: name.trim(),
          affectedCount: String(affected.length),
        })
        return
      }
    }
    commitSave(false)
  }, [name, editing, entities, commitSave])

  const confirmRenameOffer = useCallback(() => {
    const offer = renameOffer
    setRenameOffer(null)
    if (offer) commitSave(true, { oldName: offer.oldName })
  }, [renameOffer, commitSave])

  const declineRenameOffer = useCallback(() => {
    setRenameOffer(null)
    commitSave(false)
  }, [commitSave])

  return { commitSave, handleSave, renameOffer, setRenameOffer, confirmRenameOffer, declineRenameOffer }
}
