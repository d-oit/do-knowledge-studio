import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/i18n/locale', () => ({ DISPLAY_LOCALE: 'de-DE' }))

import { buildEncryptedReaderHtml, PBKDF2_ITERATIONS } from './encrypt'

describe('encrypted reader locale', () => {
  it('groups the iteration count in the runtime display locale (plan 264 #21)', () => {
    const html = buildEncryptedReaderHtml('{"v":1}')
    expect(html).toContain(`${PBKDF2_ITERATIONS.toLocaleString('de-DE')} iterations`)
  })
})
