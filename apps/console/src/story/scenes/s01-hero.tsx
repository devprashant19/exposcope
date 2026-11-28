/**
 * @module console/story/scenes/s01-hero
 * What: S1 Hero. A three-line staggered headline ("Exposure / is a claim — / we check it"), a short lede with a
 *       "Start ↗" link, the big glossy Exposcope lens (WebGL) overflowing the bottom edge inside a warm corridor of
 *       light, a bottom-left statement, and two bottom-right glass cards (real bug-lab totals from /api/lab; the
 *       Flagsmith Cloud match) with icon tiles. The lens assembles from particles after the loader; on scroll the
 *       camera flies through it, it bursts, and the UI blurs out.
 * Why: The one sentence and the one object that carry the product: what Flagsmith counts vs what was seen.
 * Data source: /api/lab (falls back to the measured 10/10 if the API is unreachable).
 */
import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { fadeOut, glTo } from '../engine/helpers';
import type { StoryScene } from '../engine/types';
import { useIntro } from '../intro';
import { Mark } from '../chrome';

function useLabTotals() {
  const [t, setT] = useState<{ tp: number; fp: number } | null>(null);
  useEffect(() => {
    let alive = true;
    fetch('/api/lab')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { totals?: { tp: number; fp: number; cleanFp: number } } | null) => {
        if (alive && d?.totals) setT({ tp: d.totals.tp, fp: d.totals.fp + d.totals.cleanFp });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return t ?? { tp: 10, fp: 0 };
}

function Arrow() {
  return (
    <svg className="s-arrow" viewBox="0 0 16 16" aria-hidden>
      <path d="M4 12L12 4M6 4h6v6" stroke="currentColor" strokeWidth="1.4" fill="none" />
    </svg>
  );
}

function Tile({ children, tone }: { children: string; tone: 'amber' | 'green' | 'red' | 'ink' }) {
  return <span className={`hero-tile tile-${tone}`}>{children}</span>;
}

function HeroLayer() {
  const lab = useLabTotals();
  const intro = useIntro();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!root.current || intro !== 'play') return;
    const ctx = gsap.context(() => {
      const tl = gsap.timeline({ delay: 0.55 });
      tl.fromTo(
        '.hero-reveal',
        { yPercent: 110 },
        { yPercent: 0, duration: 1.2, stagger: 0.13, ease: 'expo.out' },
      ).fromTo(
        '.hero-fade',
        { y: 22, autoAlpha: 0, filter: 'blur(8px)' },
        { y: 0, autoAlpha: 1, filter: 'blur(0px)', duration: 1, stagger: 0.09, ease: 'expo.out' },
        0.5,
      );
    }, root);
    return () => ctx.revert();
  }, [intro]);
  return (
    <div ref={root} className={`hero-root ${intro === 'pending' ? 'is-pre' : ''}`}>
      <div className="hero-head hero-out">
        <h1 className="hero-title">
          <span className="mask">
            <span className="l1 hero-reveal">Exposure</span>
          </span>
          <span className="mask">
            <span className="l2 hero-reveal">is a claim —</span>
          </span>
          <span className="mask">
            <span className="l3 hero-reveal">we check it</span>
          </span>
        </h1>
      </div>
      <div className="hero-side hero-out">
        <p className="hero-lede hero-fade">
          Flagsmith counts a visitor as exposed the moment your code says so. Exposcope crawls your
          app as real Flagsmith identities and proves every{' '}
          <span className="s-code">$flag_exposure</span> was actually seen.
        </p>
        <button
          type="button"
          className="s-btn ghost hero-start hero-fade"
          onClick={() => window.dispatchEvent(new CustomEvent('story:jump', { detail: 'video' }))}
        >
          <svg width="11" height="13" viewBox="0 0 12 14" aria-hidden>
            <path d="M1 1l10 6-10 6z" fill="currentColor" />
          </svg>
          Watch the demo
        </button>
      </div>
      <div className="hero-badge hero-out hero-fade">
        <span className="hero-badge-mark">
          <Mark size={30} />
          <span>
            Built for <b>Flagsmith</b>
            <br />
            Experimentation
          </span>
        </span>
        <p>
          Exposcope connects <b>what Flagsmith counts</b> with <b>what your visitors saw</b> — and
          fixes the gap <b>before you ship</b>.
        </p>
      </div>
      <div className="hero-cards hero-out">
        <a className="s-glass hero-card hero-fade" href="/lab">
          <span className="hero-card-k">Bug-lab</span>
          <Arrow />
          <span className="hero-tiles">
            <Tile tone="amber">XS-01</Tile>
            <Tile tone="green">XS-02</Tile>
            <Tile tone="red">XS-07</Tile>
          </span>
          <span className="hero-card-big">
            {lab.tp} of 10 bugs
            <br />
            caught, {lab.fp === 0 ? 'zero' : lab.fp}
            <br />
            false alarms
          </span>
        </a>
        <a className="s-glass hero-card hero-fade" href="/audits">
          <span className="hero-card-k">Flagsmith Cloud</span>
          <Arrow />
          <span className="hero-tiles">
            <Tile tone="ink">CLI</Tile>
            <Tile tone="ink">API</Tile>
            <Tile tone="ink">SDK</Tile>
            <Tile tone="amber">DB</Tile>
          </span>
          <span className="hero-card-big">
            190 / 190
            <br />
            identities
            <br />
            matched
          </span>
        </a>
      </div>
    </div>
  );
}

export const heroScene: StoryScene = {
  id: 'hero',
  title: 'Exposure is a claim',
  length: 1.5,
  rests: [0],
  Layer: HeroLayer,
  build: ({ tl, at, q, gl }) => {
    // dolly-through dissolve (measured 0.9 s): camera into the lens, burst, UI blur-out
    glTo(tl, gl, { beam: 0 }, at + 0.45, 0.3);
    glTo(tl, gl, { camZ: 1.8, lensScale: 2, lensY: -0.1 }, at + 0.5, 0.65, 'power3.in');
    glTo(tl, gl, { solidScroll: 0 }, at + 0.85, 0.15);
    glTo(tl, gl, { burst: 1 }, at + 0.85, 0.45, 'power2.out');
    glTo(tl, gl, { tunnel: 0 }, at + 0.8, 0.5);
    glTo(tl, gl, { particles: 0.55 }, at + 1.05, 0.4);
    glTo(tl, gl, { dust: 0.06 }, at + 1.0, 0.45);
    glTo(tl, gl, { camZ: 9, lensScale: 1, lensY: 0 }, at + 1.2, 0.3, 'power2.out');
    fadeOut(tl, q('.hero-out'), at + 0.55, { dur: 0.45, blur: 12, y: -10 });
  },
};
