'use client'

import { useState } from 'react'
import { ExternalLink, Plus, X } from 'lucide-react'
import { translate as editorT } from '@/lib/i18n/messages/editor'
import { EntityPropertiesFields } from './entity-properties-fields'

/**
 * Collapsible "Metadata & source" group of the editor form.
 *
 * Extracted from `editor-view.tsx` to keep that module under the repository's
 * 500-LOC limit (Plan 159 follow-on F6). The group heading is referenced by
 * `aria-labelledby`, so it must stay inside its own `role="group"` container.
 */
export const EditorAdvancedFields = ({
  sourceUrl,
  onSourceUrlChange,
  aliases,
  onAliasesChange,
  entityType,
  properties,
  onPropertiesChange,
}: {
  sourceUrl: string
  onSourceUrlChange: (value: string) => void
  aliases: string[]
  onAliasesChange: (value: string[]) => void
  entityType: string
  properties: Record<string, string>
  onPropertiesChange: (next: Record<string, string>) => void
}) => {
  const [aliasDraft, setAliasDraft] = useState('')

  const addAlias = () => {
    const next = aliasDraft.trim()
    if (next === '') return
    if (!aliases.some((alias) => alias.toLowerCase() === next.toLowerCase())) {
      onAliasesChange([...aliases, next])
    }
    setAliasDraft('')
  }

  return (
  <div
    id="editor-advanced-fields"
    className="mb-4 space-y-3 rounded-lg border border-dashed border-border bg-muted/30 p-4"
    role="group"
    aria-labelledby="advanced-fields-heading"
  >
    <div>
      <h3 id="advanced-fields-heading" className="font-serif text-body-lg font-semibold text-ink">
        {editorT('editor.advanced.title')}
      </h3>
      <p className="mt-1 text-label leading-relaxed text-ink-mute">
        {editorT('editor.advanced.description')}
      </p>
    </div>
    <div>
      <label
        htmlFor="source-url"
        className="mb-1 flex items-center gap-1.5 text-label font-semibold uppercase tracking-wide text-ink-faint"
      >
        <ExternalLink className="h-3 w-3" />
        {editorT('editor.advanced.sourceUrl')}
      </label>
      <input
        id="source-url"
        value={sourceUrl}
        onChange={(e) => {
          onSourceUrlChange(e.target.value)
        }}
        placeholder={editorT('editor.advanced.sourceUrlPlaceholder')}
        className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-body-sm text-ink placeholder:text-ink-faint focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
      />
    </div>
    <div>
      <label
        htmlFor="entity-aliases"
        className="mb-1 flex items-center gap-1.5 text-label font-semibold uppercase tracking-wide text-ink-faint"
      >
        {editorT('editor.advanced.aliases')}
      </label>
      <p className="mb-1.5 text-caption text-ink-mute">
        {editorT('editor.advanced.aliasesHint')}
      </p>
      {aliases.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1.5">
          {aliases.map((alias) => (
            <li key={alias}>
              <button
                onClick={() => { onAliasesChange(aliases.filter((value) => value !== alias)) }}
                aria-label={editorT('editor.advanced.removeAlias', alias)}
                className="flex min-h-touch items-center gap-1 rounded-full bg-muted px-2.5 text-caption font-medium text-ink-mute transition-colors hover:text-ink focus-ring"
              >
                {alias}
                <X className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <EntityPropertiesFields
        entityType={entityType}
        properties={properties}
        onPropertiesChange={onPropertiesChange}
      />
      <div className="flex gap-2">
        <input
          id="entity-aliases"
          value={aliasDraft}
          onChange={(e) => { setAliasDraft(e.target.value) }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            // The editor treats Enter as "add tag" elsewhere; keep this input
            // from submitting the form with a half-typed alias.
            e.preventDefault()
            addAlias()
          }}
          placeholder={editorT('editor.advanced.aliasesPlaceholder')}
          className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-1.5 text-body-sm text-ink placeholder:text-ink-faint focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron/30"
        />
        <button
          onClick={addAlias}
          disabled={aliasDraft.trim() === ''}
          className="flex min-h-touch items-center gap-1 rounded-md border border-border px-3 text-label-lg font-medium text-ink-soft transition-colors hover:border-saffron/40 hover:text-ink focus-ring disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" />
          {editorT('editor.advanced.addAlias')}
        </button>
      </div>
    </div>
  </div>
  )
}
