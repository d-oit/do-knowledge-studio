import '@testing-library/jest-dom/vitest'
import { vi } from 'vitest'

// Suppress console output during tests. The logger's console sink writes every
// entry (debug/info/warn/error) to console, components and React internals
// (act warnings) log directly, and workflow-script tests execute YAML-embedded
// console.log calls — together flooding test output with hundreds of lines per
// run. Tests that assert on console output use `vi.spyOn(console, …)` which
// wraps these no-ops and still tracks calls; tests that assert on log entries
// use `readLogEntries()` or `addLogSink()` (the ring-buffer sink is unaffected).
// `Object.defineProperty` (not `vi.spyOn`) so the vitest `restoreMocks: true`
// setting cannot undo the suppression between tests.
for (const method of ['debug', 'info', 'warn', 'error', 'log'] as const) {
  Object.defineProperty(console, method, {
    value: () => {},
    writable: true,
    configurable: true,
  })
}

// Zustand persist middleware uses localStorage. In jsdom/Node.js this may not be
// available (or may require --localstorage-file flag in Node 22), so we provide
// a lightweight in-memory mock so store tests do not crash on setItem.
const createLocalStorageMock = (): Storage => {
  let store: Record<string, string> = {}
  return {
    getItem: vi.fn((key: string) => store[key] ?? null),
    setItem: vi.fn((key: string, value: string) => {
      store[key] = String(value)
    }),
    removeItem: vi.fn((key: string) => {
      const { [key]: _, ...rest } = store
      store = rest
    }),
    clear: vi.fn(() => {
      store = {}
    }),
    key: vi.fn((index: number) => Object.keys(store)[index] ?? null),
    get length() {
      return Object.keys(store).length
    },
  }
}

Object.defineProperty(globalThis, 'localStorage', {
  value: createLocalStorageMock(),
  writable: true,
  configurable: true,
})

if (typeof window !== 'undefined') {
  window.Element.prototype.scrollIntoView = vi.fn()
  // jsdom has no layout or page scrolling; Radix calls this while managing
  // dialog focus. Real scrolling remains covered in Chromium.
  window.scrollTo = vi.fn()
}
