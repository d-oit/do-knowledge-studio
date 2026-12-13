'use client'

import * as React from 'react'
import { Command as CommandPrimitive } from 'cmdk'
import {
  Home,
  FileText,
  Library,
  GitBranch,
  BrainCircuit,
  MessageSquare,
  FlaskConical,
  Grid3X3,
  Download,
  FileJson,
  SunMoon,
  Search,
  CornerDownLeft,
  GraduationCap,
  CalendarDays,
  History,
} from 'lucide-react'
import { useStudioStore } from '@/lib/studio/store'
import { listUnfinishedNewNoteDrafts } from '@/lib/editor'
import { exportLibraryJson } from '@/components/studio/views/export-library-json'
import { draftDisplayLabel } from './views/draft-row-label'
import { formatRelativeTime } from './views/relative-time'
import { useHydrationSafeTheme } from '@/components/studio/theme-provider'
import { Overlay } from '@/components/studio/ui/shared-primitives'
import type { ViewId } from '@/lib/studio/types'
import { getEntityTypeMeta } from '@/lib/studio/entity-types'
import { translate } from '@/lib/i18n/messages/palette'
import { translate as onboardingT } from '@/lib/i18n/messages/onboarding'
import { resetOnboarding } from '@/lib/onboarding/tour'

interface CmdItem {
  id: string
  label: string
  hint?: string
  icon: React.ComponentType<{ className?: string }>
  onSelect: () => void
  group: string
}

/**
 * Next theme in the toggle's cycle: light → dark → system → light.
 *
 * Mirrors the sidebar and mobile-drawer toggles (`sidebar.tsx`,
 * `mobile-drawer.tsx`); `system` is the third stop so a user can hand the
 * choice back to the OS instead of being stuck on a manual palette.
 * @param current - The stored theme choice, or `system` when unset.
 * @returns The theme to apply next.
 */
const nextTheme = (current: string): string => {
  if (current === 'light') return 'dark'
  if (current === 'dark') return 'system'
  return 'light'
}

interface CommandPaletteProps {
  onEntitySelect: (entityId: string) => void
}

