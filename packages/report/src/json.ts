/**
 * @module @exposcope/report/json
 * What: Serializes redacted `audit.json` and writes all report outputs (HTML, JSON, SARIF, Markdown).
 * Why: Guarantees `X-Environment-Key` and API keys never appear in any persisted artifact (Phase 9.5).
 * Flagsmith source: Outputs versioned schema `1.0.0` documented in `docs/schema/audit.schema.json`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { redactKnownSecrets, type AuditRunOutput } from '@exposcope/core';

export function serializeAuditJson(run: AuditRunOutput, secrets: string[] = []): string {
  const raw = JSON.stringify(run, null, 2);
  return redactKnownSecrets(raw, secrets);
}

export function writeOutputFile(filePath: string, content: string, secrets: string[] = []): string {
  const sanitized = redactKnownSecrets(content, secrets);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, sanitized, 'utf8');
  return filePath;
}
