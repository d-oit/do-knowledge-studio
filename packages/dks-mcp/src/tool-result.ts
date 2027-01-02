/**
 * Shared tool-result layer for the MCP adapter.
 *
 * The SDK's call result is the only transport shape; `ok`/`fail` are the only
 * two ways a handler answers, and {@link validated} is the single place tool
 * arguments pass through Zod before a handler sees them. Split from
 * `tool-definitions.ts` so the bridge proposal tools (#1466) can reuse the
 * layer without a circular import.
 */

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { LibraryIndex } from 'dks-core'
import { z } from 'zod'

/** Tool result envelope: SDK call result with text content. */
export type ToolResult = CallToolResult

/** Unhandled-handler guard message (never exposes stack traces). */
const INTERNAL_ERROR = 'Internal tool error.'

/** Serializes a payload as a successful text result. */
export const ok = (payload: unknown): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
})

/** Serializes a failure as an error text result. */
export const fail = (message: string): ToolResult => ({
  content: [{ type: 'text', text: message }],
  isError: true,
})

/**
 * Bundle provenance a handler may add to its result.
 *
 * Structural (not the bridge's `ProposalSource`) so the shared layer never
 * imports the proposal tools, which import it.
 */
export interface ToolSource {
  /** Declared `okf_version` of the served bundle, when the CLI loaded one. */
  okfVersion?: string
}

/** Handler type: unknown args in, tool result out. */
export type ToolHandler = (
  args: unknown,
  index: LibraryIndex,
  source?: ToolSource,
) => ToolResult

/** Runs `fn` with Zod-validated args, mapping failures to error results. */
export const validated = <T>(
  schema: z.ZodType<T>,
  args: unknown,
  index: LibraryIndex,
  fn: (parsed: T, idx: LibraryIndex) => ToolResult,
): ToolResult => {
  const parsed = schema.safeParse(args)
  if (!parsed.success) {
    return fail(`Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
  }
  try {
    return fn(parsed.data, index)
  } catch (err) {
    // Logged to stderr (stdio transport owns stdout) so a failure is
    // diagnosable without leaking internals into the tool result.
    console.error(`dks-mcp: tool handler failed: ${err instanceof Error ? err.message : 'unknown error'}`)
    return fail(INTERNAL_ERROR)
  }
}

