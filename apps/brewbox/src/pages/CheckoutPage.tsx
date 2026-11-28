/**
 * @module brewbox/pages/CheckoutPage
 * What: Checkout page hosting Experiment E2 (`checkout_cta_copy`) and conversion tracking (`checkout_completed`).
 * Why: Reproduces B3 (cache-sourced render), B4 (flicker), B5 (identity mismatch), B6 (unattributable key),
 *      B8 (event-name case mismatch), B9 (conversion before exposure), and B10 (variant flip).
 * Flagsmith source: `flagsmith-core.ts` (`getExperimentFlag`, `trackEvent`, `loadingState.source`).
 */

import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { EVENTS } from '../events';
import { flagsmith } from '../flagsmithClient';
import type { LabState } from '../lab';
import { useExposureOnView } from '../useExposureOnView';

interface CheckoutPageProps {
  lab: LabState;
  tick: number;
}

export function CheckoutPage({ lab }: CheckoutPageProps) {
  const navigate = useNavigate();
  const ctaRef = useRef<HTMLButtonElement | null>(null);
  const guaranteeRef = useRef<HTMLDivElement | null>(null);
  const [email, setEmail] = useState('alex@brewbox.coffee');
  const [flickerSettled, setFlickerSettled] = useState(!lab.isActive('B4'));
  const cachedEvalDoneRef = useRef(false);
  const b6FiredRef = useRef(false);
  const b10FiredRef = useRef(false);

  const source = flagsmith.loadingState?.source ?? 'NONE';
  const flags = flagsmith.getAllFlags();
  const flag = flags?.checkout_cta_copy;
  const serverVariant = flag?.variant ?? (flag?.value ? String(flag.value) : 'control');
  const inExperiment = Boolean(flag?.experiment?.inExperiment);

  const guaranteeFlag = flags?.dispatch_guarantee_pill;
  const guaranteeVariant =
    guaranteeFlag?.variant ?? (guaranteeFlag?.value ? String(guaranteeFlag.value) : 'control');
  const guaranteeInExp = Boolean(guaranteeFlag?.experiment?.inExperiment);
  const guaranteeReady = source === 'SERVER';

  useExposureOnView(flagsmith, 'dispatch_guarantee_pill', guaranteeRef, {
    enabled: guaranteeReady && guaranteeInExp,
    source,
    variantKey: guaranteeVariant,
    experimentId: guaranteeFlag?.experiment?.id,
    identity: flagsmith.identity,
  });

  // B4: Flicker, isolated. Once SERVER flags arrive, paint the control copy for 250ms, then swap to the
  // server variant (XS-04). Rendering waits for SERVER like the clean build, so B4 has no second,
  // unplanted bug (rendering from cache before server would also lose the exposure on repeat visits: XS-03).
  useEffect(() => {
    if (!lab.isActive('B4')) {
      setFlickerSettled(true);
      return;
    }
    if (source !== 'SERVER') return;
    const timer = setTimeout(() => {
      setFlickerSettled(true);
    }, 250);
    return () => clearTimeout(timer);
  }, [lab, source]);

  // B3: Cache/default-sourced render (the real-world pattern): "evaluate the experiment flag once on mount".
  // On mount the SDK source is NONE (fresh visit) or CACHE (repeat visit), never SERVER yet, so the SDK's
  // getExperimentFlag gate 5 (`loadingState.source === SERVER`) silently skips the exposure, and the app never
  // re-evaluates when server flags arrive. Expected finding: XS-03 only (the SDK call tracer proves the early call).
  useEffect(() => {
    if (!lab.isActive('B3')) return;
    if (cachedEvalDoneRef.current) return;
    if (source !== 'SERVER') {
      cachedEvalDoneRef.current = true;
      flagsmith.getExperimentFlag('checkout_cta_copy');
    }
  }, [lab, source]);

  // B6: Unattributable exposure — sends empty key value ''
  useEffect(() => {
    if (!lab.isActive('B6') || b6FiredRef.current) return;
    if (source !== 'SERVER' || !inExperiment) return;
    b6FiredRef.current = true;
    flagsmith.trackExposureEvent('checkout_cta_copy', {
      value: '',
      metadata: { experiment_id: flag?.experiment?.id },
    });
  }, [lab, source, inExperiment, flag?.experiment?.id]);

  // B10: Variant flip — records exposure as assigned variant, then flips to opposite variant
  useEffect(() => {
    if (!lab.isActive('B10') || b10FiredRef.current) return;
    if (source !== 'SERVER' || !inExperiment) return;
    b10FiredRef.current = true;
    flagsmith.trackExposureEvent('checkout_cta_copy', {
      value: serverVariant,
      metadata: { experiment_id: flag?.experiment?.id },
    });
    const flipped = serverVariant === 'urgent' ? 'control' : 'urgent';
    setTimeout(() => {
      flagsmith.trackExposureEvent('checkout_cta_copy', {
        value: flipped,
        metadata: { experiment_id: flag?.experiment?.id },
      });
    }, 150);
  }, [lab, source, inExperiment, serverVariant, flag?.experiment?.id]);

  // Clean / fixed exposure-on-view (disabled when B3, B6, B9, or B10 handles/breaks exposure explicitly)
  const useCleanExposure =
    !lab.isActive('B3') &&
    !lab.isActive('B6') &&
    !lab.isActive('B9') &&
    !lab.isActive('B10') &&
    flickerSettled;

  useExposureOnView(flagsmith, 'checkout_cta_copy', ctaRef, {
    enabled: useCleanExposure && inExperiment,
    source,
    variantKey: serverVariant,
    experimentId: flag?.experiment?.id,
    identity: flagsmith.identity,
  });

  // In B3, allow rendering directly from CACHE; every other mode (incl. B4) waits for SERVER
  const readyToRenderCta = lab.isActive('B3')
    ? source === 'CACHE' || source === 'SERVER'
    : source === 'SERVER';

  const displayedVariant = lab.isActive('B4') && !flickerSettled ? 'control' : serverVariant;
  const ctaLabel = displayedVariant === 'urgent' ? 'Get it tomorrow' : 'Place order';

  const handleCheckout = () => {
    const eventName = lab.isActive('B8') ? 'Checkout_Completed' : EVENTS.CHECKOUT_COMPLETED;

    if (lab.isActive('B9')) {
      // B9: Conversion fires BEFORE exposure
      flagsmith.trackEvent(eventName);
      setTimeout(() => {
        flagsmith.trackExposureEvent('checkout_cta_copy', {
          value: serverVariant,
          metadata: { experiment_id: flag?.experiment?.id },
        });
      }, 300);
    } else if (lab.isActive('B5')) {
      // B5: Explicit mismatched identifier (email instead of context identity)
      flagsmith.trackEvent(eventName, { identifier: email });
    } else {
      flagsmith.trackEvent(eventName);
    }

    navigate('/thanks');
  };

  return (
    <div className="container">
      <h1>Checkout</h1>
      <div className="checkout-box">
        <div className="field">
          <label htmlFor="email">Email for roast tracking</label>
          <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="address">Shipping address</label>
          <input id="address" type="text" defaultValue="742 Evergreen Terrace, Portland, OR" />
        </div>

        {!guaranteeReady ? (
          <div className="cta-skeleton" style={{ marginBottom: 14 }}>
            Checking dispatch guarantee...
          </div>
        ) : (
          <div
            ref={guaranteeRef}
            data-flag="dispatch_guarantee_pill"
            data-variant={guaranteeVariant}
            style={{ marginBottom: 14, fontSize: '0.88rem', fontWeight: 600 }}
          >
            {guaranteeFlag?.enabled && guaranteeVariant === 'express'
              ? '24h express roast dispatch included'
              : 'Standard weekly roast schedule applies.'}
          </div>
        )}

        {!readyToRenderCta ? (
          <div className="cta-skeleton" data-testid="cta-skeleton">
            Loading shipping options...
          </div>
        ) : (
          <button
            ref={ctaRef}
            type="button"
            className="btn"
            data-testid="checkout-cta"
            data-flag="checkout_cta_copy"
            data-variant={displayedVariant}
            onClick={handleCheckout}
          >
            {ctaLabel}
          </button>
        )}
      </div>
    </div>
  );
}
