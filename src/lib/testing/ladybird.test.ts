import { compileFunction } from 'node:vm'
import { describe, it, expect } from 'vitest'
import {
  buildSessionPayload,
  classifyProbeValue,
  defaultBinaryCandidates,
  isSmokeEnabled,
  isSupportGap,
  selectBinary,
  skipReason,
  summarize,
  APP_READY_PROBE_SCRIPT,
  INDEXEDDB_PROBE_SCRIPT,
  LADYBIRD_DEFAULT_PORT,
  WEBDRIVER_TIMEOUTS_MS,
  WORKER_PROBE_SCRIPT,
} from './ladybird'

describe('ladybird smoke helpers (Issue #1204)', () => {
  it('builds the headless session payload from the official doc', () => {
    expect(buildSessionPayload()).toEqual({
      capabilities: { alwaysMatch: { 'ladybird:headless': true } },
    })
    expect(buildSessionPayload(false)).toEqual({
      capabilities: { alwaysMatch: { 'ladybird:headless': false } },
    })
  })

  it('pins the official timeouts and default port', () => {
    expect(WEBDRIVER_TIMEOUTS_MS).toEqual({ pageLoad: 30_000, script: 30_000 })
    expect(LADYBIRD_DEFAULT_PORT).toBe(8000)
  })

  it('is opt-in only: anything but LADYBIRD_SMOKE=1 skips', () => {
    expect(isSmokeEnabled({ LADYBIRD_SMOKE: '1' })).toBe(true)
    expect(isSmokeEnabled({})).toBe(false)
    expect(isSmokeEnabled({ LADYBIRD_SMOKE: '0' })).toBe(false)
    expect(isSmokeEnabled({ LADYBIRD_SMOKE: 'true' })).toBe(false)
  })

  it('explains why it skips instead of failing', () => {
    expect(skipReason({ enabled: false, binary: null, webdriverUrl: null })).toMatch(/opt-in/)
    expect(skipReason({ enabled: true, binary: null, webdriverUrl: null })).toMatch(
      /LADYBIRD_WEBDRIVER_BIN/,
    )
    expect(skipReason({ enabled: true, binary: '/x/WebDriver', webdriverUrl: null })).toBeNull()
    expect(skipReason({ enabled: true, binary: null, webdriverUrl: 'http://127.0.0.1:8000' })).toBeNull()
  })

  it('prefers the env binary, then the first installed candidate', () => {
    const exists = (p: string): boolean => p === '/b/WebDriver'
    expect(selectBinary('/custom/Wd', ['/a/Wd'], exists)).toBe('/custom/Wd')
    expect(selectBinary('', ['/a/Wd', '/b/WebDriver'], exists)).toBe('/b/WebDriver')
    expect(selectBinary(undefined, ['/a/Wd'], exists)).toBeNull()
    expect(defaultBinaryCandidates().length).toBeGreaterThan(0)
  })

  it('keeps support gaps distinct from defects', () => {
    expect(classifyProbeValue(true)).toBe('pass')
    expect(classifyProbeValue('unsupported:Worker')).toBe('unsupported-api')
    expect(classifyProbeValue('Error: unknown command')).toBe('unsupported-api')
    expect(classifyProbeValue('no such session')).toBe('alpha-instability')
    expect(classifyProbeValue('threw:boom')).toBe('engine-defect')
    expect(classifyProbeValue(false)).toBe('engine-defect')
    expect(isSupportGap('unsupported-api')).toBe(true)
    expect(isSupportGap('alpha-instability')).toBe(true)
    expect(isSupportGap('app-unreachable')).toBe(true)
    expect(isSupportGap('engine-defect')).toBe(false)
    expect(isSupportGap('app-defect')).toBe(false)
  })

  it('ships self-contained, syntactically valid probe scripts with no network URLs', () => {
    for (const script of [INDEXEDDB_PROBE_SCRIPT, WORKER_PROBE_SCRIPT, APP_READY_PROBE_SCRIPT]) {
      expect(script).toContain('return')
      expect(script).not.toMatch(/https?:\/\//)
      expect(() => compileFunction(script)).not.toThrow()
    }
    expect(INDEXEDDB_PROBE_SCRIPT).toContain('dks-ladybird-probe')
    expect(WORKER_PROBE_SCRIPT).toContain('Blob')
  })

  it('tallies passed, gaps and defects', () => {
    expect(
      summarize([
        { name: 'a', verdict: 'pass', detail: '' },
        { name: 'b', verdict: 'unsupported-api', detail: '' },
        { name: 'c', verdict: 'alpha-instability', detail: '' },
        { name: 'd', verdict: 'app-unreachable', detail: '' },
        { name: 'e', verdict: 'engine-defect', detail: '' },
        { name: 'f', verdict: 'app-defect', detail: '' },
      ]),
    ).toEqual({ passed: 1, gaps: 3, defects: 2 })
  })
})
