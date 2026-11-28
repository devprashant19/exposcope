/**
 * @module @exposcope/report/test/checks
 * What: Tests for the screenshot-review fixes and the check views in the static HTML report:
 *       inline code instead of literal backticks, weighted-vs-raw labelling in "What this means",
 *       the corrected effect shown as a range, the per-variant exposure funnel + seen-rate gap,
 *       the SRM-vs-integrity contrast, measured-vs-threshold lines and the screencast filmstrip.
 * Why: These are the numbers judges read; each must be labelled and mutually consistent.
 * Flagsmith source: fixtures mirror `audit.json` / `sessions.ndjson`.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AuditRunOutput, ExperimentAudit, Session } from '@exposcope/core';
import {
  correctedEffectView,
  deterministicWhatThisMeans,
  exposureFunnel,
  filmstripFor,
  generateHtmlReport,
  measuredVsThreshold,
  renderInlineCode,
  seenRateGap,
  srmContrast,
} from '../src/index.js';

function exp(overrides: Partial<ExperimentAudit> = {}): ExperimentAudit {
  return {
    schemaVersion: '1.0.0',
    runId: 'r',
    timestamp: 't',
    experimentId: 2,
    experimentName: 'Free shipping banner',
    feature: 'free_shipping_banner',
    score: 57,
    scoreBreakdown: [{ code: 'XS-01', weight: 0.6, rate: 0.714, penalty: 42.8 }],
    findings: [
      {
        code: 'XS-01',
        title: 'Diluted exposure',
        severity: 'high',
        feature: 'free_shipping_banner',
        affectedSessions: ['s-ns'],
        applicableSessions: 2,
        rate: 0.5,
        evidence: {},
        explanation:
          '50% of exposed sessions recorded `$flag_exposure` without the `free_shipping_banner` element visible.',
        fixHint: 'CM-1',
      },
    ],
    dilution: { control: 0.667, banner: 0.8 },
    correctedEffect: {
      metricName: 'm',
      measuredLift: 0.21,
      ciLow: -0.01,
      ciHigh: 0.43,
      dilutionRate: 0.8,
      correctedLift: 1.05,
      assumptions: ['Unexposed users behave like control.'],
      disclaimer: 'Approximation only.',
    },
    srm: {
      observed: { control: 1781, banner: 1793 },
      expectedShares: { control: 0.5, banner: 0.5 },
      pValue: 0.84,
      flagsmithSrmPValue: null,
      warning: 'w',
    },
    crossCheck: {
      crawlSentByVariant: { banner: 2 },
      flagsmithCountedByVariant: { banner: 1793, control: 1781 },
    },
    metricSemantics: [
      {
        metricName: 'Checkout',
        eventName: 'checkout_completed',
        aggregation: 'occurrence',
        direction: 'up',
        note: 'n',
      },
    ],
    thresholdsUsed: {
      visibleRatio: 0.5,
      visibleMs: 500,
      flickerMs: 100,
      failBelowScore: 80,
      profileWeights: { 'no-scroll': 0.4, half: 0.4, full: 0.2 },
    },
    ...overrides,
  };
}

function sess(
  id: string,
  variant: string,
  opts: { exposed?: boolean; seen?: boolean; converted?: boolean; frames?: number[] } = {},
): Session {
  return {
    sessionId: id,
    runId: 'r',
    identity: { id: `xs-${id}`, feature: 'free_shipping_banner', expected: variant },
    profile: 'no-scroll',
    route: '/',
    flagsSource: 'server',
    flagsFetches: [],
    events: [
      ...(opts.exposed
        ? [
            {
              event: '$flag_exposure',
              feature_name: 'free_shipping_banner',
              identifier: 'x',
              value: variant,
              traits: null,
              metadata: null,
              timestamp: 1100,
              sentAt: 1200,
              phase: 'natural' as const,
              delivered: true,
            },
          ]
        : []),
      ...(opts.converted
        ? [
            {
              event: 'checkout_completed',
              feature_name: null,
              identifier: 'x',
              value: null,
              traits: null,
              metadata: null,
              timestamp: 3000,
              sentAt: 3100,
              phase: 'natural' as const,
              delivered: true,
            },
          ]
        : []),
    ],
    visibility: [
      {
        feature: 'free_shipping_banner',
        inViewMs: opts.seen ? 900 : 0,
        maxRatio: opts.seen ? 1 : 0,
        existsInDom: true,
        ...(opts.seen ? { firstQualifyingVisMs: 2000 } : {}),
      },
    ],
    frames: (opts.frames ?? []).map((t) => ({ t, path: `frames/${id}/${t}.png` })),
    console: [],
    startedAt: 1000,
    endedAt: 5000,
    navigationStartMs: 1000,
  };
}

describe('report check views', () => {
  it('renders inline code instead of literal backticks, escaping HTML first', () => {
    expect(renderInlineCode('sent `$flag_exposure` <b>')).toBe(
      'sent <code>$flag_exposure</code> &lt;b&gt;',
    );
  });

  it('labels weighted vs raw numbers and presents the corrected lift as a rough range', () => {
    const text = deterministicWhatThisMeans(exp());
    expect(text).toContain('About 80%');
    expect(text).toContain(
      'weighted to a typical traffic mix of 40% no-scroll, 40% half, 20% full',
    );
    expect(text).toContain('1 of 2 audited sessions (50%, raw crawl count)');
    expect(text).toContain('roughly +105%');
    expect(text).toContain('anywhere from −5% to +215%');
    expect(text).toContain('not tested for significance');
    const v = correctedEffectView(exp().correctedEffect!);
    expect(v.corrected).toBeCloseTo(1.05, 5);
    expect(v.low).toBeCloseTo(-0.05, 5);
    expect(v.ifLessDiluted).toBeCloseTo(0.7, 5);
    expect(
      correctedEffectView({ ...exp().correctedEffect!, dilutionRate: 0.99 }).corrected,
    ).toBeNull();
  });

  it('builds a per-variant exposure funnel and seen-rate gap', () => {
    const sessions = [
      sess('a', 'banner', { exposed: true, seen: true, converted: true }),
      sess('b', 'banner', { exposed: true }),
      sess('c', 'control', { exposed: true, seen: true }),
      sess('d', 'control', {}),
    ];
    const f = exposureFunnel(exp(), sessions);
    expect(f.map((r) => r.variant)).toEqual(['control', 'banner']);
    const banner = f[1]!;
    expect(banner.stages.map((s) => s.count)).toEqual([2, 2, 2, 1, 1]);
    expect(banner.flagsmithCounted).toBe(1793);
    expect(banner.seenRate).toBe(0.5);
    expect(f[0]!.seenRate).toBe(1);
    expect(seenRateGap(exp(), f)).toEqual({ gap: 0.5, source: 'crawl' });
    const withSeenMetric = exp({
      seenComparison: {
        metricName: 's',
        eventName: 'seen_x',
        perVariantSeenRate: {},
        crawlPredictedSeenRate: {},
        differentialDilutionGap: 0.12,
      },
    });
    expect(seenRateGap(withSeenMetric, f)).toEqual({ gap: 0.12, source: 'flagsmith-seen-metric' });
  });

  it('flags "SRM passes but exposure is broken"', () => {
    const c = srmContrast(exp());
    expect(c.balanced).toBe(true);
    expect(c.hiddenByBalance).toBe(true);
    expect(c.caption).toContain('Both arms are diluted equally');
    expect(srmContrast(exp({ srm: { ...exp().srm!, pValue: 0.001 } })).balanced).toBe(false);
  });

  it('states the measured value against its threshold and builds a filmstrip', () => {
    expect(measuredVsThreshold(exp().findings[0]!, exp())).toBe(
      'Measured 50% (1/2) of exposed sessions never visible ≥50% for ≥500 ms · fails above 0%',
    );
    const strip = filmstripFor(
      exp().findings[0]!,
      [
        sess('s-ns', 'banner', {
          exposed: true,
          frames: [100, 400, 900, 1500, 2100, 2600, 3200, 3900],
        }),
      ],
      6,
    )!;
    expect(strip.frames).toHaveLength(6);
    expect(strip.frames[0]!.t).toBe(100);
    expect(strip.frames[5]!.t).toBe(3900);
    expect(strip.caption).toBe('t=0.1 s $flag_exposure sent · free_shipping_banner never visible');
  });

  it('writes the contrast panel, funnel, check lines and no literal backticks into the HTML report', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-report-checks-'));
    const run: AuditRunOutput = {
      schemaVersion: '1.0.0',
      runId: 'r',
      generatedAt: 't',
      flagsmithApiUrl: 'http://localhost:8000/api/v1/',
      appBaseUrl: 'http://localhost:5173',
      experiments: [exp()],
      overallScore: 57,
      coExposureFindings: [],
      cliCallsCount: 1,
    };
    const html = fs.readFileSync(
      generateHtmlReport({
        run,
        sessions: [sess('s-ns', 'banner', { exposed: true })],
        runDir: tmp,
      }),
      'utf8',
    );
    expect(html).toContain('Split check');
    expect(html).toContain('Both arms are diluted equally');
    expect(html).toContain('Exposure Funnel per Variant');
    expect(html).toContain('Seen-rate gap between arms');
    expect(html).toContain('Why Flagsmith miscounts it');
    expect(html).toContain('fails above 0%');
    expect(html).toContain('Estimate · not significance-tested');
    expect(html).toContain('<code>$flag_exposure</code>');
    const summary = /<div class="summary-box">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '';
    expect(summary).not.toContain('`');
  });
});
