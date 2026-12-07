'use client'

import { useMemo, useCallback, useEffect, useState } from 'react'
import { useStudioStore, useStats } from '@/lib/studio/store'
import { ClaimReviewPanel } from './claim-review-panel'
import { LibraryHealthPanel } from './library-health-panel'
import type { Entity } from '@/lib/studio/types'
import { getEntityTypeMeta, type EntityTypeMeta } from '@/lib/studio/entity-types'
import {
  FileText,
  ArrowUpRight,
  TrendingUp,
  CheckCircle2,
  Quote,
  Clock,
  Sparkles,
  LayoutDashboard,
  CalendarDays,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { EntityIcon } from '../entity-type-icon'
import { ViewEmptyState, ViewHeader, VIEW_CONTAINER_CLASS } from '../ui/shared-primitives'
import { translate as homeT } from '@/lib/i18n/messages/home'
import { translate as navT } from '@/lib/i18n/messages/nav'

const LOCALE = 'en-US'

const dateFormatter = new Intl.DateTimeFormat(LOCALE, {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
})

const shortDateFormatter = new Intl.DateTimeFormat(LOCALE, {
  month: 'short',
  day: 'numeric',
})

const relativeTimeFormatter = new Intl.RelativeTimeFormat(LOCALE, {
  numeric: 'auto',
})

const RELATIVE_DIVISIONS: [number, Intl.RelativeTimeFormatUnit][] = [
  [60, 'second'],
  [60, 'minute'],
  [24, 'hour'],
  [7, 'day'],
  [4.34524, 'week'],
  [12, 'month'],
  [Number.POSITIVE_INFINITY, 'year'],
]

/** Converts an ISO date string into a human-readable relative time (e.g. "3 hours ago"). */
const formatRelativeTime = (dateStr: string): string => {
  const diffSeconds = Math.round(
    (new Date(dateStr).getTime() - Date.now()) / 1000,
  )
  let duration = diffSeconds
  for (const [amount, unit] of RELATIVE_DIVISIONS) {
    if (Math.abs(duration) < amount) {
      return relativeTimeFormatter.format(Math.round(duration), unit)
    }
    duration /= amount
  }
  return shortDateFormatter.format(new Date(dateStr))
}

const RECENT_LIMIT = 6



/** Type badge + name + description block inside a RecentItem. */
const RecentItemBody = ({
  entity,
  meta,
  time,
}: {
  entity: Entity
  meta: EntityTypeMeta
  time: string
}) => (
  <div className="min-w-0 flex-1">
    <span className="line-clamp-2 break-words text-body font-semibold text-ink group-hover:text-saffron-deep">
      {entity.name}
    </span>
    <p className="mt-0.5 truncate text-label-lg text-ink-mute">{entity.description}</p>
    <div className="mt-1 flex items-center gap-2">
      <span
        className={cn(
          'shrink-0 rounded px-1.5 py-0 text-badge font-semibold uppercase tracking-wide',
          meta.bg,
          meta.text,
        )}
      >
        {meta.label}
      </span>
      <span className="flex shrink-0 items-center gap-1 text-label text-ink-faint">
        <Clock className="h-3 w-3" />
        {time}
      </span>
    </div>
  </div>
)

/** A single row in the "Recent work" list — extracted to keep HomeView's JSX shallow. */
const RecentItem = ({ entity, onOpen }: { entity: Entity; onOpen: () => void }) => {
  const meta = getEntityTypeMeta(entity.type)
  return (
    <li>
      <button
        onClick={onOpen}
        className="group flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-saffron-soft/30 focus-ring"
      >
        <span
          className={cn(
            'mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md',
            meta.bg,
            meta.text,
          )}
        >
          <EntityIcon type={entity.type} className="h-4 w-4" />
        </span>
        <RecentItemBody
          entity={entity}
          meta={meta}
          time={formatRelativeTime(entity.updatedAt)}
        />
      </button>
    </li>
  )
}

/** Compact stat card showing a numeric value with an icon and label. */
const CompactStat = ({
  label,
  value,
  icon: Icon,
  onClick,
}: {
  label: string
  value: number
  icon: typeof FileText
  onClick?: () => void
}) => {
  return (
    <button
      onClick={onClick}
      className="group flex min-h-touch items-center gap-2 transition-opacity hover:opacity-80 focus-ring"
    >
      <Icon className="h-4 w-4 text-ink-faint group-hover:text-saffron" />
      <span className="font-mono text-body-lg font-semibold text-ink">{value}</span>
      <span className="text-label uppercase tracking-wide text-ink-faint">{label}</span>
    </button>
  )
}


/** Home dashboard showing recent work, stats, type breakdown, and tips. */
export const HomeView = () => {
  const setView = useStudioStore((s) => s.setView)
  const startNew = useStudioStore((s) => s.startNew)
  const startEdit = useStudioStore((s) => s.startEdit)
  const openDailyNote = useStudioStore((s) => s.openDailyNote)
  const entities = useStudioStore((s) => s.entities)
  const stats = useStats()

  // The type-progress bars target a percentage derived from the store, which is
  // seed data on the server but rehydrated localStorage data on the client. Keep
  // the hydration pass byte-for-byte equal to the server (bars at width 0) and
  // apply the store-derived target only after mount, so React never reconciles a
  // client-only width against the HTML the server sent. The 0.6s ease-out still
  // runs, from 0 to the real percentage, once the effect has landed.
  const [progressReady, setProgressReady] = useState(false)
  useEffect(() => {
    setProgressReady(true)
  }, [])

  const today = useMemo(() => dateFormatter.format(new Date()), [])

  const recentEntities = useMemo(
    () =>
      [...entities]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, RECENT_LIMIT),
    [entities],
  )

  const totalConnections = useMemo(
    () => entities.reduce((sum, e) => sum + e.links.length, 0),
    [entities],
  )

  const typeEntries = useMemo(
    () =>
      (Object.entries(stats.byType) as [string, number][]).map(([t, c]) => [t, c] as const),
    [stats.byType],
  )

  const handleOpenEntity = useCallback(
    (id: string) => {
      startEdit(id)
    },
    [startEdit],
  )

  return (
    <div className={cn(VIEW_CONTAINER_CLASS, 'max-w-5xl')}>
      <ViewHeader icon={LayoutDashboard} title={navT('nav.home.title')} subtitle={homeT('home.subtitle')} />

      {/* 1. Compact greeting row */}
      <section className="mb-8 flex flex-wrap items-center justify-between gap-3 animate-in fade-in duration-300 motion-reduce:animate-none">
        <p className="text-label-lg font-semibold uppercase tracking-[0.18em] text-saffron-deep">
          {today}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => { openDailyNote() }}
            className="flex min-h-touch items-center gap-1.5 rounded-md border border-border bg-background px-4 text-body-sm font-medium text-ink-soft transition-colors hover:border-saffron/40 hover:text-ink focus-ring"
          >
            <CalendarDays className="h-4 w-4 text-saffron" />
            Today&rsquo;s note
          </button>
          <button
            onClick={() => { startNew() }}
            className="flex min-h-touch items-center gap-1.5 rounded-md bg-primary px-4 text-body-sm font-semibold text-primary-foreground shadow-sm transition-all hover:opacity-90 press-scale focus-ring"
          >
            <FileText className="h-4 w-4" />
            New entity
          </button>
          <button
            onClick={() => setView('chat')}
            className="flex min-h-touch items-center gap-1.5 rounded-md border border-border bg-background px-4 text-body-sm font-medium text-ink-soft transition-colors hover:border-saffron/40 hover:text-ink focus-ring"
          >
            <Sparkles className="h-4 w-4 text-saffron" />
            Ask your library
          </button>
        </div>
      </section>

      {/* 2. Recent work */}
      <section className="mb-8 animate-in fade-in duration-300 motion-reduce:animate-none">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-serif text-lg font-semibold text-ink">Recent work</h2>
          {entities.length > 0 && (
            <button
              onClick={() => setView('library')}
              className="flex min-h-touch items-center gap-1 text-label-lg font-medium text-saffron-deep transition-colors hover:text-saffron focus-ring"
            >
              View all
              <ArrowUpRight className="h-3 w-3" />
            </button>
          )}
        </div>

        {recentEntities.length === 0 ? (
          <ViewEmptyState
            icon={FileText}
            title={homeT('home.empty.title')}
            body={homeT('home.empty.body')}
            actionLabel={homeT('home.empty.action')}
            actionIcon={FileText}
            onAction={() => { startNew() }}
          />
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {recentEntities.map((entity) => (
              <RecentItem
                key={entity.id}
                entity={entity}
                onOpen={() => { handleOpenEntity(entity.id) }}
              />
            ))}
          </ul>
        )}
      </section>

      {/* 3. Compact stats row */}
      <section className="mb-8 flex flex-wrap gap-6 rounded-lg border border-border bg-card px-5 py-4">
        <CompactStat
          label="Entities"
          value={stats.total}
          icon={FileText}
          onClick={() => setView('library')}
        />
        <CompactStat
          label="Claims"
          value={stats.claims}
          icon={Quote}
          onClick={() => setView('library')}
        />
        <CompactStat
          label="Verified"
          value={stats.verified}
          icon={CheckCircle2}
          onClick={() => setView('library')}
        />
        <CompactStat
          label="Connections"
          value={totalConnections}
          icon={TrendingUp}
          onClick={() => setView('graph')}
        />
      </section>

      {/* 3. Claim review queue (renders only when something is due) */}
      <ClaimReviewPanel />

      {/* 4. Integrity and duplicate findings (renders only when there are any) */}
      <LibraryHealthPanel />

      {/* 5. Type breakdown */}
      {stats.total > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 font-serif text-lg font-semibold text-ink">By type</h2>
          <div className="rounded-lg border border-border bg-card p-4">
            <div className="space-y-3">
              {typeEntries.map(([type, count]) => {
                const meta = getEntityTypeMeta(type)
                const pct = stats.total > 0 ? (count / stats.total) * 100 : 0
                return (
                  <div key={type}>
                    <div className="mb-1 flex items-center justify-between text-label-lg">
                      <div className="flex items-center gap-1.5">
                        <span className={cn('h-2 w-2 rounded-full', meta.dot)} />
                        <span className="font-medium text-ink-soft">{meta.label}</span>
                      </div>
                      <span className="font-mono text-ink-mute">{count}</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        data-testid="type-progress-bar"
                        style={{ width: progressReady ? `${pct}%` : '0%' }}
                        className={cn(
                          'h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none',
                          meta.dot,
                        )}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </section>
      )}

      {/* 5. Tip */}
      <section className="rounded-lg border border-dashed border-saffron/40 bg-saffron-soft/40 p-4">
        <div className="mb-1 flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-saffron" />
          <span className="text-label font-semibold uppercase tracking-wide text-saffron-deep">
            Tip
          </span>
        </div>
        <p className="text-label-lg leading-relaxed text-ink-soft">
          Use{' '}
          <kbd className="rounded border border-border bg-background px-1 font-mono text-caption">
            &#x2318;K
          </kbd>{' '}
          to jump anywhere, or mark text in the Editor as a Claim to add evidence and verification.
        </p>
      </section>
    </div>
  )
}