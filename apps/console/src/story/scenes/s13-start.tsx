/**
 * @module console/story/scenes/s13-start
 * What: S13 "Try it in 60 seconds". Two glass cards: "Console with real runs" (`pnpm demo:replay`) and "Full stack"
 *       (`docker compose -f infra/docker-compose.demo.yml up`), each with a copy button (navigator.clipboard, falling
 *       back to selecting the command and `execCommand('copy')`), plus "Open the console" (/audits).
 *       Motion: heading and cards rise in; as the chapter ends the whole block slides up and out.
 * Why: The shortest path from "interesting" to "running on my machine".
 * Data source: README.md (Try it, Docker demo).
 */
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { blockSlideUp, revealIn } from '../engine/helpers';
import type { StoryScene } from '../engine/types';
import './s13-start.css';

const CARDS = [
  {
    n: '01',
    title: 'Console with real runs',
    cmd: 'pnpm demo:replay',
    body: 'Builds once, then serves the console over the bundled real Flagsmith runs.',
    needs: 'Node 22 · pnpm 10',
  },
  {
    n: '02',
    title: 'Full stack',
    cmd: 'docker compose -f infra/docker-compose.demo.yml up',
    body: 'Boots self-hosted Flagsmith, the Brewbox store and one real audit of a planted bug, then keeps the console up.',
    needs: 'Docker · about 4 GB of images on the first run',
  },
];

export function CopyCommand({ cmd }: { cmd: string }) {
  const codeRef = useRef<HTMLElement>(null);
  const [state, setState] = useState<'idle' | 'copied' | 'selected'>('idle');
  const done = (s: 'copied' | 'selected') => {
    setState(s);
    window.setTimeout(() => setState('idle'), 1800);
  };
  const fallback = () => {
    const el = codeRef.current;
    const sel = window.getSelection();
    if (!el || !sel) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    done(ok ? 'copied' : 'selected');
  };
  const copy = () => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(cmd).then(() => done('copied'), fallback);
    } else fallback();
  };
  return (
    <div className="st-cmd">
      <span className="st-prompt" aria-hidden>
        $
      </span>
      <code ref={codeRef}>{cmd}</code>
      <button
        type="button"
        className={`st-copy ${state !== 'idle' ? 'is-done' : ''}`}
        onClick={copy}
        aria-label={`Copy command: ${cmd}`}
      >
        {state === 'idle' ? (
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
            <rect
              x="4.5"
              y="4.5"
              width="8"
              height="8"
              rx="1.6"
              stroke="currentColor"
              strokeWidth="1.3"
              fill="none"
            />
            <path
              d="M9.5 2.5v-.2A1.3 1.3 0 0 0 8.2 1H2.3A1.3 1.3 0 0 0 1 2.3v5.9a1.3 1.3 0 0 0 1.3 1.3h.2"
              stroke="currentColor"
              strokeWidth="1.3"
              fill="none"
            />
          </svg>
        ) : (
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
            <path d="M2 7.5l3 3 7-7" stroke="currentColor" strokeWidth="1.6" fill="none" />
          </svg>
        )}
        <span>{state === 'copied' ? 'Copied' : state === 'selected' ? 'Selected' : 'Copy'}</span>
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {state === 'copied'
          ? 'Command copied'
          : state === 'selected'
            ? 'Command selected, press Ctrl+C to copy'
            : ''}
      </span>
    </div>
  );
}

function StartLayer() {
  return (
    <div className="start">
      <div className="start-bg" aria-hidden />
      <div className="start-text st-block">
        <p className="s-label st-rv">Start</p>
        <h2 className="s-display s-l st-rv">
          Try it in <span className="s-amber">60&nbsp;seconds</span>
        </h2>
        <p className="s-body st-rv">
          One command for the console over <b>real runs</b>, one for the <b>whole stack</b> with
          self-hosted Flagsmith.
        </p>
        <div className="start-cta st-rv">
          <Link to="/audits" className="s-btn">
            Open the console
            <svg width="14" height="10" viewBox="0 0 14 10" aria-hidden>
              <path d="M0 5h12M8 1l4 4-4 4" stroke="currentColor" strokeWidth="1.6" fill="none" />
            </svg>
          </Link>
        </div>
      </div>
      <div className="start-cards st-block">
        {CARDS.map((c) => (
          <article key={c.n} className="s-glass start-card">
            <p className="start-card-head">
              <span className="st-n">{c.n}</span> {c.title}
            </p>
            <CopyCommand cmd={c.cmd} />
            <p className="s-body">{c.body}</p>
            <p className="st-needs">{c.needs}</p>
          </article>
        ))}
      </div>
    </div>
  );
}

export const startScene: StoryScene = {
  id: 'start',
  title: 'Try it in 60 seconds',
  length: 1.0,
  rests: [0.45],
  Layer: StartLayer,
  build: ({ tl, at, len, q }) => {
    tl.fromTo(
      q('.start-bg'),
      { autoAlpha: 0 },
      { autoAlpha: 1, duration: 0.5, ease: 'power1.out' },
      at,
    );
    revealIn(tl, q('.st-rv'), at + 0.02, { dur: 0.45, stagger: 0.06 });
    tl.fromTo(
      q('.start-card'),
      { autoAlpha: 0, y: 80, rotationY: -10, transformPerspective: 1400 },
      { autoAlpha: 1, y: 0, rotationY: 0, duration: 0.55, stagger: 0.1, ease: 'power3.out' },
      at + 0.08,
    );
    // the block slides up and out as the chapter ends
    blockSlideUp(tl, q('.st-block'), at + len - 0.42, 0.42);
    tl.to(q('.start-bg'), { autoAlpha: 0, duration: 0.3 }, at + len - 0.3);
  },
};
