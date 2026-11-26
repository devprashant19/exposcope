/**
 * @module @exposcope/mcp
 * What: Read-only Model Context Protocol (MCP) server exposing `exposcope_list_runs`, `exposcope_get_audit`,
 *       `exposcope_explain_finding`, and `exposcope_run_audit`.
 * Why: Lets AI coding assistants query experiment integrity audits without allowing mutating Flagsmith writes.
 * Flagsmith source: Mirrors Flagsmith's official read/write boundary where mutations stay out of MCP.
 */

export const EXPOSCOPE_MCP_VERSION = '0.1.0';
