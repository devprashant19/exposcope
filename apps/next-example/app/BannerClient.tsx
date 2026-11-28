'use client';

import { useEffect, useRef, useState } from 'react';
import { createFlagsmithInstance } from '@flagsmith/flagsmith';

export function BannerClient() {
  const [variant, setVariant] = useState<string>('control');
  const [ready, setReady] = useState<boolean>(false);
  const slotRef = useRef<HTMLDivElement | null>(null);
  const exposedRef = useRef<boolean>(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const identity = params.get('fs_identity') || 'anon-next-example';
    const lab = params.get('lab') || 'none';
    const api = process.env.NEXT_PUBLIC_FLAGSMITH_API || 'http://localhost:8000/api/v1/';
    const environmentID = process.env.NEXT_PUBLIC_FLAGSMITH_ENV_KEY || '';

    const client = createFlagsmithInstance();
    (window as unknown as Record<string, unknown>).flagsmith = client;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let observer: IntersectionObserver | null = null;

    const flush = () => {
      void client.flushEvents?.();
    };
    window.addEventListener('pagehide', flush);

    void client
      .init({
        environmentID,
        api,
        identity,
        enableEvents: true,
        fetch: (url, opts) => window.fetch(url, { ...(opts || {}), keepalive: true }),
        eventProcessorConfig: {
          eventsApiUrl: api.replace(/\/api\/v1\/?$/, '/api/'),
          flushInterval: 1000,
        },
      })
      .then(() => {
        const readFlag = () => {
          const v = String(client.getExperimentFlag('free_shipping_banner').value ?? 'control');
          setVariant(v);
          setReady(true);
        };

        if (lab === 'B1') {
          // Planted bug XS-01: evaluates & records $flag_exposure at page load before scroll.
          readFlag();
          return;
        }

        // Clean path: render the neutral slot and evaluate/record exposure only after 500ms in view.
        const el = slotRef.current;
        if (!el) return;
        observer = new IntersectionObserver(
          (entries) => {
            const visible = entries.some((e) => e.isIntersecting && e.intersectionRatio >= 0.5);
            if (visible && !exposedRef.current && !timer) {
              timer = setTimeout(() => {
                exposedRef.current = true;
                readFlag();
                observer?.disconnect();
              }, 500);
            } else if (!visible && timer) {
              clearTimeout(timer);
              timer = null;
            }
          },
          { threshold: [0, 0.5, 1] },
        );
        observer.observe(el);
      });

    return () => {
      window.removeEventListener('pagehide', flush);
      if (timer) clearTimeout(timer);
      observer?.disconnect();
    };
  }, []);

  return (
    <div
      ref={slotRef}
      data-flag="free_shipping_banner"
      data-variant={ready ? variant : undefined}
      style={{
        minHeight: '72px',
        padding: '16px 20px',
        borderRadius: '8px',
        background: ready && variant === 'banner' ? '#0f172a' : '#f1f5f9',
        color: ready && variant === 'banner' ? '#f8fafc' : '#334155',
      }}
    >
      {ready && variant === 'banner'
        ? 'Free express shipping on orders over $50'
        : 'Standard shipping rates apply'}
    </div>
  );
}
