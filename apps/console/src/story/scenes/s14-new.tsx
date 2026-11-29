/**
 * @module console/story/scenes/s14-new
 * What: S14 "Use it anywhere". Left: the real Flagsmith Feature Health panel that Exposcope wrote (free_shipping_banner
 *       unhealthy, 55/100, XS-01). Right: three copyable one-liners (npx audit, npx MCP server, Docker image), the
 *       measured results beyond the React demo (Firefox, WebKit, Next.js App Router, Node SSR) and links to the npm
 *       package, the results watcher and the issues reported upstream.
 *       Motion: the screenshot and cards rise in; as the chapter ends the whole block slides up and out.
 * Why: The newest work (npm package, MCP one-liner, Feature Health write-back, cross-browser and framework results)
 *      should be visible on the live demo, not only in the README.
 * Data source: README.md (Run it in 2 minutes, Measured, Reported upstream), docs/evidence/feature-health/,
 *              bug-lab/RESULTS.md (cross-browser), docs/evidence/nextjs/ and docs/evidence/ssr/.
 */
import { blockSlideUp, revealIn } from '../engine/helpers';
import type { StoryScene } from '../engine/types';
import { CopyCommand } from './s13-start';
import './s14-new.css';

const REPO = 'https://github.com/devprashant19/exposcope';

const COMMANDS = [
  {
    label: 'Audit any URL, nothing installed',
    cmd: 'npx -y exposcope run --url https://your-app.example.com -f <feature>',
  },
  { label: 'MCP server for your agent', cmd: 'npx -y exposcope mcp' },
  {
    label: 'Or the Docker image',
    cmd: 'docker run --rm ghcr.io/devprashant19/exposcope:1.0.0 run --url https://your-app.example.com -f <feature>',
  },
];

const MEASURED = [
  { name: 'Firefox', detail: 'B1 55 · clean 100', href: `${REPO}/blob/main/bug-lab/RESULTS.md` },
  { name: 'WebKit', detail: 'B1 55 · clean 100', href: `${REPO}/blob/main/bug-lab/RESULTS.md` },
  {
    name: 'Next.js',
    detail: 'App Router · B1 40 · clean 100',
    href: `${REPO}/tree/main/docs/evidence/nextjs`,
  },
  {
    name: 'Node SSR',
    detail: 'XS-13 50 · clean 100',
    href: `${REPO}/tree/main/docs/evidence/ssr`,
  },
];

const LINKS = [
  { label: 'npm package', href: 'https://www.npmjs.com/package/exposcope' },
  { label: 'Results watcher', href: `${REPO}/tree/main/docs/evidence/results-watch` },
  { label: 'Reported upstream', href: `${REPO}#reported-upstream` },
];

function NewLayer() {
  return (
    <div className="nw">
      <div className="nw-bg" aria-hidden />
      <div className="nw-left nw-block">
        <p className="s-label nw-rv">Use it anywhere</p>
        <h2 className="s-display s-l nw-rv">
          The verdict lands <span className="s-amber">in Flagsmith</span>
        </h2>
        <figure className="s-glass nw-shot nw-rv">
          <img
            src="/story/flagsmith-feature-health.png"
            alt="Flagsmith Feature Health for free_shipping_banner: Exposure Integrity Score 55/100, below threshold 80, XS-01: 75% of exposed sessions recorded $flag_exposure without the banner on screen"
            loading="lazy"
          />
          <figcaption>
            Self-hosted Flagsmith 2.295.2 · Feature Health, written by Exposcope behind{' '}
            <code>approve()</code>, Development only
          </figcaption>
        </figure>
      </div>
      <div className="nw-right nw-block">
        <article className="s-glass nw-card">
          <p className="nw-head">Run it</p>
          {COMMANDS.map((c) => (
            <div key={c.cmd} className="nw-cmd">
              <p className="nw-cmd-label">{c.label}</p>
              <CopyCommand cmd={c.cmd} />
            </div>
          ))}
        </article>
        <article className="s-glass nw-card">
          <p className="nw-head">Measured beyond the React demo</p>
          <ul className="nw-chips">
            {MEASURED.map((m) => (
              <li key={m.name}>
                <a href={m.href} target="_blank" rel="noreferrer">
                  <b>{m.name}</b>
                  <span>{m.detail}</span>
                </a>
              </li>
            ))}
          </ul>
          <p className="nw-links">
            {LINKS.map((l) => (
              <a key={l.label} href={l.href} target="_blank" rel="noreferrer">
                {l.label}
                <svg width="12" height="9" viewBox="0 0 14 10" aria-hidden>
                  <path
                    d="M0 5h12M8 1l4 4-4 4"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    fill="none"
                  />
                </svg>
              </a>
            ))}
          </p>
        </article>
      </div>
    </div>
  );
}

export const newScene: StoryScene = {
  id: 'new',
  title: 'Use it anywhere',
  length: 1.0,
  rests: [0.45],
  Layer: NewLayer,
  build: ({ tl, at, len, q }) => {
    tl.fromTo(
      q('.nw-bg'),
      { autoAlpha: 0 },
      { autoAlpha: 1, duration: 0.5, ease: 'power1.out' },
      at,
    );
    revealIn(tl, q('.nw-rv'), at + 0.02, { dur: 0.45, stagger: 0.06 });
    tl.fromTo(
      q('.nw-card'),
      { autoAlpha: 0, y: 80, rotationY: -10, transformPerspective: 1400 },
      { autoAlpha: 1, y: 0, rotationY: 0, duration: 0.55, stagger: 0.1, ease: 'power3.out' },
      at + 0.08,
    );
    blockSlideUp(tl, q('.nw-block'), at + len - 0.42, 0.42);
    tl.to(q('.nw-bg'), { autoAlpha: 0, duration: 0.3 }, at + len - 0.3);
  },
};
