'use client'

import { useMemo, useState } from 'react'
import { ChevronDown, LayoutTemplate } from 'lucide-react'
import {
  buildCustomTypeTemplate,
  ENTITY_TEMPLATE_PRESETS,
  type EntityTemplatePreset,
} from '@/lib/studio/entity-templates'
import { useStudioStore } from '@/lib/studio/store'
import { translate as editorT } from '@/lib/i18n/messages/editor'
import type { AnyEntityType } from '@/lib/studio/types'

/** Id of the template list, referenced by the trigger's aria-controls. */
const TEMPLATE_MENU_ID = 'editor-template-menu'

/**
 * Starting-point picker for a new entity. A template only fills fields the
 * draft has left empty, so it can be applied at any point without losing work.
 * When the draft's type is a custom type with fields, a scaffold built from
 * those fields leads the list; otherwise the built-in presets stand alone.
 */
export const EditorTemplatePicker = ({
  draftType,
  onApply,
}: {
  draftType: AnyEntityType
  onApply: (preset: EntityTemplatePreset) => void
}) => {
  const [open, setOpen] = useState(false)
  const customTypesRaw = useStudioStore((s) => s.customEntityTypes)
  const customTypes = useMemo(() => customTypesRaw ?? [], [customTypesRaw])

  const presets = useMemo(() => {
    const def = customTypes.find((candidate) => candidate.id === draftType)
    const scaffold = def === undefined ? null : buildCustomTypeTemplate(def)
    return scaffold === null ? [...ENTITY_TEMPLATE_PRESETS] : [scaffold, ...ENTITY_TEMPLATE_PRESETS]
  }, [customTypes, draftType])

  return (
    <div
      className="mb-4"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation()
          setOpen(false)
        }
      }}
    >
      <button
        onClick={() => { setOpen(!open) }}
        aria-expanded={open}
        aria-controls={open ? TEMPLATE_MENU_ID : undefined}
        className="flex min-h-touch items-center gap-1.5 rounded-md border border-dashed border-border px-3 text-label-lg font-medium text-ink-mute transition-colors hover:border-saffron/50 hover:text-ink focus-ring"
      >
        <LayoutTemplate className="h-3.5 w-3.5" />
        {editorT('editor.template.toggle')}
        <ChevronDown className={`h-3 w-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <ul id={TEMPLATE_MENU_ID} className="mt-2 grid gap-2 sm:grid-cols-2">
          {presets.map((preset) => (
            <li key={preset.id}>
              <button
                onClick={() => {
                  onApply(preset)
                  setOpen(false)
                }}
                className="flex min-h-touch w-full flex-col items-start rounded-md border border-border bg-card px-3 py-2 text-left transition-colors hover:border-saffron/50 hover:bg-saffron-soft/20 focus-ring"
              >
                <span className="text-body-sm font-semibold text-ink">{preset.label}</span>
                <span className="text-caption text-ink-mute">{preset.hint}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
