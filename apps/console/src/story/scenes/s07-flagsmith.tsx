/**
 * @module console/story/scenes/s07-flagsmith
 * What: S7 "Where Flagsmith fits", the spine of the story. Four chapters inside the pinned stage behave like a smooth
 *       inner scroll: a tall block glides up through a fade-masked frame (scrubbed, long linear moves), each chapter
 *       title sticks briefly before it leaves, the "(0n)" counter on the right rolls to the next number, a thin vertical
 *       connector line fills as the chain is walked, and each chapter's visual drifts at its own speed (parallax).
 *       Text left, one visual right:
 *       (01) Flags & experiments: the real Flagsmith Cloud experiment page (multivariate flag, metric, 50/50 rollout);
 *       (02) The SDK reports exposures: getExperimentFlag -> $flag_exposure -> POST /api/v1/events, as event JSON;
 *       (03) Flagsmith computes the result: the real Flagsmith Cloud results page (lift, interval, chance to win);
 *       (04) Exposcope audits the claim through Flagsmith itself: CLI, REST API, events, warehouse; 190 / 190 on Cloud.
 * Why: Shows why Flagsmith matters: the experiment result is computed from the exposures Flagsmith receives, so
 *      Exposcope checks those exposures through Flagsmith's own surfaces at every step.
 * Data source: real Flagsmith Cloud screenshots (/story/flagsmith-*.png, docs/evidence/cloud, synthetic demo traffic) and
 *      the Brewbox experiment setup (apps/brewbox/scripts/setup-experiments.sh).
 */
import { Fragment, type ComponentType, type ReactNode } from 'react';
import { fadeOut, revealIn } from '../engine/helpers';
import type { StoryScene } from '../engine/types';
import './s07-flagsmith.css';

/** A real screenshot in a glass frame, cropped to the part that matters (crop in image pixels). */
export function Shot({
  src,
  alt,
  w,
  h,
  crop,
  className = '',
}: {
  src: string;
  alt: string;
  w: number;
  h: number;
  crop?: [number, number, number, number];
  className?: string;
}) {
  const [x, y, cw, ch] = crop ?? [0, 0, w, h];
  return (
    <figure className={`shot ${className}`} style={{ aspectRatio: `${cw} / ${ch}` }}>
      <img
        src={src}
        alt={alt}
        loading="eager"
        decoding="async"
        style={{
          width: `${(w / cw) * 100}%`,
          left: `${(-x / cw) * 100}%`,
          top: `${(-y / ch) * 100}%`,
        }}
      />
      <span className="shot-sweep" aria-hidden />
    </figure>
  );
}

function VisFlag() {
  return (
    <div className="fs-vis">
      <Shot
        src="/story/flagsmith-experiment.png"
        w={1910}
        h={846}
        crop={[372, 140, 1528, 560]}
        alt="Flagsmith Cloud experiment page: feature flag free_shipping_banner, primary metric Checkout Completed (should increase), rollout 100% split Control 50% and banner 50%."
      />
      <p className="fs-cap">
        Flagsmith Cloud · experiment for the multivariate flag free_shipping_banner
      </p>
    </div>
  );
}

const K = ({ children }: { children: ReactNode }) => <span className="fs-k">{children}</span>;
const V = ({ children, claim }: { children: ReactNode; claim?: boolean }) => (
  <span className={claim ? 'fs-v s-amber' : 'fs-v'}>{children}</span>
);

function VisEvent() {
  return (
    <div className="fs-vis">
      <div className="fs-mock s-glass">
        <div
          className="fs-flow"
          role="list"
          aria-label="From the SDK call to Flagsmith's events API"
        >
          <span role="listitem">
            <code>getExperimentFlag()</code>
          </span>
          <span role="listitem" className="is-claim">
            <code>$flag_exposure</code>
          </span>
          <span role="listitem">
            <code>POST /api/v1/events</code>
          </span>
          <i className="fs-flow-dot" aria-hidden />
        </div>
        <pre className="fs-json" aria-label="Event batch sent by the Flagsmith JS SDK">
          {'{ '}
          <K>"events"</K>
          {': [{\n    '}
          <K>"event"</K>: <V claim>"$flag_exposure"</V>
          {',\n    '}
          <K>"feature_name"</K>: <V>"free_shipping_banner"</V>
          {',\n    '}
          <K>"identifier"</K>: <V>"xs-run-7"</V>
          {',\n    '}
          <K>"value"</K>: <V>"banner"</V>
          {'\n}] }'}
        </pre>
      </div>
      <p className="fs-cap">Flagsmith JS SDK · one event batch, as sent</p>
    </div>
  );
}

