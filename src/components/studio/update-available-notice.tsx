'use client'

import { translate as t } from '@/lib/i18n/messages/pwa-update'

/**
 * Minimal, accessible "update available" affordance (#1457, Plan 288 increment 2).
 *
 * Presentational and composable: it owns no service-worker logic. The parent
 * passes `onReload`, which posts SKIP_WAITING to the waiting worker; the resulting
 * controllerchange is what actually reloads the page. The wrapper is a polite live
 * region (role="status") so assistive tech announces the notice when it appears,
 * and pointer-events pass through everywhere except the pill itself.
 *
 * Styling uses the theme's touch-target token (min-h-touch = 44px, WCAG 2.5.5),
 * the focus-ring utility, and semantic color tokens — no hardcoded values.
 */
export const UpdateAvailableNotice = ({ onReload }: { onReload: () => void }) => (
  <div
    role="status"
    className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4"
  >
    <div className="pointer-events-auto flex items-center gap-3 rounded-full border border-border bg-background py-2 pl-4 pr-2 shadow-lg">
      <span className="text-label text-ink">{t('pwa.update.available')}</span>
      <button
        type="button"
        onClick={onReload}
        className="flex min-h-touch items-center rounded-full bg-primary px-3 py-1.5 text-label font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-ring"
      >
        {t('pwa.update.action')}
      </button>
    </div>
  </div>
)
