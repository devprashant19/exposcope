/**
 * @module @exposcope/react/test
 * What: Tests `<Exposure>` server-rendering attributes and `resolveFeatureContext` resolution.
 * Why: Verifies `[data-flag]` / `[data-variant]` markers and render-prop behavior cleanly under Node.
 * Flagsmith source: `@flagsmith/flagsmith` experiment metadata shape.
 */

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Exposure, resolveFeatureContext, type FlagsmithReactClient } from '../src/index.js';

function createReactMockClient(source = 'SERVER'): FlagsmithReactClient {
  return {
    identity: 'xs-test-001',
    loadingState: { source },
    getAllFlags: () => ({
      checkout_cta_copy: {
        enabled: true,
        value: 'urgent',
        variant: 'urgent',
        experiment: { id: 3, inExperiment: true },
      },
    }),
    trackEvent: vi.fn(),
    trackExposureEvent: vi.fn(),
  };
}

describe('@exposcope/react', () => {
  it('resolves feature variant and experiment membership from Flagsmith flags', () => {
    const client = createReactMockClient();
    const ctx = resolveFeatureContext(client, 'checkout_cta_copy');
    expect(ctx.enabled).toBe(true);
    expect(ctx.inExperiment).toBe(true);
    expect(ctx.variant).toBe('urgent');

    const missing = resolveFeatureContext(client, 'unknown_feature');
    expect(missing.enabled).toBe(false);
    expect(missing.variant).toBeNull();
  });

  it('renders <Exposure> with data-flag, data-variant, and render-prop context', () => {
    const client = createReactMockClient();
    const html = renderToStaticMarkup(
      React.createElement(
        Exposure,
        {
          feature: 'checkout_cta_copy',
          flagsmith: client,
          testId: 'cta-box',
        },
        ({ variant }) =>
          React.createElement('button', null, variant === 'urgent' ? 'Order now!' : 'Checkout'),
      ),
    );
    expect(html).toContain('data-flag="checkout_cta_copy"');
    expect(html).toContain('data-variant="urgent"');
    expect(html).toContain('data-testid="cta-box"');
    expect(html).toContain('Order now!');
  });
});
