import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/i18n/locale', () => ({ DISPLAY_LOCALE: 'de-DE' }))

import { createSpeechRecognition } from './speech'

describe('speech recognition default locale', () => {
  let mockRecognition: { lang: string; start: () => void }

  beforeEach(() => {
    mockRecognition = { lang: '', start: vi.fn() }
    function MockSpeechRecognition() {
      return mockRecognition
    }
    window.SpeechRecognition = MockSpeechRecognition as unknown as typeof window.SpeechRecognition
  })

  it('defaults to the runtime display locale (plan 264 #21)', () => {
    createSpeechRecognition(vi.fn(), vi.fn())
    expect(mockRecognition.lang).toBe('de-DE')
  })
})
