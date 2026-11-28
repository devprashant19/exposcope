import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyCm1ExposureOnView,
  applyCm2ReadWithExposure,
  applyCm3ServerSourceGate,
  applyCm4FlickerGuard,
  applyCm5IdentityUnify,
  applyCm6FlushOnExit,
  applyCm7EventNameConstants,
  applyCm8AddSeenTracking,
  approve,
  locateFlagsmithSites,
  verifyNumericFidelity,
} from '../src/index.js';
import type { ExperimentAudit } from '@exposcope/core';

describe('Phase 5 deterministic codemods (CM-1..CM-8, >=3 fixtures + no-ops)', () => {
  it('CM-1 replaces eager getExperimentFlag / useExperiment and leaves clean code alone', () => {
    const in1 = `import flagsmith from '@flagsmith/flagsmith';\nfunction Banner() {\n  const flag = flagsmith.getExperimentFlag('free_shipping_banner');\n  return <div data-flag="free_shipping_banner" />;\n}`;
    const r1 = applyCm1ExposureOnView({ code: in1, feature: 'free_shipping_banner' });
    expect(r1.changed).toBe(true);
    expect(r1.code).toContain('useExposureOnView');
    expect(r1.code).not.toContain('getExperimentFlag');
    // Changed expectation: CM-1 now declares the ref it passes (previously `exposureRef` was undeclared and the
    // file did not compile) and anchors on an <ExposureSlot> rendered in every arm (SRM-safe).
    expect(r1.code).toContain('const exposureRef = useRef<HTMLElement | null>(null);');
    expect(r1.code).toContain(
      '<ExposureSlot feature="free_shipping_banner" anchorRef={exposureRef}>',
    );

    const in2 = `function Hero() {\n  const f = useExperiment('free_shipping_banner');\n  return <div />;\n}`;
    const r2 = applyCm1ExposureOnView({ code: in2, feature: 'free_shipping_banner' });
    expect(r2.changed).toBe(true);
    expect(r2.code).toContain('useExposureOnView');
    // Changed expectation: nothing in this JSX carries the variant, so instead of guessing an anchor CM-1 leaves the
    // exact manual-step marker (and flags that `flagsmith` is not in scope in this file).
    expect(r2.code).toContain(
      '// EXPOSCOPE: attach exposureRef to an element rendered in every arm (control included)',
    );
    expect(r2.manualSteps?.length).toBe(2);

    const noop = `import { useExposureOnView } from '../exposcope/useExposureOnView';\nfunction Banner() {\n  useExposureOnView(flagsmith, 'free_shipping_banner', ref);\n}`;
    expect(applyCm1ExposureOnView({ code: noop, feature: 'free_shipping_banner' }).changed).toBe(
      false,
    );
  });

  it('CM-2 replaces exposure-less getValue / hasFeature and no-ops when absent', () => {
    const in1 = `const v = flagsmith.getValue('free_shipping_banner');`;
    const r1 = applyCm2ReadWithExposure({ code: in1, feature: 'free_shipping_banner' });
    expect(r1.changed).toBe(true);
    expect(r1.code).toContain('getAllFlags');
    // Changed expectation: a module-level read has no component to host the hook, so CM-2 now marks it as a manual
    // step instead of importing useExposureOnView without ever calling it.
    expect(r1.manualSteps?.[0]).toMatch(/move this flag read into the React component/);

    const in2 = `const ok = flagsmith.hasFeature('free_shipping_banner');`;
    const r2 = applyCm2ReadWithExposure({ code: in2, feature: 'free_shipping_banner' });
    expect(r2.changed).toBe(true);
    expect(r2.code).toContain('enabled');

    const noop = `const v = flagsmith.getValue('other_flag');`;
    expect(applyCm2ReadWithExposure({ code: noop, feature: 'free_shipping_banner' }).changed).toBe(
      false,
    );
  });

  it('CM-3 gates unguarded exposure calls on SERVER loadingState', () => {
    const in1 = `function C() {\n  flagsmith.getExperimentFlag('checkout_cta_copy');\n}`;
    const r1 = applyCm3ServerSourceGate({ code: in1 });
    expect(r1.changed).toBe(true);
    expect(r1.code).toContain("loadingState?.source === 'SERVER'");

    const in2 = `function C() {\n  flagsmith.trackExposureEvent('checkout_cta_copy', { value: 'urgent' });\n}`;
    expect(applyCm3ServerSourceGate({ code: in2 }).changed).toBe(true);

    const noop = `if (flagsmith.loadingState?.source === 'SERVER') { flagsmith.getExperimentFlag('checkout_cta_copy'); }`;
    expect(applyCm3ServerSourceGate({ code: noop }).changed).toBe(false);
  });

  it('CM-4 inserts neutral loading placeholder guard and no-ops if present', () => {
    const in1 = `function Cta() {\n  return <button data-flag="checkout_cta_copy">Place order</button>;\n}`;
    const r1 = applyCm4FlickerGuard({ code: in1 });
    expect(r1.changed).toBe(true);
    expect(r1.code).toContain('loadingState?.isLoading');
    expect(r1.code).toContain('cta-skeleton');

    const in2 = `const Btn = () => {\n  return <div data-flag="free_shipping_banner">Banner</div>;\n};`;
    expect(applyCm4FlickerGuard({ code: in2 }).changed).toBe(true);

    const noop = `function Cta() {\n  if (flagsmith.loadingState?.isLoading) return <div className="cta-skeleton" />;\n  return <button data-flag="checkout_cta_copy">Go</button>;\n}`;
    expect(applyCm4FlickerGuard({ code: noop }).changed).toBe(false);
  });

  it('CM-5 removes explicit identifier overrides from trackEvent and preserves clean calls', () => {
    const in1 = `flagsmith.trackEvent('checkout_completed', { identifier: email });`;
    const r1 = applyCm5IdentityUnify({ code: in1 });
    expect(r1.changed).toBe(true);
    expect(r1.code).toBe(`flagsmith.trackEvent('checkout_completed');`);

    const in2 = `flagsmith.trackEvent('checkout_completed', { identifier: user.id, metadata: { plan: 'pro' } });`;
    const r2 = applyCm5IdentityUnify({ code: in2 });
    expect(r2.changed).toBe(true);
    expect(r2.code).not.toContain('identifier');
    expect(r2.code).toContain('metadata');

    const noop = `flagsmith.trackEvent('checkout_completed', { metadata: { step: 2 } });`;
    expect(applyCm5IdentityUnify({ code: noop }).changed).toBe(false);
  });

  it('CM-6 attaches pagehide + visibilitychange flushEvents, keepalive fetch, and lowers flushInterval', () => {
    const in1 = `flagsmith.init({ environmentID: 'k', enableEvents: true, eventProcessorConfig: { eventsApiUrl: 'http://localhost:8000/api/', flushInterval: 10000 } });`;
    const r1 = applyCm6FlushOnExit({ code: in1 });
    expect(r1.changed).toBe(true);
    expect(r1.code).toContain('pagehide');
    expect(r1.code).toContain('visibilitychange');
    expect(r1.code).toContain('keepalive: true');
    expect(r1.code).toContain('flushInterval: 2000');

    const in2 = `flagsmith.init({ environmentID: 'k', enableEvents: true });`;
    expect(applyCm6FlushOnExit({ code: in2 }).changed).toBe(true);

    expect(applyCm6FlushOnExit({ code: r1.code }).changed).toBe(false);
  });

  it('CM-7 replaces mismatched event names with canonical EXPOSCOPE_EVENTS constants', () => {
    const in1 = `flagsmith.trackEvent('Checkout_Completed');`;
    const r1 = applyCm7EventNameConstants({ code: in1, metricNames: ['checkout_completed'] });
    expect(r1.changed).toBe(true);
    expect(r1.code).toContain('EXPOSCOPE_EVENTS.CHECKOUT_COMPLETED');

    const in2 = `flagsmith.trackEvent('CHECKOUT_ERROR', { value: '1' });`;
    const r2 = applyCm7EventNameConstants({ code: in2, metricNames: ['checkout_error'] });
    expect(r2.changed).toBe(true);
    expect(r2.code).toContain('EXPOSCOPE_EVENTS.CHECKOUT_ERROR');

    const noop = `flagsmith.trackEvent('checkout_completed');`;
    expect(
      applyCm7EventNameConstants({ code: noop, metricNames: ['checkout_completed'] }).changed,
    ).toBe(false);
  });

  it('CM-8 augments useExposureOnView with Seen tracking', () => {
    const in1 = `useExposureOnView(flagsmith, 'free_shipping_banner', ref);`;
    const r1 = applyCm8AddSeenTracking({ code: in1 });
    expect(r1.changed).toBe(true);
    expect(r1.code).toContain('withSeen: true');
    // Changed expectation: CM-8 now imports the hook it augments and marks the undeclared `ref` (module level, so it
    // cannot declare a useRef there) instead of emitting code that does not compile.
    expect(r1.code).toContain(
      "import { useExposureOnView } from '../exposcope/useExposureOnView';",
    );
    expect(r1.manualSteps).toHaveLength(1);
    expect(applyCm8AddSeenTracking({ code: r1.code }).changed).toBe(false);
  });
});