function VisResult() {
  return (
    <div className="fs-vis">
      <Shot
        src="/story/flagsmith-results.png"
        w={1907}
        h={846}
        crop={[372, 40, 1520, 770]}
        alt="Flagsmith Cloud results: 380 users enrolled, winning variation banner, 77% chance to be best, lift +29.4% with a 95% credible interval from −48.5% to +107.3%; 190 exposures per variant."
      />
      <p className="fs-cap">Flagsmith Cloud · /results/ · synthetic demo traffic</p>
    </div>
  );
}

const AUDIT_ROWS = [
  { via: 'CLI', code: 'flagsmith evaluate|free_shipping_banner|--identity xs-run-7' },
  { via: 'REST API', code: 'GET …/experiments/{id}/exposures/' },
  { via: 'Events', code: 'POST /api/v1/events' },
  { via: 'Warehouse', code: 'experimentation_sdkexperimentationevent' },
];

function VisAudit() {
  return (
    <div className="fs-vis fs-vis-stack">
      <Shot
        className="fs-back"
        src="/story/flagsmith-exposures.png"
        w={1897}
        h={852}
        crop={[372, 250, 1520, 545]}
        alt="Flagsmith Cloud exposures chart: enrolment over time reaching 190 identities in each variant (50% each)."
      />
      <div className="fs-mock fs-front s-glass">
        <ul className="fs-audit">
          {AUDIT_ROWS.map((r) => (
            <li key={r.via}>
              <span className="fs-tick" aria-hidden>
                <svg viewBox="0 0 12 12">
                  <path
                    d="M2.5 6.4l2.2 2.2 4.8-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                  />
                </svg>
              </span>
              <span className="fs-via">{r.via}</span>
              <code>
                {r.code.split('|').map((part, i) => (
                  <Fragment key={part}>
                    {i > 0 ? ' ' : ''}
                    <span className="fs-nowrap">{part}</span>
                  </Fragment>
                ))}
              </code>
            </li>
          ))}
        </ul>
        <div className="fs-match">
          <b>
            190<span>/</span>190
          </b>
          <p>identities per arm in Flagsmith Cloud's /exposures/, exactly as planned</p>
        </div>
      </div>
    </div>
  );
}

const CHAPTERS: { n: string; title: string[]; body: ReactNode; Vis: ComponentType }[] = [
  {
    n: '01',
    title: ['Flags &', 'experiments'],
    body: (
      <>
        The flag, its variants, a metric and the experiment all live in Flagsmith. It enrols
        identities and splits them 50 / 50.
      </>
    ),
    Vis: VisFlag,
  },
  {
    n: '02',
    title: ['The SDK reports', 'exposures'],
    body: (
      <>
        <span className="s-code">getExperimentFlag</span> makes the SDK send a{' '}
        <span className="s-code">$flag_exposure</span>. That event is <b>the claim</b>: this visitor
        was exposed.
      </>
    ),
    Vis: VisEvent,
  },
  {
    n: '03',
    title: ['Flagsmith computes', 'the result'],
    body: (
      <>
        Lift, credible interval and chance to win come from <b>exposed identities only</b>. The
        result is as true as the exposures behind it.
      </>
    ),
    Vis: VisResult,
  },
  {
    n: '04',
    title: ['Exposcope audits', 'the claim'],
    body: (
      <>
        Exposcope checks it <b>through Flagsmith itself</b>: the CLI, the REST API, the events and
        the warehouse.
      </>
    ),
    Vis: VisAudit,
  },
];

