/**
 * @module @exposcope/mcp/test
 * What: End-to-end JSON-RPC tests over `@modelcontextprotocol/sdk` `InMemoryTransport` verifying all 4 read-only tools.
 * Why: Guarantees tool schemas, redaction, and absence of mutating Flagsmith/git tools.
 * Flagsmith source: Validates MCP contract and read-only enforcement.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { createExposcopeMcpServer } from '../src/index.js';
import type { AuditRunOutput } from '@exposcope/core';

function makeSampleAudit(runId: string): AuditRunOutput {
  return {
    schemaVersion: '1.0.0',
    runId,
    generatedAt: '2026-11-26T00:00:00.000Z',
    flagsmithApiUrl: 'http://localhost:8000/api/v1/',
    appBaseUrl: 'http://localhost:5173',
    overallScore: 64,
    coExposureFindings: [],
    cliCallsCount: 12,
    experiments: [
      {
        schemaVersion: '1.0.0',
        runId,
        timestamp: '2026-11-26T00:00:00.000Z',
        experimentId: 2,
        experimentName: 'Free shipping banner',
        feature: 'free_shipping_banner',
        score: 64,
        scoreBreakdown: [{ code: 'XS-01', weight: 0.6, rate: 0.6, penalty: 36 }],
        findings: [
          {
            code: 'XS-01',
            title: 'Diluted Exposure',
            severity: 'high',
            feature: 'free_shipping_banner',
            affectedSessions: ['s1'],
            applicableSessions: 2,
            rate: 0.6,
            evidence: { sessions: ['s1'] },
            explanation: '60% diluted; key SECRET_ENV_KEY_123 should be redacted.',
            fixHint: 'CM-1',
          },
        ],
        dilution: { banner: 0.6 },
        thresholdsUsed: {
          visibleRatio: 0.5,
          visibleMs: 500,
          flickerMs: 100,
          failBelowScore: 80,
          profileWeights: { 'no-scroll': 0.4, half: 0.4, full: 0.2 },
        },
      },
    ],
  };
}

describe('@exposcope/mcp read-only server', () => {
  it('registers only read-only tools and handles list/get/explain/run over JSON-RPC', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-mcp-'));
    const runDir = path.join(tmpDir, 'runs', 'run-demo');
    fs.mkdirSync(runDir, { recursive: true });
    fs.writeFileSync(
      path.join(runDir, 'audit.json'),
      JSON.stringify(makeSampleAudit('run-demo')),
      'utf8',
    );

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = createExposcopeMcpServer({
      runsDir: path.join(tmpDir, 'runs'),
      secrets: ['SECRET_ENV_KEY_123'],
      runAuditFn: async ({ runId }) => makeSampleAudit(runId ?? 'run-triggered'),
    });
    const client = new Client({ name: 'test-client', version: '0.1.0' });

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual([
      'exposcope_explain_finding',
      'exposcope_get_audit',
      'exposcope_list_runs',
      'exposcope_run_audit',
    ]);
    expect(
      names.some((n) => n.includes('restart') || n.includes('start') || n.includes('fix')),
    ).toBe(false);

    const listRes = await client.callTool({ name: 'exposcope_list_runs', arguments: { limit: 5 } });
    const listText = (listRes.content[0] as { text: string }).text;
    expect(JSON.parse(listText).runs[0].runId).toBe('run-demo');

    const getRes = await client.callTool({
      name: 'exposcope_get_audit',
      arguments: { runId: 'run-demo' },
    });
    const getText = (getRes.content[0] as { text: string }).text;
    expect(getText).not.toContain('SECRET_ENV_KEY_123');
    expect(getText).toContain('[REDACTED]');

    const expRes = await client.callTool({
      name: 'exposcope_explain_finding',
      arguments: { code: 'XS-01' },
    });
    expect((expRes.content[0] as { text: string }).text).toContain('Delta_measured = (1 - d)');

    const runRes = await client.callTool({
      name: 'exposcope_run_audit',
      arguments: { runId: 'run-triggered' },
    });
    expect(JSON.parse((runRes.content[0] as { text: string }).text).runId).toBe('run-triggered');

    await client.close();
    await server.close();
  });
});
