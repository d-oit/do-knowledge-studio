import { EXPORT_COLORS } from '@/lib/export/export-theme'
import { loadSnapdom } from './snapdom-loader'
import { downloadBlob } from './export-types'

/** Raster density of the exported PNG (2x the CSS pixel box). */
const EXPORT_SCALE = 2

/** Background used when neither the canvas nor the document paints a colour. */
const FALLBACK_BACKGROUND = EXPORT_COLORS.paper

/** What a transparent element reports in a browser. */
const TRANSPARENT_BACKGROUND = 'rgba(0, 0, 0, 0)'

/** True when a computed background is a colour rather than transparency. */
const hasPaintedBackground = (backgroundColor: string): boolean =>
  backgroundColor !== '' &&
  backgroundColor !== 'transparent' &&
  backgroundColor !== TRANSPARENT_BACKGROUND

/** Resolves an actual CSS colour so the standalone capture preserves both themes. */
const resolvePaperBackground = (element: HTMLElement): string => {
  if (typeof getComputedStyle !== 'function') return FALLBACK_BACKGROUND

  const elementBackground = getComputedStyle(element).backgroundColor
  if (hasPaintedBackground(elementBackground)) return elementBackground

  if (typeof document === 'undefined') return FALLBACK_BACKGROUND
  const documentBackground = getComputedStyle(document.documentElement).backgroundColor
  return hasPaintedBackground(documentBackground) ? documentBackground : FALLBACK_BACKGROUND
}

/**
 * Captures the rendered mind map as a PNG.
 *
 * SnapDOM serializes the styled clone and lets the browser rasterize it, so the
 * live theme (modern colour functions, shadows, fonts) renders as on screen. The
 * caller owns error handling.
 */
export const exportElementAsPng = async (element: HTMLElement, filename: string): Promise<void> => {
  const snapdom = await loadSnapdom()
  const capture = await snapdom(element, {
    backgroundColor: resolvePaperBackground(element),
    dpr: EXPORT_SCALE,
  })
  const blob = await capture.toBlob({ format: 'png' })
  downloadBlob(filename, blob)
}
