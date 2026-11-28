/**
 * @module console/story/scenes/s05-steps
 * What: S5 "How it works". Two columns. Left: kicker, the big two-line heading "Crawl. Compare. / Fix.", one line, and
 *       the step counter "01/03" with a three-segment bar. Right: a vertical beam of light falls onto a stack of three
 *       glass cards, each with a visual: 01 Crawl as real Flagsmith identities (the real Brewbox store from a crawl with
 *       the identities that opened it), 02 Compare every $flag_exposure with the screen (the real full-page X-ray: the
 *       banner far below the viewport, with the visibility readout), 03 Fix with your approval (the codemod diff and
 *       the re-crawl → parity → approve() → draft PR gate). Tool chips (Playwright, Flagsmith CLI, SDK tracer, Draft PR)
 *       float at the card's corners and bob on real time.
 *       Motion (scrubbed): the beam grows down; card 01 rises into the light with 02 and 03 stacked behind; then the stack
 *       flip: the front card tips back (rotateX 0 → 35°) and flies up and away (−60vh, fade, ease-in), the next card
 *       slides forward; the counter rolls, the bar fills, and the chips used by that step light up. One snap rest per
 *       step. Leave: blur out, the beam retracts upward. The GL field is not touched.
 * Why: The method in three steps, one at a time, each with what it actually looks like.
 * Data source: static images from a real crawl (/story/store-at-exposure.png, /story/store-full.png).
 */
import { fadeOut, revealIn, rollSwap } from '../engine/helpers';
import type { StoryScene } from '../engine/types';
import './s05-steps.css';

const CHIPS = [
  { id: 'playwright', label: 'Playwright' },
  { id: 'tracer', label: 'SDK tracer' },
  { id: 'cli', label: 'Flagsmith CLI' },
  { id: 'pr', label: 'Draft PR' },
];
/** chips lit per step */
const LIT = [['playwright', 'cli'], ['tracer'], ['pr']];

