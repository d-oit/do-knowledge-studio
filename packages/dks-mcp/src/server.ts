/**
 * MCP server factory: wires tool definitions and Zod-validated handlers to
 * the low-level Server over stdio. Pure factory (no process I/O) so the
 * contract test can drive it over InMemoryTransport.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { LibraryIndex } from 'dks-core'
import { callTool, toolDefinitions, type ProposalSource } from './tool-definitions.js'

/** Server name advertised during MCP initialization. */
const SERVER_NAME = 'dks-mcp'
/** Server version (mirrors the package version; pinned by server.test.ts). */
export const SERVER_VERSION = '0.1.0'

/**
 * Creates a read-only MCP server over the given index.
 * @param index - Loaded library index backing every tool.
 * @param source - Bundle provenance recorded on proposal envelopes (#1466).
 * @returns The configured server (unconnected).
 */
export const createServer = (index: LibraryIndex, source?: ProposalSource): Server => {
  const server = new Server(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { capabilities: { tools: {} } },
  )
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: toolDefinitions }))
  server.setRequestHandler(CallToolRequestSchema, (request) =>
    callTool(request.params.name, request.params.arguments, index, source),
  )
  return server
}

/**
 * Connects a server to stdio and blocks until the client disconnects.
 * @param server - Server built by createServer.
 */
export const serveStdio = async (server: Server): Promise<void> => {
  await server.connect(new StdioServerTransport())
}
