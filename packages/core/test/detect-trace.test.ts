/**
 * Tests for the SDK-call-tracer evidence path of XS-02 / XS-03 / XS-07 and the precision regression found in the
 * bug-lab (B3 produced extra XS-02 + XS-07; B4/B9 produced extra XS-03). Each detector gets >= 3 positive and
 * >= 3 negative fixtures, plus an end-to-end "B3 shape" case that must yield XS-03 only.
 */
import { describe, expect, it } from 'vitest';
import { xs02Missing } from '../src/detect/xs02-missing.js';
import { xs03Cache } from '../src/detect/xs03-cache.js';
import { xs07LostExit } from '../src/detect/xs07-lost-exit.js';
import { xs10Blocked } from '../src/detect/xs10-blocked.js';
import { diagnoseRun } from '../src/detect/index.js';
import type {
  CapturedEvent,
  ExperimentContext,
  SdkCallRecord,
  Session,
  Thresholds,
} from '../src/model.js';

const F = 'checkout_cta_copy';
const EXP: ExperimentContext = {
  experimentId: 2,
  experimentName: 'Checkout CTA',
  feature: F,
  status: 'running',
  variants: ['control', 'urgent'],
  expectedWeights: { control: 50, urgent: 50 },
  metrics: [
    {
      id: 1,
      name: 'Checkout Completed',
      eventName: 'checkout_completed',
      aggregation: 'occurrence',
      direction: 'up',
    },
  ],
  route: '/checkout',
};
const T: Thresholds = {
  visibleRatio: 0.5,
  visibleMs: 500,
  flickerMs: 100,
  failBelowScore: 80,
  profileWeights: { 'no-scroll': 0.4, half: 0.4, full: 0.2 },
};

const call = (
  method: SdkCallRecord['method'],
  source: string,
  t = 50,
  feature = F,
): SdkCallRecord => ({ t, method, feature, source });
const exposure = (phase: 'natural' | 'flush' = 'natural', delivered = true): CapturedEvent => ({
  event: '$flag_exposure',
  feature_name: F,
  identifier: 'xs-r1-1',
  value: 'urgent',
  traits: null,
  metadata: null,
  timestamp: 1200,
  sentAt: 1300,
  phase,
  delivered,
});

function session(id: string, o: Partial<Session> = {}): Session {
  return {
    sessionId: id,
    runId: 'r1',
    identity: { id: `xs-r1-${id}`, feature: F, expected: 'urgent', enrolled: true },
    profile: 'half',
    route: '/checkout',
    flagsSource: 'server',
    flagsFetches: [
      {
        t: 300,
        url: '',
        status: 200,
        source: 'server',
        flags: {
          [F]: {
            enabled: true,
            value: 'urgent',
            variant: 'urgent',
            experiment: { id: 2, inExperiment: true },
          },
        },
      } as never,
    ],
    events: [],
    visibility: [
      {
        feature: F,
        variant: 'urgent',
        firstPaint: 350,
        inViewMs: 1500,
        maxRatio: 1,
        existsInDom: true,
        firstQualifyingVisMs: 900,
      },
    ],
    frames: [],
    console: [],
    startedAt: 0,
    endedAt: 6000,
    navigationStartMs: 0,
    sdkTrace: { attached: true, calls: [] },
    ...o,
  };
}

describe('XS-03 with SDK call trace', () => {
  it('positive: early getExperimentFlag at NONE / DEFAULT_FLAGS / CACHE with no exposure', () => {
    const s = ['NONE', 'DEFAULT_FLAGS', 'CACHE'].map((src, i) =>
      session(`p${i}`, { sdkTrace: { attached: true, calls: [call('getExperimentFlag', src)] } }),
    );
    const f = xs03Cache.evaluate(s, EXP, T);
    expect(f?.affectedSessions).toEqual(['p0', 'p1', 'p2']);
    expect(f?.explanation).toContain('SDK call trace');
  });

  it('negative: SERVER call, late-but-recorded exposure, or never called at all', () => {
    const serverCall = session('n1', {
      sdkTrace: { attached: true, calls: [call('getExperimentFlag', 'SERVER')] },
      events: [exposure()],
    });
    const lateRecorded = session('n2', {
      sdkTrace: {
        attached: true,
        calls: [call('getExperimentFlag', 'CACHE'), call('getExperimentFlag', 'SERVER', 3000)],
      },
      events: [exposure()],
    });
    const neverCalled = session('n3', {
      sdkTrace: { attached: true, calls: [call('getValue', 'SERVER')] },
    });
    expect(xs03Cache.evaluate([serverCall, lateRecorded, neverCalled], EXP, T)).toBeNull();
  });
});