function FlagsmithLayer() {
  return (
    <div className="fs">
      <div className="fs-bg" aria-hidden />
      <div className="fs-top">
        <div className="fs-intro">
          <p className="s-label">Built on Flagsmith</p>
          <h2 className="s-display s-m">Where Flagsmith fits</h2>
        </div>
        <div className="fs-count" aria-hidden>
          <span className="fs-count-mask">
            {CHAPTERS.map((c) => (
              <span key={c.n} className="fs-n">
                ({c.n})
              </span>
            ))}
          </span>
          <span className="fs-count-of">/ 04</span>
        </div>
      </div>
      <div className="fs-frame">
        <span className="fs-line" aria-hidden>
          <i className="fs-line-fill" />
        </span>
        <div className="fs-block">
          {CHAPTERS.map((c) => (
            <section key={c.n} className="fs-sec" aria-label={`${c.n}. ${c.title.join(' ')}`}>
              <div className="fs-head-wrap">
                <div className="fs-head">
                  <span className="fs-sec-n">({c.n})</span>
                  <h3 className="s-display fs-title">
                    {c.title.map((t) => (
                      <span key={t}>{t}</span>
                    ))}
                  </h3>
                  <p className="s-body fs-text">{c.body}</p>
                </div>
              </div>
              <span className="fs-node" aria-hidden />
              <div className="fs-vis-wrap">
                <c.Vis />
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

/** inner-scroll moves (scroll units from the chapter start) and their length */
const MOVES = [0.62, 1.32, 2.02];
const D = 0.44;
const LIT = {
  backgroundColor: 'rgba(255, 176, 32, 1)',
  boxShadow: '0 0 14px rgba(255, 176, 32, 0.8)',
};

export const flagsmithScene: StoryScene = {
  id: 'flagsmith',
  title: 'Where Flagsmith fits',
  length: 3.0,
  rests: [0.135, 0.393, 0.627, 0.86],
  Layer: FlagsmithLayer,
  build: ({ tl, at, len, q }) => {
    const wide = window.innerWidth > 760;
    const heads = q('.fs-head-wrap');
    const nodes = q('.fs-node');
    const nums = q('.fs-n');
    const vis = q('.fs-vis-wrap');

    // enter: the warm light, the heading, then the frame settles out of a slight 3D tilt
    tl.fromTo(
      q('.fs-bg'),
      { autoAlpha: 0 },
      { autoAlpha: 1, duration: 0.4, ease: 'power1.out' },
      at,
    );
    revealIn(tl, q('.fs-intro > *, .fs-count'), at + 0.02, { stagger: 0.06 });
    tl.fromTo(
      q('.fs-frame'),
      { autoAlpha: 0, y: 70, rotationX: 8, transformPerspective: 1400, transformOrigin: '50% 0%' },
      { autoAlpha: 1, y: 0, rotationX: 0, duration: 0.45, ease: 'expo.out' },
      at + 0.06,
    );
    tl.fromTo(
      q('.fs-line'),
      { scaleY: 0 },
      { scaleY: 1, duration: 0.4, ease: 'power2.out' },
      at + 0.1,
    );
    // a light sweep crosses the first screenshot as it lands
    tl.fromTo(
      q('.fs-sec:first-child .shot-sweep'),
      { xPercent: -120, x: 0 },
      { xPercent: 260, x: 0, duration: 0.3, ease: 'power1.inOut' },
      at + 0.06,
    );

    // the counter: (01) visible, the others wait below the mask
    tl.set(nums.slice(1), { yPercent: 105, autoAlpha: 0 }, at);
    // the connector line fills across the whole walk
    tl.fromTo(
      q('.fs-line-fill'),
      { scaleY: 0.04 },
      { scaleY: 1, duration: MOVES[2]! + D - 0.1, ease: 'none' },
      at + 0.1,
    );
    tl.to(nodes[0]!, { ...LIT, duration: 0.12 }, at + 0.25);

    MOVES.forEach((m, k) => {
      const s = at + m;
      // the block glides up one frame (linear, so the sticky title can hold exactly)
      tl.to(q('.fs-block'), { yPercent: -25 * (k + 1), duration: D, ease: 'none' }, s);
      // the outgoing title sticks for the first ~45% of the move, then lets go and fades
      if (wide) tl.to(heads[k]!, { yPercent: 45, duration: D * 0.45, ease: 'none' }, s);
      tl.to(
        heads[k]!,
        { autoAlpha: 0, filter: 'blur(8px)', duration: D * 0.35, ease: 'power1.in' },
        s + (wide ? D * 0.36 : 0),
      );
      // the (0n) counter rolls in the middle of the move; the next node lights
      tl.to(
        nums[k]!,
        { yPercent: -105, autoAlpha: 0, duration: 0.18, ease: 'power2.in' },
        s + D * 0.38,
      );
      tl.to(
        nums[k + 1]!,
        { yPercent: 0, autoAlpha: 1, duration: 0.2, ease: 'power2.out' },
        s + D * 0.5,
      );
      tl.to(nodes[k + 1]!, { ...LIT, duration: 0.1 }, s + D * 0.7);
    });

    // parallax: each visual drifts at its own speed while its chapter passes
    vis.forEach((v, k) => {
      const from = k === 0 ? at : at + MOVES[k - 1]!;
      const to = k === 3 ? at + len : at + MOVES[k]! + D;
      tl.fromTo(
        v,
        { yPercent: k === 0 ? 0 : wide ? 9 : 18 },
        {
          yPercent: k === 3 ? -1 : wide ? -9 : -18,
          duration: to - from,
          ease: 'none',
          immediateRender: false,
        },
        from,
      );
    });
    // (04) the back screenshot drifts slower than the audit card in front of it
    tl.fromTo(
      q('.fs-back'),
      { yPercent: 14 },
      { yPercent: -10, duration: len - MOVES[2]!, ease: 'none' },
      at + MOVES[2]!,
    );
    tl.fromTo(
      q('.fs-tick'),
      { scale: 0, autoAlpha: 0 },
      { scale: 1, autoAlpha: 1, duration: 0.24, stagger: 0.05, ease: 'back.out(2)' },
      at + MOVES[2]! + D * 0.6,
    );

    // leave
    fadeOut(tl, q('.fs-top, .fs-frame'), at + len - 0.28, { dur: 0.26 });
    tl.to(q('.fs-bg'), { autoAlpha: 0, duration: 0.28 }, at + len - 0.28);
  },
};