function Check() {
  return (
    <svg viewBox="0 0 12 12" aria-hidden>
      <path
        d="M2.5 6.2l2.2 2.2 4.8-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function MediaCrawl() {
  return (
    <div className="steps-media media-crawl">
      <img
        src="/story/store-at-exposure.png"
        alt="The Brewbox store as a crawled Flagsmith identity sees it"
        loading="eager"
        decoding="async"
      />
      <ul className="media-ids" aria-label="Identities used by the crawl">
        <li>
          <code>xs-run-1</code>
          <span>control · no scroll</span>
        </li>
        <li>
          <code>xs-run-2</code>
          <span>banner · mobile</span>
        </li>
        <li>
          <code>xs-run-3</code>
          <span>banner · 3 s bounce</span>
        </li>
      </ul>
    </div>
  );
}

function MediaCompare() {
  return (
    <div className="steps-media media-compare">
      <div className="media-page">
        <img
          src="/story/store-full.png"
          alt="Full page of the store: the banner sits far below the first screen"
          loading="eager"
          decoding="async"
        />
        <span className="media-viewport">
          <em>viewport</em>
        </span>
      </div>
      <dl className="media-read">
        <div>
          <dt>flag</dt>
          <dd>
            <code>free_shipping_banner</code>
          </dd>
        </div>
        <div>
          <dt className="is-code">$flag_exposure</dt>
          <dd className="is-a">sent at page load</dd>
        </div>
        <div>
          <dt>on screen</dt>
          <dd className="is-r">
            <code>0% · 0 ms</code>
          </dd>
        </div>
        <div>
          <dt>verdict</dt>
          <dd className="is-r">exposed, not seen</dd>
        </div>
      </dl>
    </div>
  );
}

function MediaFix() {
  return (
    <div className="steps-media media-fix">
      <pre className="media-diff">
        <code>
          <span className="del">
            {'- useEffect(() => { flagsmith.getExperimentFlag(FLAG) }, [])'}
          </span>
          <span className="add">{'+ useExposureOnView(flagsmith, FLAG, bannerRef)'}</span>
        </code>
      </pre>
      <ol className="media-gate">
        <li>
          <Check />
          re-crawl
        </li>
        <li>
          <Check />
          parity check
        </li>
        <li className="is-gate">
          <code>approve()</code>
        </li>
        <li className="is-pr">draft PR</li>
      </ol>
    </div>
  );
}

const STEPS = [
  {
    n: '01',
    title: 'Crawl as real Flagsmith identities',
    body: 'A real browser opens your app as Flagsmith identities, in six behaviour profiles.',
    code: '$ flagsmith evaluate <flag> --identity xs-run-n',
    Media: MediaCrawl,
  },
  {
    n: '02',
    title: 'Compare every $flag_exposure with the screen',
    body: 'Each exposure is matched with what the browser showed: at least 50% in view for 500 ms.',
    code: 'visible ≥ 50% · ≥ 500 ms · SDK call tracer',
    Media: MediaCompare,
  },
  {
    n: '03',
    title: 'Fix with your approval',
    body: 'A codemod moves the exposure, re-crawls and checks parity. Nothing is written until approve().',
    code: 'codemod → re-crawl → parity → approve() → draft PR',
    Media: MediaFix,
  },
];

function StepsLayer() {
  return (
    <div className="steps">
      <header className="steps-text">
        <p className="s-label">How it works</p>
        <h2 className="s-display steps-heading">
          <span>Crawl. Compare.</span>
          <span>Fix.</span>
        </h2>
        <p className="steps-lede">
          Three steps, run against your real Flagsmith project. You stay in charge of every change.
        </p>
        <div className="steps-progress" aria-hidden>
          <span className="steps-count">
            <span className="steps-count-roll">
              {STEPS.map((s) => (
                <span key={s.n} className="steps-count-n">
                  {s.n}
                </span>
              ))}
            </span>
            <span className="steps-count-of">/03</span>
          </span>
          <span className="steps-bar">
            {STEPS.map((s) => (
              <i key={s.n} />
            ))}
          </span>
        </div>
      </header>

      <div className="steps-visual">
        <div className="steps-stage">
          <div className="steps-beam" aria-hidden>
            <i className="steps-beam-core" />
            <i className="steps-beam-pool" />
          </div>
          <ol className="steps-stack">
            {STEPS.map((s, i) => (
              <li key={s.n} className="steps-card" style={{ zIndex: STEPS.length - i }}>
                <div className="steps-inner">
                  <s.Media />
                  <div className="steps-copy">
                    <span className="steps-n">{s.n}</span>
                    <h3 className="steps-title-card">
                      {s.title
                        .split('$flag_exposure')
                        .flatMap((part, k) =>
                          k === 0 ? [part] : [<code key={k}>$flag_exposure</code>, part],
                        )}
                    </h3>
                    <p className="steps-body">{s.body}</p>
                    <pre className="steps-code">
                      <code>{s.code}</code>
                    </pre>
                  </div>
                </div>
              </li>
            ))}
          </ol>
          <ul className="steps-chips" aria-label="Tools involved">
            {CHIPS.map((c) => (
              <li key={c.id} className={`steps-chip chip-${c.id}`}>
                <span>
                  <i />
                  {c.label}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

// Timeline, in units from the chapter start (length 2.4)
const LEN = 2.4;
const T_CARD = 0.2;
const T_FLIP = [0.86, 1.52];
const FLIP = 0.34;
const T_LEAVE = 2.1;
const REST = [0.62, 1.3, 1.96];

export const stepsScene: StoryScene = {
  id: 'steps',
  title: 'How Exposcope checks it',
  length: LEN,
  rests: REST.map((t) => t / LEN),
  Layer: StepsLayer,
  build: ({ tl, at, q }) => {
    const cards = q('.steps-card');
    const inners = q('.steps-inner');
    const nums = q('.steps-count-n');
    const segs = q('.steps-bar i');
    const chips = q('.steps-chip');
    const litOpacity = (k: number) => (i: number) => (LIT[k]!.includes(CHIPS[i]!.id) ? 1 : 0.35);

    tl.set([nums[1], nums[2]], { autoAlpha: 0 }, 0);
    tl.set([inners[1], inners[2]], { autoAlpha: 0 }, 0);

    // text first, then the beam falls and a pool of light forms where it meets the card
    revealIn(tl, q('.steps-text > *'), at + 0.04, { dur: 0.36, blur: 14, y: 34, stagger: 0.07 });
    tl.fromTo(
      q('.steps-beam-core'),
      { scaleY: 0 },
      { scaleY: 1, duration: 0.34, ease: 'power2.out' },
      at + 0.04,
    );
    tl.fromTo(
      q('.steps-beam-pool'),
      { autoAlpha: 0, scale: 0.4 },
      { autoAlpha: 1, scale: 1, duration: 0.3, ease: 'expo.out' },
      at + 0.26,
    );

    // card 01 rises into the light; 02 and 03 settle behind it as a stack (origin bottom so their edges peek out)
    tl.fromTo(
      cards[0]!,
      { y: '60vh', autoAlpha: 0, rotationX: -14 },
      { y: 0, autoAlpha: 1, rotationX: 0, duration: 0.4, ease: 'expo.out' },
      at + T_CARD,
    );
    tl.fromTo(
      cards.slice(1),
      { y: '60vh', autoAlpha: 0, scale: (i: number) => 0.94 - i * 0.06 },
      {
        y: (i: number) => 16 + i * 16,
        autoAlpha: 1,
        scale: (i: number) => 0.94 - i * 0.06,
        duration: 0.4,
        ease: 'expo.out',
      },
      at + T_CARD + 0.08,
    );
    tl.fromTo(
      chips,
      { autoAlpha: 0 },
      { autoAlpha: litOpacity(0), duration: 0.3 },
      at + T_CARD + 0.2,
    );
    tl.fromTo(
      segs[0]!,
      { scaleX: 0 },
      { scaleX: 1, duration: 0.24, ease: 'power2.out' },
      at + T_CARD + 0.2,
    );

    // the stack flip, twice
    T_FLIP.forEach((t, k) => {
      const f = at + t;
      tl.to(
        cards[k]!,
        { rotationX: 35, y: '-60vh', autoAlpha: 0, duration: FLIP, ease: 'power2.in' },
        f,
      );
      tl.to(cards[k + 1]!, { y: 0, scale: 1, duration: FLIP, ease: 'power2.inOut' }, f + 0.06);
      tl.to(inners[k + 1]!, { autoAlpha: 1, duration: 0.18 }, f + 0.18);
      if (cards[k + 2])
        tl.to(cards[k + 2]!, { y: 16, scale: 0.94, duration: FLIP, ease: 'power2.inOut' }, f + 0.1);
      rollSwap(tl, nums[k]!, nums[k + 1]!, f + 0.08, 0.28);
      tl.fromTo(
        segs[k + 1]!,
        { scaleX: 0 },
        { scaleX: 1, duration: 0.24, ease: 'power2.out' },
        f + 0.12,
      );
      tl.to(chips, { opacity: litOpacity(k + 1), duration: 0.18 }, f + 0.16);
    });

    // leave: blur everything out, the beam retracts upward
    fadeOut(tl, q('.steps-text, .steps-stack, .steps-chips'), at + T_LEAVE, {
      dur: 0.26,
      blur: 12,
    });
    tl.to(q('.steps-beam-pool'), { autoAlpha: 0, duration: 0.15 }, at + T_LEAVE);
    tl.to(
      q('.steps-beam-core'),
      { scaleY: 0, transformOrigin: '50% 0%', duration: 0.24, ease: 'power2.in' },
      at + T_LEAVE + 0.04,
    );
  },
};
