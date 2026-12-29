'use client'

/**
 * Sync scope selection panel (#1448, Plan 290 PR 3).
 *
 * Lets users choose what subset of their library enters a sync room:
 * - `local-only`: nothing is shared (sync disabled for this workspace)
 * - `selected`: only explicitly chosen entities (+ link closure) are shared
 * - `all`: legacy whole-corpus mode (default, backward compatible)
 *
 * The scope is enforced at the Y.Doc write boundary (bridge.ts), not just
 * here — this panel is the user-facing control, not the security boundary.
 *
 * Sub-components are extracted to keep cyclomatic complexity under the
 * Codacy ErrorProne threshold.
 */

import { useCallback, useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, Shield, Users, Lock } from 'lucide-react'
import { useStudioStore } from '@/lib/studio/store'
import { getScopeCounts } from '@/lib/sync/scope'
import { DEFAULT_SYNC_SCOPE, type SyncScope, type SyncScopeMode } from 'dks-core'
import type { Entity } from '@/lib/studio/types'
import { translate as t } from '@/lib/i18n/messages/sync'
import { cn } from '@/lib/utils'

/** A message key accepted by the sync translate helper. */
type SyncMessageKey = Parameters<typeof t>[0]

/** Presentation for one scope mode: icon, label key, description key. */
interface ModePresentation {
  icon: typeof Shield
  labelKey: SyncMessageKey
  descKey: SyncMessageKey
}

/**
 * Mode metadata kept in a `Map` rather than a record on purpose: a dynamic
 * record lookup is what Codacy's "Generic Object Injection Sink" rule reports,
 * even for a closed union (same pattern as sync-connection-panel.tsx).
 */
const MODE_META = new Map<SyncScopeMode, ModePresentation>([
  ['local-only', { icon: Lock, labelKey: 'sync.scope.mode.localOnly', descKey: 'sync.scope.mode.localOnlyDesc' }],
  ['selected', { icon: Users, labelKey: 'sync.scope.mode.selected', descKey: 'sync.scope.mode.selectedDesc' }],
  ['all', { icon: Shield, labelKey: 'sync.scope.mode.all', descKey: 'sync.scope.mode.allDesc' }],
])

/** Badge tone classes per mode — Map avoids Codacy object-injection flag. */
const BADGE_TONE = new Map<SyncScopeMode, string>([
  ['all', 'bg-muted text-ink-mute'],
  ['selected', 'bg-saffron-soft text-saffron-deep'],
  ['local-only', 'bg-emerald-100 text-emerald-800'],
])

/** Ordered modes for display. */
const MODE_ORDER: SyncScopeMode[] = ['local-only', 'selected', 'all']

/** Returns the badge className for the active mode. */
const badgeClassName = (mode: SyncScopeMode): string =>
  cn('rounded-full px-2 py-0.5 text-label', BADGE_TONE.get(mode))

/** Returns the mode card className for active/inactive/disabled states. */
const modeCardClassName = (isActive: boolean, roomActive: boolean): string =>
  cn(
    'flex min-h-touch flex-col items-start gap-1 rounded-md border p-3 text-left transition-colors focus-ring',
    isActive ? 'border-primary bg-primary/5' : 'border-border bg-background hover:bg-muted',
    roomActive && 'cursor-not-allowed opacity-60',
  )

interface ModeCardProps {
  mode: SyncScopeMode
  isActive: boolean
  roomActive: boolean
  onSelect: (mode: SyncScopeMode) => void
}

/** One mode selector card. Extracted to keep panel complexity low. */
const ModeCard = ({ mode, isActive, roomActive, onSelect }: ModeCardProps) => {
  const meta = MODE_META.get(mode)
  if (!meta) return null
  const Icon = meta.icon
  return (
    <button
      type="button"
      role="radio"
      aria-checked={isActive}
      disabled={roomActive}
      onClick={() => { onSelect(mode) }}
      className={modeCardClassName(isActive, roomActive)}
    >
      <span className="flex items-center gap-1.5">
        <Icon className="h-4 w-4 shrink-0 text-ink-soft" aria-hidden="true" />
        <span className="text-label font-medium text-ink">{t(meta.labelKey)}</span>
      </span>
      <span className="text-label text-ink-mute">{t(meta.descKey)}</span>
    </button>
  )
}

interface EntityPickerProps {
  entities: Entity[]
  selectedIds: string[]
  roomActive: boolean
  onToggle: (entityId: string) => void
}

