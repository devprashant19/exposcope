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

  it('masks header values by pattern alone, with no known secrets passed', () => {
    // Each pattern on its own: a test that also lists the value as a known secret cannot tell them apart.
    const env = redactKnownSecrets('curl -H "X-Environment-Key: ser.liveEnvKey42" https://api', []);
    expect(env).not.toContain('ser.liveEnvKey42');
    expect(env).toContain('X-Environment-Key: [REDACTED]');
    const token = redactKnownSecrets('Authorization: Token persTok_9f8e7d6c', []);
    expect(token).not.toContain('persTok_9f8e7d6c');
    const apiKey = redactKnownSecrets('authorization=Api-Key orgKeyAbcdef', []);
    expect(apiKey).not.toContain('orgKeyAbcdef');
    const bearer = redactKnownSecrets("Authorization: 'Bearer abc.def.ghi123'", []);
    expect(bearer).not.toContain('abc.def.ghi123');
  });
});
