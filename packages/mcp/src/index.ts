#!/usr/bin/env node
/**
 * @module @exposcope/mcp
 * What: Public entrypoint and stdio launcher for the read-only Exposcope MCP server.
 * Why: Allows editors/agents (Claude Code, Cursor, etc.) to launch `exposcope-mcp` over stdio safely.
 * Flagsmith source: Strictly read-only companion to Flagsmith evaluation and audit state.
 */

import { pathToFileURL } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createExposcopeMcpServer, type McpServerOptions } from './server.js';

export const EXPOSCOPE_MCP_VERSION = '0.1.0';
export * from './server.js';

export async function startMcpStdioServer(opts: McpServerOptions = {}): Promise<void> {
  const server = createExposcopeMcpServer(opts);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  startMcpStdioServer().catch((err) => {
    console.error('exposcope-mcp fatal error:', err);
    process.exit(1);
  });
}
