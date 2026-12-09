/**
 * Draft-field helpers for the editor (Plan 242 Wave 2).
 *
 * Extracted from `editor-view.tsx`, which sits at the repository's 500-line
 * ceiling, so alias state and template application do not push it over.
 */
import { useCallback, useEffect, useState } from 'react'
import type { AnyEntityType, Entity } from '@/lib/studio/types'
import { applyTemplateToDraft, type EntityTemplatePreset } from '@/lib/studio/entity-templates'

/**
 * Alias draft state. Aliases are alternate names used by search and mention
 * resolution, so they are edited alongside the entity rather than committed
 * immediately; a save writes them with the rest of the form.
 */
export const useEditorAliases = (editing: Entity | null) => {
  const [aliases, setAliases] = useState<string[]>(editing?.aliases ?? [])
  const editingId = editing?.id ?? null
  const editingAliases = editing?.aliases

  // Switching entities (or reopening a draft) must not carry the previous
  // entity's aliases into the new form.
  useEffect(() => {
    setAliases(editingAliases ?? [])
  }, [editingId, editingAliases])

  return [aliases, setAliases] as const
}

/** Structured property values keyed by custom-type field id. */
export const useEditorProperties = (editing: Entity | null) => {
  const [properties, setProperties] = useState<Record<string, string>>(
    editing?.properties ?? {},
  )
  const editingId = editing?.id ?? null
  const editingProperties = editing?.properties

  useEffect(() => {
    setProperties(editingProperties ?? {})
  }, [editingId, editingProperties])

  return [properties, setProperties] as const
}

interface TemplateApplierParams {
  description: string
  content: string
  tags: string[]
  type: AnyEntityType
  isNewEntity: boolean
  setDescription: (value: string) => void
  setContent: (value: string) => void
  setTags: (value: string[]) => void
  setType: (value: AnyEntityType) => void
}

/** Builds the handler that fills a draft from a template preset. */
export const useTemplateApplier = ({
  description,
  content,
  tags,
  type,
  isNewEntity,
  setDescription,
  setContent,
  setTags,
  setType,
}: TemplateApplierParams) =>
  useCallback(
    (preset: EntityTemplatePreset) => {
      const next = applyTemplateToDraft(
        { description, content, tags, type },
        preset,
        { applyType: isNewEntity },
      )
      setDescription(next.description)
      setContent(next.content)
      setTags(next.tags)
      setType(next.type)
    },
    [description, content, tags, type, isNewEntity, setDescription, setContent, setTags, setType],
  )