describe('XS-02 with SDK call trace', () => {
  it('positive: visible, enrolled, read via getValue/hasFeature or not read through the SDK at all', () => {
    const viaGetValue = session('p1', {
      sdkTrace: { attached: true, calls: [call('getValue', 'SERVER')] },
    });
    const viaHasFeature = session('p2', {
      sdkTrace: { attached: true, calls: [call('hasFeature', 'SERVER')] },
    });
    const noCalls = session('p3');
    const f = xs02Missing.evaluate([viaGetValue, viaHasFeature, noCalls], EXP, T);
    expect(f?.affectedSessions).toEqual(['p1', 'p2', 'p3']);
    expect(f?.explanation).toMatch(/getValue|hasFeature/);
  });

  it('negative: early-call sessions belong to XS-03; exposed sessions; not enrolled', () => {
    const earlyOnly = session('n1', {
      sdkTrace: { attached: true, calls: [call('getExperimentFlag', 'NONE')] },
    });
    const exposed = session('n2', {
      sdkTrace: { attached: true, calls: [call('getExperimentFlag', 'SERVER')] },
      events: [exposure()],
    });
    const notEnrolled = session('n3', {
      flagsFetches: [
        {
          t: 300,
          url: '',
          status: 200,
          source: 'server',
          flags: {
            [F]: {
              enabled: true,
              value: 'urgent',
              variant: 'urgent',
              experiment: { id: 2, inExperiment: false },
            },
          },
        } as never,
      ],
    });
    expect(xs02Missing.evaluate([earlyOnly, exposed, notEnrolled], EXP, T)).toBeNull();
  });
});

describe('XS-07 generation guard', () => {
  const bounce = (id: string, o: Partial<Session> = {}) =>
    session(id, { profile: 'bounce-3s', ...o });

  it('positive: queued exposure (trace shows trackExposureEvent) never delivered, or variant exposes elsewhere', () => {
    const queued1 = bounce('p1', {
      sdkTrace: {
        attached: true,
        calls: [call('getExperimentFlag', 'SERVER'), call('trackExposureEvent', 'SERVER')],
      },
    });
    const queued2 = bounce('p2', {
      sdkTrace: { attached: true, calls: [call('trackExposureEvent', 'SERVER')] },
    });
    const untracedButCapable = bounce('p3', { sdkTrace: undefined });
    const capable = session('cap', { events: [exposure()] });
    const f = xs07LostExit.evaluate([queued1, queued2, untracedButCapable, capable], EXP, T);
    expect(f?.affectedSessions).toEqual(expect.arrayContaining(['p1', 'p2', 'p3']));
  });

  it('negative: nothing generated anywhere (B3 shape), only early skipped calls, or delivered before exit', () => {
    const neverGenerated = bounce('n1');
    const earlySkipped = bounce('n2', {
      sdkTrace: { attached: true, calls: [call('getExperimentFlag', 'NONE')] },
    });
    const delivered = bounce('n3', {
      sdkTrace: { attached: true, calls: [call('trackExposureEvent', 'SERVER')] },
      events: [exposure('natural', true)],
    });
    expect(xs07LostExit.evaluate([neverGenerated, earlySkipped], EXP, T)).toBeNull();
    expect(xs07LostExit.evaluate([delivered], EXP, T)).toBeNull();
  });
});

