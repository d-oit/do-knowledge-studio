import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

const aiCopySentinels = vi.hoisted(() => ({ active: false }))
vi.mock('@/lib/i18n/messages/ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/i18n/messages/ai')>()
  const overrides: Record<string, string> = {
    'ai.harness.providerSetup.title': 'CATALOG TITLE',
    'ai.harness.providerSetup.description': 'CATALOG DESCRIPTION',
    'ai.harness.providerSetup.contextNote': 'CATALOG CONTEXT NOTE',
    'ai.harness.providerSetup.localKnowledge': 'CATALOG LOCAL KNOWLEDGE',
    'ai.harness.providerSetup.autoSave': 'CATALOG AUTO SAVE',
    'ai.harness.providerSetup.openSettings': 'CATALOG OPEN SETTINGS',
  }
  return {
    ...actual,
    translate: (key: string, ...args: string[]) =>
      (aiCopySentinels.active ? Object.entries(overrides).find(([k]) => k === key)?.[1] : undefined) ?? actual.translate(key as never, ...args),
  }
})

vi.mock('lucide-react', () => {
  const Icon = ({ className }: { className?: string }) => (
    <span data-testid="icon" className={className} />
  )
  return { KeyRound: Icon, Database: Icon, Sparkles: Icon }
})

import { AiHarnessProviderSetup } from './ai-harness-provider-setup'

describe('AiHarnessProviderSetup', () => {
  it('reads every label from the AI catalog (plan 264 #21)', () => {
    aiCopySentinels.active = true
    const onOpenSettings = vi.fn()
    try {
      render(<AiHarnessProviderSetup onOpenSettings={onOpenSettings} />)
      expect(screen.getByText('CATALOG TITLE')).toBeDefined()
      expect(screen.getByText('CATALOG DESCRIPTION')).toBeDefined()
      expect(screen.getByText('CATALOG CONTEXT NOTE')).toBeDefined()
      expect(screen.getByText('CATALOG LOCAL KNOWLEDGE')).toBeDefined()
      expect(screen.getByText('CATALOG AUTO SAVE')).toBeDefined()
      fireEvent.click(screen.getByRole('button', { name: 'CATALOG OPEN SETTINGS' }))
      expect(onOpenSettings).toHaveBeenCalledOnce()
    } finally {
      aiCopySentinels.active = false
    }
  })
})