/** Entity checkbox list for `selected` mode. Extracted for complexity. */
const EntityPicker = ({ entities, selectedIds, roomActive, onToggle }: EntityPickerProps) => {
  if (entities.length === 0) {
    return <p className="p-3 text-body-sm text-ink-mute">{t('sync.scope.noEntities')}</p>
  }
  return (
    <ul role="listbox" aria-label={t('sync.scope.pickerToggle')} aria-multiselectable="true">
      {entities.map((entity) => {
        const selected = selectedIds.includes(entity.id)
        return (
          <li key={entity.id}>
            <label
              className={cn(
                'flex min-h-touch cursor-pointer items-center gap-2 px-3 py-2 hover:bg-muted',
                roomActive && 'cursor-not-allowed opacity-60',
              )}
            >
              <input
                type="checkbox"
                checked={selected}
                disabled={roomActive}
                onChange={() => { onToggle(entity.id) }}
                className="h-4 w-4 rounded border-border accent-primary"
              />
              <span className="flex-1 truncate text-body-sm text-ink">{entity.name}</span>
              <span className="text-label text-ink-faint">{entity.type}</span>
            </label>
          </li>
        )
      })}
    </ul>
  )
}

interface SyncScopePanelProps {
  /** Whether a room is currently active (disables scope changes mid-session). */
  roomActive: boolean
}

/**
 * Scope selection panel for the sync view.
 *
 * Shows three mode cards with included/excluded counts. When `selected` mode
 * is active, expands to show an entity picker. Scope changes are disabled
 * while a room is active to prevent mid-session scope changes.
 */
export const SyncScopePanel = ({ roomActive }: SyncScopePanelProps) => {
  const syncScope = useStudioStore((s) => s.syncScope)
  const setSyncScope = useStudioStore((s) => s.setSyncScope)
  const entities = useStudioStore((s) => s.entities)
  const [pickerOpen, setPickerOpen] = useState(false)

  const counts = useMemo(() => getScopeCounts(entities), [entities])
  const activeMode = syncScope?.mode ?? DEFAULT_SYNC_SCOPE.mode
  const selectedIds = useMemo(() => syncScope?.entityIds ?? [], [syncScope?.entityIds])

  const handleModeChange = useCallback(
    (mode: SyncScopeMode) => {
      if (roomActive) return
      const next: SyncScope = {
        schemaVersion: DEFAULT_SYNC_SCOPE.schemaVersion,
        mode,
        entityIds: mode === 'selected' ? selectedIds : [],
      }
      setSyncScope(next)
      if (mode === 'selected') setPickerOpen(true)
    },
    [roomActive, setSyncScope, selectedIds],
  )

  const handleToggleEntity = useCallback(
    (entityId: string) => {
      if (roomActive) return
      const next = selectedIds.includes(entityId)
        ? selectedIds.filter((id) => id !== entityId)
        : [...selectedIds, entityId]
      setSyncScope({
        schemaVersion: DEFAULT_SYNC_SCOPE.schemaVersion,
        mode: 'selected',
        entityIds: next,
      })
    },
    [roomActive, setSyncScope, selectedIds],
  )

  return (
    <section
      aria-label={t('sync.scope.title')}
      className="rounded-lg border border-border bg-background p-4"
    >
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-label-lg font-semibold text-ink">{t('sync.scope.title')}</h3>
        <span className={badgeClassName(activeMode)}>
          {counts.included}/{counts.total} {t('sync.scope.shared')}
        </span>
      </div>

      <p className="mb-3 text-body-sm text-ink-mute">{t('sync.scope.description')}</p>

      {roomActive && (
        <p className="mb-3 rounded-md bg-muted px-3 py-2 text-body-sm text-ink-mute">
          {t('sync.scope.roomActiveNotice')}
        </p>
      )}

      <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t('sync.scope.title')}>
        {MODE_ORDER.map((mode) => (
          <ModeCard
            key={mode}
            mode={mode}
            isActive={activeMode === mode}
            roomActive={roomActive}
            onSelect={handleModeChange}
          />
        ))}
      </div>

      {activeMode === 'selected' && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => { setPickerOpen((o) => !o) }}
            disabled={roomActive}
            className="flex min-h-touch w-full items-center justify-between rounded-md border border-border px-3 py-2 text-label text-ink hover:bg-muted focus-ring"
            aria-expanded={pickerOpen}
          >
            <span>
              {t('sync.scope.pickerToggle')} ({selectedIds.length} {t('sync.scope.selected')})
            </span>
            {pickerOpen ? (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          {pickerOpen && (
            <div className="mt-2 max-h-64 overflow-y-auto rounded-md border border-border">
              <EntityPicker
                entities={entities}
                selectedIds={selectedIds}
                roomActive={roomActive}
                onToggle={handleToggleEntity}
              />
            </div>
          )}
        </div>
      )}
    </section>
  )
}