/** Command palette overlay for navigating views, creating entities, and searching the library. */
export const CommandPalette = ({ onEntitySelect }: CommandPaletteProps) => {
  const commandOpen = useStudioStore((s) => s.commandOpen)
  const setCommandOpen = useStudioStore((s) => s.setCommandOpen)
  const setView = useStudioStore((s) => s.setView)
  const startNew = useStudioStore((s) => s.startNew)
  const startResumeDraft = useStudioStore((s) => s.startResumeDraft)
  const openDailyNote = useStudioStore((s) => s.openDailyNote)
  const entities = useStudioStore((s) => s.entities)
  // The JSON export command needs the same payload the export view sends, so it
  // reads the corpus here and hands it to the shared serializer.
  const claims = useStudioStore((s) => s.claims)
  const graph = useStudioStore((s) => s.graph)
  const mindMap = useStudioStore((s) => s.mindMap)
  const links = useStudioStore((s) => s.links)
  const tags = useStudioStore((s) => s.tags)
  // Hydration-safe: the stored choice only lands after mount, so the label can
  // never promise a theme the server did not render (see the hook's docs).
  const { theme, setTheme } = useHydrationSafeTheme()
  const [query, setQuery] = React.useState('')
  const inputRef = React.useRef<HTMLInputElement>(null)

  const close = React.useCallback(() => {
    setCommandOpen(false)
    setQuery('')
  }, [setCommandOpen])

  // Focus the search input whenever the palette opens. Done imperatively
  // instead of via `autoFocus` so focus lands only on an explicit open.
  React.useEffect(() => {
    if (commandOpen) inputRef.current?.focus()
  }, [commandOpen])

  React.useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setCommandOpen(!commandOpen)
      }
    }
    window.addEventListener('keydown', handler)
    return () => {
      window.removeEventListener('keydown', handler)
    }
  }, [commandOpen, setCommandOpen])

  const goTo = (v: ViewId) => {
    setView(v)
    close()
  }

  // Everything below builds the item list; the palette renders nothing while
  // closed, so the (localStorage-reading) draft rows are only built while
  // open — the overlay is client-only, and the server render must not touch
  // storage.
  if (!commandOpen) return null

  // Unfinished new-note drafts (#1340), read fresh on each open so a draft
  // saved or discarded since the last open never leaves a stale row behind.
  const resumeDraftItems: CmdItem[] = listUnfinishedNewNoteDrafts().map((draft) => ({
    id: `resume-${draft.id}`,
    label: draftDisplayLabel(draft),
    hint: formatRelativeTime(draft.updatedAt),
    icon: History,
    onSelect: () => {
      startResumeDraft(draft)
      close()
    },
    group: translate('palette.group.resume'),
  }))

  const navItems: CmdItem[] = [
    { id: 'nav-home', label: translate('palette.nav.home'), icon: Home, onSelect: () => { goTo('home') }, group: translate('palette.group.navigate') },
    { id: 'nav-editor', label: translate('palette.nav.editor'), icon: FileText, onSelect: () => { goTo('editor') }, group: translate('palette.group.navigate') },
    { id: 'nav-library', label: translate('palette.nav.library'), icon: Library, onSelect: () => { goTo('library') }, group: translate('palette.group.navigate') },
    { id: 'nav-graph', label: translate('palette.nav.graph'), icon: GitBranch, onSelect: () => { goTo('graph') }, group: translate('palette.group.navigate') },
    { id: 'nav-mindmap', label: translate('palette.nav.mindmap'), icon: BrainCircuit, onSelect: () => { goTo('mindmap') }, group: translate('palette.group.navigate') },
    { id: 'nav-chat', label: translate('palette.nav.chat'), icon: MessageSquare, onSelect: () => { goTo('chat') }, group: translate('palette.group.navigate') },
    { id: 'nav-ai', label: translate('palette.nav.ai'), icon: FlaskConical, onSelect: () => { goTo('ai') }, group: translate('palette.group.navigate') },
    { id: 'nav-triz', label: translate('palette.nav.triz'), icon: Grid3X3, onSelect: () => { goTo('triz') }, group: translate('palette.group.navigate') },
    { id: 'nav-export', label: translate('palette.nav.export'), icon: Download, onSelect: () => { goTo('export') }, group: translate('palette.group.navigate') },
  ]

  /**
   * The create command is never filtered out: the typed query is the name it
   * hands to the editor, so hiding it on a non-matching query would remove the
   * affordance the query exists for.
   */
  const createItem: CmdItem = {
    id: 'create-entity',
    label: translate('palette.create.label'),
    hint: translate('palette.create.hint'),
    icon: FileText,
    onSelect: () => {
      // Whatever the user typed is their intended title; handing the trimmed
      // query to the editor is what stops the palette throwing it away
      // (ADR 017's recorded follow-up).
      startNew(query.trim())
      close()
    },
    group: translate('palette.group.create'),
  }

  /** Opens (or creates) the note for today. */
  const dailyNoteItem: CmdItem = {
    id: 'create-daily-note',
    label: translate('palette.dailyNote.label'),
    hint: translate('palette.dailyNote.hint'),
    icon: CalendarDays,
    onSelect: () => {
      openDailyNote()
      close()
    },
    group: translate('palette.group.create'),
  }

  const actionItems: CmdItem[] = [
    {
      id: 'action-export-json',
      label: translate('palette.export.label'),
      hint: translate('palette.export.hint'),
      icon: FileJson,
      onSelect: () => {
        // The export view's own JSON handler (same serializer, filename, and
        // toast) rather than a second copy of the backup logic.
        exportLibraryJson({ entities, claims, graph, mindMap, links, tags })
        close()
      },
      group: translate('palette.group.actions'),
    },
    {
      id: 'action-toggle-theme',
      label: translate('palette.theme.label'),
      hint: translate('palette.theme.hint'),
      icon: SunMoon,
      onSelect: () => {
        setTheme(nextTheme(theme ?? 'system'))
        close()
      },
      group: translate('palette.group.actions'),
    },
    {
      id: 'action-replay-tour',
      label: onboardingT('onboarding.replay'),
      hint: translate('palette.group.actions'),
      icon: GraduationCap,
      onSelect: () => {
        resetOnboarding()
        window.location.reload()
      },
      group: translate('palette.group.actions'),
    },
  ]

  const libItems: CmdItem[] = entities
    .filter(
      (e) =>
        !query ||
        e.name.toLowerCase().includes(query.toLowerCase()) ||
        e.description.toLowerCase().includes(query.toLowerCase()),
    )
    .slice(0, 6)
    .map((e) => ({
      id: `lib-${e.id}`,
      label: e.name,
      hint: getEntityTypeMeta(e.type).label,
      icon: FileText,
      onSelect: () => {
        onEntitySelect(e.id)
        close()
      },
      group: translate('palette.group.library'),
    }))

  // cmdk's own filter is off (`shouldFilter={false}`) because the grouping and
  // order are authored here, which makes this predicate the palette's only
  // search: every command is matched on its label and hint, except the create
  // command (above) and the entity results (matched on name/description).
  const normalizedQuery = query.trim().toLowerCase()
  const matchesQuery = (item: CmdItem): boolean =>
    normalizedQuery === '' ||
    item.label.toLowerCase().includes(normalizedQuery) ||
    (item.hint?.toLowerCase().includes(normalizedQuery) ?? false)

  const allItems = [
    ...navItems.filter(matchesQuery),
    createItem,
    dailyNoteItem,
    ...resumeDraftItems.filter(matchesQuery),
    ...actionItems.filter(matchesQuery),
    ...libItems,
  ]
  const grouped = allItems.reduce(
    (acc, item) => {
      const list = acc.get(item.group) ?? []
      list.push(item)
      acc.set(item.group, list)
      return acc
    },
    new Map<string, CmdItem[]>(),
  )

  return (
    <Overlay open={commandOpen} onClose={close} aria-label={translate('palette.ariaLabel')} variant="center" className="mt-[12vh] w-[640px] max-w-[92vw] overflow-hidden rounded-xl border border-border bg-popover shadow-2xl">
      <CommandPrimitive
        loop
        label={translate('palette.ariaLabel')}
        shouldFilter={false}
      >
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <Search className="h-4 w-4 text-ink-faint" />
          <CommandPrimitive.Input
            ref={inputRef}
            placeholder={translate('palette.inputPlaceholder')}
            value={query}
            onValueChange={setQuery}
            className="flex-1 bg-transparent text-body text-ink placeholder:text-ink-faint focus:outline-none"
          />
          <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-caption text-ink-faint">
            ESC
          </kbd>
        </div>
        <CommandPrimitive.List className="max-h-[420px] overflow-y-auto p-2">
          <CommandPrimitive.Empty className="px-3 py-6 text-center text-body-sm text-ink-mute">
            {translate('palette.empty')}
          </CommandPrimitive.Empty>
          {[...grouped].map(([group, items]) =>
            items.length ? (
              <CommandPrimitive.Group
                key={group}
                heading={group}
                className="mb-1 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-caption [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.14em] [&_[cmdk-group-heading]]:text-ink-faint"
              >
                {items.map((item) => {
                  const Icon = item.icon
                  return (
                    <CommandPrimitive.Item
                      key={item.id}
                      value={item.id + item.label}
                      onSelect={item.onSelect}
                      className="group flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 text-body-sm text-ink-soft data-[selected=true]:bg-saffron-soft data-[selected=true]:text-saffron-deep"
                    >
                      <Icon className="h-4 w-4 text-ink-faint data-[selected=true]:text-saffron" />
                      <span className="flex-1 font-medium">{item.label}</span>
                      {item.hint && (
                        <span className="text-label text-ink-faint">{item.hint}</span>
                      )}
                      <CornerDownLeft className="h-3 w-3 text-ink-faint opacity-0 transition-opacity group-data-[selected=true]:opacity-100" />
                    </CommandPrimitive.Item>
                  )
                })}
              </CommandPrimitive.Group>
            ) : null,
          )}
        </CommandPrimitive.List>
        <div className="flex items-center justify-between border-t border-border px-4 py-2 text-label text-ink-faint">
          <span>{translate('palette.footer.hints')}</span>
          <span className="font-mono">{translate('palette.footer.results', String(allItems.length))}</span>
        </div>
      </CommandPrimitive>
    </Overlay>
  )
}
