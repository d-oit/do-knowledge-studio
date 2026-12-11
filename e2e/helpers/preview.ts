import { openAsBlob } from 'node:fs'

/**
 * Preview-run helpers for the Vercel deployment target.
 *
 * The full suite normally runs against a local server (`http://localhost:3000`
 * or `http://127.0.0.1:3000` for the second sync origin). In preview mode
 * (`PREVIEW_URL=https://<deployment>.vercel.app`) there is no local app
 * server, so specs that spawn their own browser context must point at the
 * deployment and forward the Deployment Protection bypass header. The secret
 * itself is never committed: it comes from `VERCEL_PROTECTION_BYPASS` or from
 * a file path in `VERCEL_BYPASS_FILE`.
 *
 * The file read goes through `openAsBlob` — the repo's reviewed home for
 * computed-path reads (see `scripts/lib/read-text.mjs` and LESSON-063):
 * `security/detect-non-literal-fs-filename` is purely syntactic and cannot
 * model an operator-supplied env-var path, and the bypass secret is
 * deliberately a file so it never appears in process listings.
 */

/** Deployment under test, or an empty string for local runs. */
export const previewBaseUrl = (): string => process.env.PREVIEW_URL?.trim() ?? ''

/** Whether this run targets a remote preview deployment. */
export const isPreviewRun = (): boolean => previewBaseUrl().length > 0

/** Bypass header value, or an empty string when absent/unreadable. */
export const previewBypassValue = async (): Promise<string> => {
  if (!isPreviewRun()) return ''
  const inline = process.env.VERCEL_PROTECTION_BYPASS?.trim()
  if (inline) return inline
  const filePath = process.env.VERCEL_BYPASS_FILE?.trim()
  if (!filePath) return ''
  try {
    return (await (await openAsBlob(filePath)).text()).trim()
  } catch {
    return ''
  }
}

/**
 * Extra headers a manually created browser context needs to reach the
 * preview deployment. Playwright's `use.extraHTTPHeaders` only applies to
 * the built-in `page` fixture — `browser.newContext()` starts clean.
 */
export const previewExtraHeaders = async (): Promise<Record<string, string>> => {
  const bypass = await previewBypassValue()
  return bypass ? { 'x-vercel-protection-bypass': bypass } : {}
}

/**
 * Context options for a manually created context that must reach the same
 * deployment the `page` fixture uses. Local runs keep the historical
 * loopback base URL; preview runs point at the deployment and forward the
 * bypass header.
 */
export const freshContextOptions = async (
  localBaseUrl: string,
): Promise<{ baseURL: string; extraHTTPHeaders?: Record<string, string> }> => {
  if (!isPreviewRun()) return { baseURL: localBaseUrl }
  return { baseURL: previewBaseUrl(), extraHTTPHeaders: await previewExtraHeaders() }
}
