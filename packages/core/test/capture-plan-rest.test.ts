import { describe, expect, it, vi } from 'vitest';
import { parseEventBatchBody, parseFlagsPayload, toCapturedEvents } from '../src/capture/events.js';
import { buildIdentityUrl } from '../src/crawl/crawler.js';
import { buildHostScopedEnv, FlagsmithCli, toCliHostUrl } from '../src/flagsmith/cli.js';
import { FlagsmithRestClient } from '../src/flagsmith/rest.js';
import { assertSyntheticIdentities, planIdentities } from '../src/plan/planner.js';
import type { ExperimentContext } from '../src/model.js';

describe('Phase 2 capture, CLI, REST snapshot, and planner', () => {
  it('parses wrapped { events: [...] } SDK 12.6.0 POST bodies and bare arrays', () => {
    const wrapped = {
      events: [
        {
          event: '$flag_exposure',
          feature_name: 'free_shipping_banner',
          identifier: 'xs-1-1',
          value: 'banner',
          traits: null,
          metadata: { experiment_id: 2, sdk_version: '12.6.0' },
          timestamp: 1795678524940,
        },
      ],
    };
    const raw = parseEventBatchBody(wrapped);
    expect(raw).toHaveLength(1);
    const captured = toCapturedEvents(raw, { sentAt: 1795678525000, phase: 'natural', delivered: true, status: 202 });
    expect(captured[0]?.feature_name).toBe('free_shipping_banner');
    expect(captured[0]?.phase).toBe('natural');
    expect(parseEventBatchBody([wrapped.events[0]!])).toHaveLength(1);
  });

  it('parses Flagsmith /identities/ flag payloads with experiment metadata', () => {
    const flags = parseFlagsPayload({
      flags: [
        {
          feature: { name: 'free_shipping_banner' },
          enabled: true,
          feature_state_value: 'banner',
          variant: 'banner',
          metadata: { experiment: { id: 2, name: 'Banner', in_experiment: true } },
        },
      ],
    });
    expect(flags.free_shipping_banner?.variant).toBe('banner');
    expect(flags.free_shipping_banner?.experiment?.inExperiment).toBe(true);
  });

  it('normalizes CLI host URL and rejects email identities without --allow-real-ids', () => {
    expect(toCliHostUrl('http://localhost:8000/api/v1/')).toBe('http://localhost:8000');
    const env = buildHostScopedEnv('http://localhost:8000', 'mk_123', 'env_456');
    expect(env.FLAGSMITH_API_KEY_localhost_8000).toBe('mk_123');
    expect(env.FLAGSMITH_ENVIRONMENT_KEY_localhost_8000).toBe('env_456');
    expect(() => assertSyntheticIdentities(['user@example.com'])).toThrow(/email/);
    expect(() => assertSyntheticIdentities(['xs-run1-1'])).not.toThrow();
  });

  it('builds identity adapter URLs cleanly', () => {
    const url = buildIdentityUrl('http://localhost:5173', '/checkout', 'fs_identity', 'xs-1-2', 'lab=B3');
    expect(url).toBe('http://localhost:5173/checkout?fs_identity=xs-1-2&lab=B3');
  });

  it('buckets N identities per variant via mocked CLI evaluate', async () => {
    const cli = new FlagsmithCli({ apiUrl: 'http://localhost:8000', environmentKey: 'env_1' });
    vi.spyOn(cli, 'isAvailable').mockResolvedValue(true);
    let n = 0;
    vi.spyOn(cli, 'evaluate').mockImplementation(async (feature, _id) => {
      n++;
      const variant = n % 2 === 0 ? 'banner' : 'control';
      return { name: feature, enabled: true, value: variant, variant };
    });

    const rest = new FlagsmithRestClient({ apiUrl: 'http://localhost:8000', environmentKey: 'env_1' });
    const exp: ExperimentContext = {
      experimentId: 2,
      experimentName: 'Banner',
      feature: 'free_shipping_banner',
      status: 'running',
      variants: ['control', 'banner'],
      expectedWeights: { control: 50, banner: 50 },
      metrics: [],
      route: '/',
    };

    const planned = await planIdentities({
      cli,
      rest,
      options: { runId: 'unit1', experiments: [exp], identitiesPerVariant: 3, concurrency: 2, cacheDir: 'G:\\exposcope\\.exposcope\\test-cache' },
    });
    expect(planned.filter((p) => p.expected === 'control')).toHaveLength(3);
    expect(planned.filter((p) => p.expected === 'banner')).toHaveLength(3);
  });

  it('parses real Flagsmith 2.295.2 results & exposures payloads including Seen metric', async () => {
    const rest = new FlagsmithRestClient({ apiUrl: 'http://localhost:8000', environmentKey: 'env_1', apiKey: 'k' });
    vi.spyOn(rest, 'getExposures').mockResolvedValue({
      exposures: {
        as_of: '2026-11-26T07:43:47Z',
        payload: { timeseries: { points: [{ new_identities: { control: 1781, banner: 1793 } }] } },
      },
    });
    vi.spyOn(rest, 'getResults').mockResolvedValue({
      results: {
        as_of: '2026-11-26T07:43:47Z',
        payload: {
          srm_p_value: null,
          metrics: [
            {
              metric_id: 2,
              variants: { control: { n: 1781, sum: 192, sum_squares: 192 }, banner: { n: 1793, sum: 234, sum_squares: 234 } },
              inference: { banner: { lift: 0.2106, ci_low: -0.0064, ci_high: 0.4276, chance_to_win: 0.971 } },
            },
            {
              metric_id: 9,
              variants: { control: { n: 100, sum: 98, sum_squares: 98 }, banner: { n: 100, sum: 97, sum_squares: 97 } },
            },
          ],
        },
      },
    });

    const snap = await rest.buildSnapshot(2, undefined, [
      { id: 2, name: 'Checkout Completed', aggregation: 'occurrence', direction: 'up', definition: { version: 1, event: 'checkout_completed' } },
      { id: 9, name: 'Seen: free_shipping_banner', aggregation: 'occurrence', direction: 'informational', definition: { version: 1, event: 'seen_free_shipping_banner' } },
    ]);

    expect(snap.exposureCountsByVariant).toEqual({ control: 1781, banner: 1793 });
    expect(snap.measuredLift).toBeCloseTo(0.2106, 4);
    expect(snap.ciLow).toBeCloseTo(-0.0064, 4);
    expect(snap.seenRatesByVariant).toEqual({ control: 0.98, banner: 0.97 });
  });
});
