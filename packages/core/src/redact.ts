/**
 * @module @exposcope/core/redact
 * What: Redacts Flagsmith environment keys, API keys, and Authorization headers from captured requests and outputs.
 * Why: Prevents secret leaks in timelines, HTML reports, JSON outputs, SARIF, and logs (risk R-12, Phase 9.5).
 * Flagsmith source: JS SDK sends `X-Environment-Key` on `POST /api/v1/events` (`event-processor.ts`);
 *                   REST API uses `Authorization: Api-Key ...` or `Authorization: Token ...`.
 */

const SECRET_HEADER_NAMES = new Set([
  'x-environment-key',
  'authorization',
  'x-api-key',
  'cookie',
  'set-cookie',
]);

export function redactSecret(secret: string): string {
  if (!secret || secret.length <= 8) return '[REDACTED]';
  return `${secret.slice(0, 4)}...[REDACTED]`;
}

export function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (SECRET_HEADER_NAMES.has(k.toLowerCase())) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function redactKnownSecrets(text: string, secrets: string[]): string {
  let result = text;
  for (const secret of secrets) {
    if (secret && secret.length >= 6) {
      result = result.split(secret).join('[REDACTED]');
    }
  }
  result = result.replace(
    /(X-Environment-Key\s*[:=]\s*["']?)([A-Za-z0-9._-]{6,})/gi,
    '$1[REDACTED]',
  );
  result = result.replace(
    /(Authorization\s*[:=]\s*["']?(?:Api-Key|Token|Bearer)\s+)([A-Za-z0-9._-]{6,})/gi,
    '$1[REDACTED]',
  );
  return result;
}
