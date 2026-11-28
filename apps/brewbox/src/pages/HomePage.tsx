/**
 * @module brewbox/pages/HomePage
 * What: Storefront home page hosting Experiment E1 (`free_shipping_banner`) below the fold (1,400px down)
 *       and a mobile promo layout.
 * Why: Reproduces B1 (eager exposure above fold for below-fold banner) and B2 (`getValue` without exposure on mobile),
 *      while clean/`fixed` uses `useExposureOnView`.
 * Flagsmith source: `getExperimentFlag`, `getValue`, `trackExposureEvent` (`flagsmith-core.ts`).
 */

import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { PRODUCTS } from '../data/products';
import { flagsmith } from '../flagsmithClient';
import type { LabState } from '../lab';
import { useExposureOnView } from '../useExposureOnView';
import { useExposureOnView as useExposcopeExposureOnView } from '../exposcope/useExposureOnView';
import { ExposureSlot } from '../exposcope/ExposureSlot';

interface HomePageProps {
  lab: LabState;
  onAddToCart: (productId: string) => void;
  tick: number;
}

export function HomePage({ lab, onAddToCart }: HomePageProps) {
  const desktopRef = useRef<HTMLDivElement | null>(null);
  const mobileRef = useRef<HTMLDivElement | null>(null);
  const eagerFiredRef = useRef(false);

  const source = flagsmith.loadingState?.source ?? 'NONE';
  const flags = flagsmith.getAllFlags();
  const flag = flags?.free_shipping_banner;
  const variant = flag?.variant ?? (flag?.value ? String(flag.value) : 'control');
  const showBanner = Boolean(flag?.enabled && variant === 'banner');
  const inExperiment = Boolean(flag?.experiment?.inExperiment);

  // B1: Diluted exposure — calls getExperimentFlag eagerly on mount even though banner is 1,400px below the fold
  useEffect(() => {
    if (!lab.isActive('B1')) return;
    if (source !== 'SERVER' || eagerFiredRef.current) return;
    eagerFiredRef.current = true;
  }, [lab, source]);

  // Fixed desktop behavior: only record exposure when the banner (or counterfactual slot) is >=50% visible for >=500ms
  useExposureOnView(flagsmith, 'free_shipping_banner', desktopRef, {
    enabled: !lab.isActive('B1') && inExperiment && (typeof window === 'undefined' || window.innerWidth >= 768),
    source,
    variantKey: variant,
    experimentId: flag?.experiment?.id,
    identity: flagsmith.identity,
  });

  // Fixed mobile behavior: record exposure on view unless B2 (missing exposure via getValue) is active
  const mobileVariantValue = lab.isActive('B2')
    ? String(flagsmith.getValue('free_shipping_banner') ?? 'control')
    : variant;
  const showMobileBanner = mobileVariantValue === 'banner';

  useExposureOnView(flagsmith, 'free_shipping_banner', mobileRef, {
    enabled: !lab.isActive('B2') && !lab.isActive('B1') && inExperiment && typeof window !== 'undefined' && window.innerWidth < 768,
    source,
    variantKey: variant,
    experimentId: flag?.experiment?.id,
    identity: flagsmith.identity,
  });
  const exposureRef = useRef<HTMLElement | null>(null);
  const exposureRef2 = useRef<HTMLElement | null>(null);
  useExposcopeExposureOnView(flagsmith, 'free_shipping_banner', exposureRef);
  useExposcopeExposureOnView(flagsmith, 'free_shipping_banner', exposureRef2);

  return (
    <div className="container">
      <section className="hero">
        <h1>Small-batch coffee, roasted to your morning routine.</h1>
        <p>
          Single-origin beans shipped within 24 hours of roasting. Pause, skip, or swap origins anytime.
        </p>
        <Link to="/checkout" className="btn">
          Start your subscription
        </Link>
      </section>

      {/* Mobile promo section (shown <= 767px; B2 uses getValue() instead of getExperimentFlag/useExposureOnView) */}
      <div className="mobile-promo" ref={mobileRef}>
        <ExposureSlot feature="free_shipping_banner" anchorRef={exposureRef}>{source === 'NONE' ? (
          <div className="cta-skeleton">Loading shipping offer...</div>
        ) : showMobileBanner ? (
          <div
            className="promo-banner"
            data-flag="free_shipping_banner"
            data-variant="banner"
          >
            <div>
              <strong>Free Express Shipping unlocked</strong>
              <div>Your first Brewbox ships free today.</div>
            </div>
            <Link to="/checkout" className="btn">
              Claim at checkout
            </Link>
          </div>
        ) : (
          <div
            className="promo-slot-control"
            data-flag="free_shipping_banner"
            data-variant="control"
          >
            Standard shipping rates calculated at checkout.
          </div>
        )}</ExposureSlot>
      </div>

      <h2>Featured Roasts</h2>
      <div className="grid">
        {PRODUCTS.map((p) => (
          <div key={p.id} className="card">
            <div>
              <small style={{ color: 'var(--muted)' }}>
                {p.origin} · {p.roast}
              </small>
              <h3 style={{ margin: '6px 0' }}>
                <Link to={`/product/${p.id}`}>{p.name}</Link>
              </h3>
              <p style={{ color: 'var(--muted)', fontSize: '0.9rem' }}>{p.notes}</p>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="price">${p.price}</span>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => onAddToCart(p.id)}
              >
                Add to cart
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Story spacer pushes E1 free_shipping_banner ~1,400px below the fold */}
      <section className="story-spacer">
        <div>
          <h2>From Farm to Cup in 48 Hours</h2>
          <p style={{ color: 'var(--muted)' }}>
            We partner directly with washing stations in Gedeb, Huila, and Aceh. Every bag is nitrogen-flushed
            and stamped with its exact roast minute before leaving our Portland roastery.
          </p>
        </div>
        <div style={{ color: 'var(--muted)', fontSize: '0.9rem' }}>
          Scroll down for seasonal shipping offers and subscription perks.
        </div>
      </section>

      {/* Desktop E1 target at ~1,400px down */}
      <section className="desktop-promo-section" ref={desktopRef}>
        <ExposureSlot feature="free_shipping_banner" anchorRef={exposureRef2}>{source === 'NONE' ? (
          <div className="cta-skeleton">Loading shipping offer...</div>
        ) : showBanner ? (
          <div
            className="promo-banner"
            data-flag="free_shipping_banner"
            data-variant="banner"
          >
            <div>
              <h3 style={{ margin: '0 0 4px' }}>Free Express Shipping on Your First Brewbox</h3>
              <div>Order today and skip the $6.50 shipping fee automatically.</div>
            </div>
            <Link to="/checkout" className="btn">
              Claim &amp; Checkout
            </Link>
          </div>
        ) : (
          <div
            className="promo-slot-control"
            data-flag="free_shipping_banner"
            data-variant="control"
          >
            Standard shipping ($6.50) applies to single-bag orders.
          </div>
        )}</ExposureSlot>
      </section>
    </div>
  );
}