describe('B6 regression: forced-flush-only exposures are not "lost" when exit flushing is proven', () => {
  it('no XS-07 when a bounce session delivered naturally; XS-07 when no bounce session did', () => {
    const flushOnly = (id: string) =>
      session(id, { profile: 'no-scroll', events: [exposure('flush', true)] });
    const bounceDelivered = session('bd', {
      profile: 'bounce-3s',
      events: [exposure('natural', true)],
    });
    const bounceLost = session('bl', {
      profile: 'bounce-3s',
      sdkTrace: { attached: true, calls: [call('trackExposureEvent', 'SERVER')] },
    });
    // exit flush proven by bd → flush-only sessions are not lost
    expect(
      xs07LostExit.evaluate([flushOnly('f1'), flushOnly('f2'), bounceDelivered], EXP, T),
    ).toBeNull();
    // no bounce session delivered → flush-only sessions really would be lost on exit
    expect(
      xs07LostExit.evaluate([flushOnly('f1'), flushOnly('f2'), bounceLost], EXP, T)
        ?.affectedSessions,
    ).toEqual(expect.arrayContaining(['f1', 'f2', 'bl']));
  });
});

describe('B4 regression: painted from cache before server, no exposure, no early call traced', () => {
  it('is XS-03 (timing evidence), never XS-02', () => {
    const cachedNoExposure = session('cp', {
      profile: 'repeat-visit',
      flagsSource: 'cache',
      hadCachedFlagsAtLoad: true,
      flagsFetches: [{ t: 3300, url: '', status: 200, source: 'server', flags: {} } as never],
      visibility: [
        {
          feature: F,
          variant: 'urgent',
          firstPaint: 120,
          inViewMs: 2000,
          maxRatio: 1,
          existsInDom: true,
          firstQualifyingVisMs: 620,
        },
      ],
      sdkTrace: { attached: true, calls: [] },
    });
    expect(xs03Cache.evaluate([cachedNoExposure], EXP, T)?.affectedSessions).toEqual(['cp']);
    expect(xs02Missing.evaluate([cachedNoExposure], EXP, T)).toBeNull();
  });
});

describe('B5 regression: client-side ERR_ABORTED on navigation is not "blocked events"', () => {
  const aborted: CapturedEvent = { ...exposure('natural', false), error: 'net::ERR_ABORTED' };
  it('ignores an abort whose event was delivered later (retry / keepalive)', () => {
    const s = session('a1', { events: [aborted, exposure('natural', true)] });
    expect(xs10Blocked.evaluate([s], EXP, T)).toBeNull();
  });
  it('flags an abort that was never delivered, and always flags HTTP 403', () => {
    const neverDelivered = session('a2', { events: [aborted] });
    const forbidden = session('a3', { events: [{ ...exposure('natural', false), status: 403 }] });
    expect(xs10Blocked.evaluate([neverDelivered, forbidden], EXP, T)?.affectedSessions).toEqual([
      'a2',
      'a3',
    ]);
  });
});

describe('B3 regression: getExperimentFlag on mount before server flags', () => {
  it('yields XS-03 only (no extra XS-02 or XS-07)', () => {
    const early = { attached: true, calls: [call('getExperimentFlag', 'NONE', 30)] };
    const sessions = [
      session('a', { profile: 'no-scroll', sdkTrace: early }),
      session('b', { profile: 'half', sdkTrace: early }),
      session('c', { profile: 'full', sdkTrace: early }),
      session('d', { profile: 'bounce-3s', sdkTrace: early }),
      session('e', {
        profile: 'repeat-visit',
        flagsSource: 'cache',
        hadCachedFlagsAtLoad: true,
        sdkTrace: { attached: true, calls: [call('getExperimentFlag', 'CACHE', 30)] },
      }),
    ];
    expect(xs03Cache.evaluate(sessions, EXP, T)?.affectedSessions.length).toBe(5);
    expect(xs02Missing.evaluate(sessions, EXP, T)).toBeNull();
    expect(xs07LostExit.evaluate(sessions, EXP, T)).toBeNull();
  });
});

