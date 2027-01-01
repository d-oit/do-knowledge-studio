/**
 * Capability switches of the AI Harness settings panel (#1459, Plan 300).
 *
 * Extracted so the settings panel stays inside the repository's file-size
 * budget. Each switch describes what a turn may do; the research-excerpt switch
 * is a separate, default-off privacy consent — enabling web research alone must
 * never cause page text to be retained on disk.
 */

import { BookOpen, Globe } from 'lucide-react'
import { SwitchToggle } from '../ui/shared-primitives'
import { translate as tAi } from '@/lib/i18n/messages/ai'

/** Switch values and their setters. */
export interface CapabilityTogglesProps {
  augment: boolean
  setAugment: (value: boolean) => void
  allowWebResearch: boolean
  setAllowWebResearch: (value: boolean) => void
  retainResearchExcerpts: boolean
  setRetainResearchExcerpts: (value: boolean) => void
}

/** The three capability switches shared by every provider. */
export const AiHarnessCapabilityToggles = ({
  augment,
  setAugment,
  allowWebResearch,
  setAllowWebResearch,
  retainResearchExcerpts,
  setRetainResearchExcerpts,
}: CapabilityTogglesProps) => (
  <>
    <SwitchToggle
      label={tAi('ai.settings.augment.label')}
      description={tAi('ai.settings.augment.description')}
      icon={BookOpen}
      checked={augment}
      onToggle={() => { setAugment(!augment) }}
    />

    <SwitchToggle
      label={tAi('ai.settings.webResearch.label')}
      description={tAi('ai.settings.webResearch.description')}
      icon={Globe}
      checked={allowWebResearch}
      onToggle={() => { setAllowWebResearch(!allowWebResearch) }}
    />

    <SwitchToggle
      label={tAi('ai.settings.retainExcerpts.label')}
      description={tAi('ai.settings.retainExcerpts.description')}
      icon={Globe}
      checked={retainResearchExcerpts}
      onToggle={() => { setRetainResearchExcerpts(!retainResearchExcerpts) }}
    />
  </>
)