describe('Phase 5 approval gate, audit log, locator, and LLM fidelity', () => {
  it('refuses unapproved or CI-mode writes and records every decision to audit.log', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'exposcope-audit-'));
    const logPath = path.join(tmp, 'audit.log');

    const ciDenied = await approve({
      kind: 'open-pr',
      title: 'Open PR',
      preview: 'diff',
      risk: 'low',
      confirm: 'type-yes',
      ciMode: true,
      nonInteractiveYes: true,
      auditLogPath: logPath,
    });
    expect(ciDenied.approved).toBe(false);

    const wrongTyped = await approve({
      kind: 'flagsmith-write',
      title: 'Start experiment',
      preview: 'POST .../start/',
      risk: 'locks flag',
      confirm: 'type-name',
      expectedName: 'free_shipping_banner',
      auditLogPath: logPath,
      promptFn: async () => 'wrong_name',
    });
    expect(wrongTyped.approved).toBe(false);

    const exactTyped = await approve({
      kind: 'flagsmith-write',
      title: 'Start experiment',
      preview: 'POST .../start/',
      risk: 'locks flag',
      confirm: 'type-name',
      expectedName: 'free_shipping_banner',
      auditLogPath: logPath,
      promptFn: async () => 'free_shipping_banner',
    });
    expect(exactTyped.approved).toBe(true);

    const logLines = fs.readFileSync(logPath, 'utf8').trim().split('\n');
    expect(logLines).toHaveLength(3);
  });

  it('defaults to No in a non-interactive terminal without --yes', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'exposcope-audit-'));
    const wasTty = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    try {
      const decision = await approve({
        kind: 'open-pr',
        title: 'Open PR',
        preview: 'diff',
        risk: 'low',
        confirm: 'type-yes',
        auditLogPath: path.join(tmp, 'audit.log'),
      });
      expect(decision.approved).toBe(false);
      expect(decision.reason).toMatch(/default answer is No/);
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', { value: wasTty, configurable: true });
    }
  });

  it('masks secrets in the approval preview it prints and in the audit log', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'exposcope-audit-'));
    const secret = 'ser.previewSecret123';
    const printed: string[] = [];
    const log = console.log;
    const wasTty = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    console.log = (...a: unknown[]) => void printed.push(a.join(' '));
    try {
      const decision = await approve({
        kind: 'flagsmith-write',
        title: 'Start experiment',
        preview: `POST /start/ with X-Environment-Key: ${secret}`,
        risk: 'locks flag',
        confirm: 'type-yes',
        nonInteractiveYes: true,
        secrets: [secret],
        auditLogPath: path.join(tmp, 'audit.log'),
      });
      expect(decision.approved).toBe(true);
    } finally {
      console.log = log;
      Object.defineProperty(process.stdin, 'isTTY', { value: wasTty, configurable: true });
    }
    expect(printed.join('\n')).toContain('POST /start/');
    expect(printed.join('\n')).not.toContain(secret);
    expect(fs.readFileSync(path.join(tmp, 'audit.log'), 'utf8')).not.toContain(secret);
  });

  it('locates Flagsmith SDK sites and JSX markers inside Brewbox', async () => {
    const brewboxDir = path.resolve(__dirname, '..', '..', '..', 'apps', 'brewbox', 'src');
    const hints = await locateFlagsmithSites(brewboxDir);
    expect(
      hints.some((h) => h.kind === 'getExperimentFlag' && h.feature === 'free_shipping_banner'),
    ).toBe(true);
    expect(hints.some((h) => h.kind === 'getValue' && h.feature === 'free_shipping_banner')).toBe(
      true,
    );
    expect(hints.some((h) => h.kind === 'jsxMarker' && h.feature === 'checkout_cta_copy')).toBe(
      true,
    );
    expect(hints.some((h) => h.kind === 'init')).toBe(true);
  });

  it('rejects LLM explainer prose that invents numbers not in audit.json', () => {
    const audit: ExperimentAudit = {
      schemaVersion: '1.0.0',
      runId: 'r1',
      timestamp: '2026-11-26T00:00:00Z',
      experimentId: 2,
      experimentName: 'Banner',
      feature: 'free_shipping_banner',
      score: 34,
      scoreBreakdown: [],
      findings: [],
      dilution: { banner: 0.58 },
      thresholdsUsed: {
        visibleRatio: 0.5,
        visibleMs: 500,
        flickerMs: 100,
        failBelowScore: 80,
        profileWeights: {},
      },
    };
    expect(verifyNumericFidelity('Score is 34 and dilution is 58%.', audit)).toBe(true);
    expect(verifyNumericFidelity('Score is 34 and lift is 99.4%.', audit)).toBe(false);
  });
});
