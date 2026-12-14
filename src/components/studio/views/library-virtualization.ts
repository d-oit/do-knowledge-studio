/**
 * Windowed-rendering plumbing shared by the library grid and tables
 * (plans/122). Extracted from library-entities.tsx so selection support
 * (#1342) could be added there without pushing the file past the 500-LOC cap.
 */
import { useLayoutEffect, useState } from 'react'
import type { RefObject } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { readBreakpointPx } from '@/lib/studio/breakpoints'

/** Above this entity count the list/grid switches to windowed rendering (plans/122). */
const VIRTUALIZE_THRESHOLD = 64
/** Estimated table row height (px) before measurement. */
export const TABLE_ROW_ESTIMATE_PX = 56
/** Estimated grid row height (px) before measurement. */
export const GRID_ROW_ESTIMATE_PX = 150
/** Rows rendered above and below the visible window. */
const VIRTUAL_OVERSCAN = 8

/**
 * Whether to use windowed rendering. Requires a measurable container (real
 * browser layout) and a list large enough to justify it — jsdom tests stay on
 * the eager path since clientHeight is always 0 there.
 */
export const shouldVirtualize = (hasMeasurableHeight: boolean, count: number): boolean =>
  hasMeasurableHeight && count > VIRTUALIZE_THRESHOLD

/** Tracks whether the scroll container reports a real (non-zero) height. */
export const useMeasurableHeight = (ref: RefObject<HTMLElement | null>): boolean => {
  const [hasHeight, setHasHeight] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    let observer: ResizeObserver | null = null
    if (el) {
      const update = () => { setHasHeight(el.clientHeight > 0) }
      update()
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(update)
        observer.observe(el)
      }
    }
    return () => {
      observer?.disconnect()
    }
  }, [ref])
  return hasHeight
}

/** Tracks the responsive grid column count (1 / 2 / 3) matching the CSS breakpoints. */
export const useColumnCount = (): number => {
  const [columns, setColumns] = useState(1)
  useLayoutEffect(() => {
    // jsdom has no matchMedia — tests stay on the single-column eager path.
    let mqTwo: MediaQueryList | null = null
    let mqThree: MediaQueryList | null = null
    const update = () => {
      if (mqThree && mqTwo) setColumns(mqThree.matches ? 3 : mqTwo.matches ? 2 : 1)
    }
    if (typeof window.matchMedia === 'function') {
      const smPx = readBreakpointPx('--breakpoint-sm')
      const lgPx = readBreakpointPx('--breakpoint-lg')
      if (smPx !== null && lgPx !== null) {
        mqTwo = window.matchMedia(`(min-width: ${smPx}px)`)
        mqThree = window.matchMedia(`(min-width: ${lgPx}px)`)
        update()
        mqTwo.addEventListener('change', update)
        mqThree.addEventListener('change', update)
      }
    }
    return () => {
      mqTwo?.removeEventListener('change', update)
      mqThree?.removeEventListener('change', update)
    }
  }, [])
  return columns
}

/**
 * Windowed row state for a list/grid container.
 *
 * Isolates the @tanstack/react-virtual call so React Compiler skips only this
 * hook (the virtualizer returns un-memoizable functions by design) and the
 * calling components stay compiler-friendly.
 */
export const useEntityListVirtualizer = (
  count: number,
  getScrollElement: () => HTMLDivElement | null,
  estimateSize: () => number,
) => {
  // tanstack/react-virtual returns un-memoizable functions by design, so React
  // Compiler skips this hook; isolating the call here keeps the consuming
  // components compiler-friendly (see plans/123).
  'use no memo'
  /* eslint-disable react-hooks/incompatible-library */
  return useVirtualizer({
    count,
    getScrollElement,
    estimateSize,
    overscan: VIRTUAL_OVERSCAN,
  })
  /* eslint-enable react-hooks/incompatible-library */
}

/** Splits items into fixed-size chunks (grid rows for virtualization). */
export const chunkBy = <T,>(items: T[], size: number): T[][] => {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

/** Scroll container shared by grid and list when windowed rendering is active. */
export const SCROLL_CONTAINER_CLASS = 'max-h-[65vh] overflow-auto'
