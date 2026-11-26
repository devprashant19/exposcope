import { describe, expect, it } from 'vitest';
import { redactHeaders, redactKnownSecrets, redactSecret } from '../src/redact.js';

describe('secret redaction', () => {
  it('redacts X-Environment-Key and Authorization headers case-insensitively', () => {
    const clean = redactHeaders({
      'Content-Type': 'application/json',
      'X-Environment-Key': 'ser.superSecretKey123',
      Authorization: 'Api-Key orgSecretAbc',
    });
    expect(clean['Content-Type']).toBe('application/json');
    expect(clean['X-Environment-Key']).toBe('[REDACTED]');
    expect(clean['Authorization']).toBe('[REDACTED]');
  });

  it('strips known secrets and header patterns from serialized output', () => {
    const raw = 'Request failed with X-Environment-Key: env_live_987654 and token mySecretToken999';
    const clean = redactKnownSecrets(raw, ['env_live_987654', 'mySecretToken999']);
    expect(clean).not.toContain('env_live_987654');
    expect(clean).not.toContain('mySecretToken999');
    expect(redactSecret('abcdef123456')).toBe('abcd...[REDACTED]');
  });
});
