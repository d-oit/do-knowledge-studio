'use client'

import { KeyRound, Database, Sparkles } from 'lucide-react'
import { translate as aiT } from '@/lib/i18n/messages/ai'

interface AiHarnessProviderSetupProps {
  onOpenSettings: () => void
}

const ProviderSetupBadges = () => (
  <div className="mt-3 flex flex-wrap gap-2 text-label text-ink-soft">
    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1">
      <Database className="h-3 w-3 text-saffron-deep" aria-hidden="true" />
      {aiT('ai.harness.providerSetup.localKnowledge')}
    </span>
    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1">
      <Sparkles className="h-3 w-3 text-saffron-deep" aria-hidden="true" />
      {aiT('ai.harness.providerSetup.autoSave')}
    </span>
  </div>
)

/**
 * First-use guidance card shown when the selected provider requires an API key
 * that has not been configured yet. Progressive disclosure: explains the flow
 * and offers a single action to open settings.
 */
export const AiHarnessProviderSetup = ({ onOpenSettings }: AiHarnessProviderSetupProps) => {
  return (
    <div
      className="mb-4 rounded-lg border border-saffron/30 bg-saffron-soft/40 p-4"
      role="region"
      aria-labelledby="provider-setup-title"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-saffron text-saffron-foreground">
          <KeyRound className="h-4 w-4" aria-hidden="true" />
        </div>
        <div>
          <h2 id="provider-setup-title" className="font-serif text-body-lg font-semibold text-ink">
            {aiT('ai.harness.providerSetup.title')}
          </h2>
          <p className="mt-1 text-body-sm leading-relaxed text-ink-mute">
            {aiT('ai.harness.providerSetup.description')}
          </p>
          <p className="mt-2 text-label-lg leading-relaxed text-ink-mute">
            {aiT('ai.harness.providerSetup.contextNote')}
          </p>
          <ProviderSetupBadges />
          <button
            type="button"
            onClick={onOpenSettings}
            className="mt-3 min-h-touch rounded-md bg-primary px-3 py-1.5 text-label font-semibold text-primary-foreground transition-opacity hover:opacity-90 focus-ring"
          >
            {aiT('ai.harness.providerSetup.openSettings')}
          </button>
        </div>
      </div>
    </div>
  )
}
