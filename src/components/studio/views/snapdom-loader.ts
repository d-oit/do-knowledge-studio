/**
 * Lazy SnapDOM loader (#1063).
 *
 * Isolates the dynamic import (and its type) behind one seam so the PNG
 * rasterizer stays off the initial mind-map chunk and no consumer repeats
 * the import dance. The caller owns error handling.
 */

/** Rasterizer signature, taken from the library's own default export type. */
export type Rasterizer = typeof import('@zumer/snapdom').snapdom

/** Resolves the rasterizer, loading its chunk on first call. */
export const loadSnapdom = async (): Promise<Rasterizer> => {
  const snapdomModule = (await import('@zumer/snapdom')) as unknown as {
    snapdom: Rasterizer
  }
  return snapdomModule.snapdom
}
