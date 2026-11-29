import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { snapdom } from '@zumer/snapdom'
import { exportElementAsPng } from './mindmap-export'
import { downloadBlob } from './export-types'

vi.mock('./export-types', () => ({ downloadBlob: vi.fn() }))
vi.mock('@zumer/snapdom', () => ({ snapdom: vi.fn() }))

/** Filename used by the assertions; the name itself is the caller's choice. */
const FILENAME = 'mindmap-test.png'

/** What a browser reports for a transparent element. */
const NO_BACKGROUND = 'rgba(0, 0, 0, 0)'

/** Fallback painted behind transparent content (mirrors the paper token). */
const EXPECTED_FALLBACK_BACKGROUND = '#faf8f3'
/** Expected high-resolution raster density for exported mind maps. */
const EXPECTED_EXPORT_SCALE = 2

/** A capture whose export yields no data — SnapDOM reports the failure itself. */
const stubCaptureEncoding = (blob: Blob | null): void => {
  vi.mocked(snapdom).mockImplementation(async () => ({
    toBlob: vi.fn(async () => {
      if (!blob) throw new Error('The browser returned no PNG data.')
      return blob
    }),
  } as unknown as Awaited<ReturnType<typeof snapdom>>))
}

describe('exportElementAsPng', () => {
  beforeEach(() => {
    vi.mocked(downloadBlob).mockClear()
    vi.mocked(snapdom).mockReset()
    stubCaptureEncoding(new Blob(['png'], { type: 'image/png' }))
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      backgroundColor: NO_BACKGROUND,
    } as CSSStyleDeclaration)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders the element at high density and downloads a PNG', async () => {
    const element = document.createElement('div')

    await exportElementAsPng(element, FILENAME)

    expect(snapdom).toHaveBeenCalledWith(
      element,
      expect.objectContaining({
        backgroundColor: EXPECTED_FALLBACK_BACKGROUND,
        dpr: EXPECTED_EXPORT_SCALE,
      }),
    )
    const [name, blob] = vi.mocked(downloadBlob).mock.calls[0]
    expect(name).toBe(FILENAME)
    expect(blob).toBeInstanceOf(Blob)
    expect(blob.type).toBe('image/png')
  })

  it('uses the document background when the mind map canvas is transparent', async () => {
    const element = document.createElement('div')
    const documentBackground = 'rgb(12, 34, 56)'
    vi.mocked(window.getComputedStyle).mockImplementation((target: Element) => ({
      backgroundColor: target === document.documentElement
        ? documentBackground
        : NO_BACKGROUND,
    } as CSSStyleDeclaration))

    await exportElementAsPng(element, FILENAME)

    expect(snapdom).toHaveBeenCalledWith(
      element,
      expect.objectContaining({
        backgroundColor: documentBackground,
        dpr: EXPECTED_EXPORT_SCALE,
      }),
    )
  })

  it('prefers a painted canvas background over the document background', async () => {
    const element = document.createElement('div')
    const canvasBackground = 'rgb(40, 50, 60)'
    vi.mocked(window.getComputedStyle).mockImplementation((target: Element) => ({
      backgroundColor: target === element ? canvasBackground : 'rgb(12, 34, 56)',
    } as CSSStyleDeclaration))

    await exportElementAsPng(element, FILENAME)

    expect(snapdom).toHaveBeenCalledWith(
      element,
      expect.objectContaining({
        backgroundColor: canvasBackground,
        dpr: EXPECTED_EXPORT_SCALE,
      }),
    )
  })

  it('propagates capture failures without downloading a file', async () => {
    vi.mocked(snapdom).mockRejectedValue(new Error('capture failed'))

    await expect(exportElementAsPng(document.createElement('div'), FILENAME))
      .rejects.toThrow('capture failed')
    expect(downloadBlob).not.toHaveBeenCalled()
  })

  it('propagates encoder failures without downloading a file', async () => {
    stubCaptureEncoding(null)

    await expect(exportElementAsPng(document.createElement('div'), FILENAME))
      .rejects.toThrow('The browser returned no PNG data.')
    expect(downloadBlob).not.toHaveBeenCalled()
  })
})