describe('Cloud regression: forced-flush-only exposures with a short SDK flush interval', () => {
  // Exposure queued at 1200, still buffered when the forced flush ran at `sentAt`.
  const flushOnly = (id: string, flushIntervalMs: number | undefined, sentAt = 2600) =>
    session(id, {
      profile: 'half',
      events: [{ ...exposure('flush', true), sentAt }],
      sdkTrace: {
        attached: true,
        calls: [],
        ...(flushIntervalMs !== undefined ? { flushIntervalMs } : {}),
      },
    });

  it('no XS-07 when the SDK timer (1500 ms) would deliver within the bounce window', () => {
    // buffered 1400 ms < 1500 ms interval: the crawl simply stopped watching before the next tick
    expect(
      xs07LostExit.evaluate([flushOnly('c1', 1500), flushOnly('c2', 1500)], EXP, T),
    ).toBeNull();
  });

  it('still XS-07 with the SDK default 10 s interval (the B7 bug)', () => {
    const f = xs07LostExit.evaluate([flushOnly('b1', 10000), flushOnly('b2', 10000)], EXP, T);
    expect(f?.affectedSessions).toEqual(expect.arrayContaining(['b1', 'b2']));
    expect(f?.evidence.details?.sdkFlushIntervalMs).toBe(10000);
  });

  it('still XS-07 when the interval is short but the exposure sat buffered longer than it', () => {
    const f = xs07LostExit.evaluate([flushOnly('s1', 1500, 3400)], EXP, T); // buffered 2200 ms
    expect(f?.affectedSessions).toEqual(['s1']);
  });

  it('keeps the old behaviour when the interval could not be read', () => {
    const f = xs07LostExit.evaluate([flushOnly('u1', undefined)], EXP, T);
    expect(f?.affectedSessions).toEqual(['u1']);
  });
});

describe('Cloud regression: SDK retries of a failed batch are not exit loss', () => {
  it('judges each exposure by its first send attempt', () => {
    const base = { ...exposure('flush', true), timestamp: 1000 };
    const retried = session('r1', {
      profile: 'full',
      events: [
        { ...base, sentAt: 2300, delivered: false, error: 'net::ERR_CONNECTION_RESET' }, // first try, on time
        { ...base, sentAt: 5300, delivered: false },
        { ...base, sentAt: 9300, delivered: true }, // retry finally lands
      ],
      sdkTrace: { attached: true, calls: [], flushIntervalMs: 1500 },
    });
    expect(xs07LostExit.evaluate([retried], EXP, T)).toBeNull();
  });
});

describe('B7 regression: queued-but-undelivered exposure is XS-07, not XS-02', () => {
  it('no XS-02 when the trace shows trackExposureEvent but the bounce ended before the 10 s flush', () => {
    const bounce = (id: string) =>
      session(id, {
        profile: 'bounce-3s',
        events: [],
        sdkTrace: {
          attached: true,
          calls: [call('trackExposureEvent', 'SERVER')],
          flushIntervalMs: 10000,
        },
      });
    const sessions = [bounce('q1'), bounce('q2')];
    expect(xs02Missing.evaluate(sessions, EXP, T)).toBeNull();
    // the same sessions are XS-07 evidence (an exposure was generated and never delivered)
    expect(xs07LostExit.evaluate(sessions, EXP, T)?.affectedSessions).toEqual(
      expect.arrayContaining(['q1', 'q2']),
    );
  });

  it('still XS-02 when only getValue was traced', () => {
    const s = session('g1', { sdkTrace: { attached: true, calls: [call('getValue', 'SERVER')] } });
    expect(xs02Missing.evaluate([s], EXP, T)?.affectedSessions).toEqual(['g1']);
  });
});

describe('diagnoseRun only scores experiments the run crawled', () => {
  it('does not give an uncrawled experiment a perfect 100', () => {
    const other: ExperimentContext = { ...EXP, experimentId: 9, feature: 'other_flag', route: '/' };
    const out = diagnoseRun({
      runId: 'r1',
      flagsmithApiUrl: 'http://localhost:8000/api/v1/',
      appBaseUrl: 'http://localhost:5173',
      experiments: [EXP, other],
      sessions: [session('a', { events: [exposure('natural', true)] })],
      thresholds: T,
    });
    expect(out.experiments.map((e) => e.feature)).toEqual([F]);
  });
});
