/**
 * @module console/story/scenes/s16-faq
 * What: S16, the last screen: FAQ, then the site footer.
 *       FAQ: heading left, an accessible accordion right
 *       (button + region, aria-expanded / aria-controls; 300 ms open/close) with five questions; rows stagger in 60 ms.
 *       Footer (scrolls up into view as the chapter continues): a large amber radial bloom bottom-right, the wordmark
 *       and one line, link columns (Console, Docs on GitHub, Project), the tagline "Exposure is a claim — we check it"
 *       repeated large (solid, amber outline, faint outline; the lines slide against each other), the MIT licence line
 *       and a round "Back to top" button (smooth scroll to 0).
 * Why: Answers the questions judges ask before they trust a tool, then ends the page like a finished website.
 * Data source: README.md (Human Approval Gate & Safety, Flagsmith Cloud evidence, Credits & License).
 */
import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Mark } from '../chrome';
import { revealIn } from '../engine/helpers';
import type { StoryScene } from '../engine/types';
import './s16-faq.css';

const REPO = 'https://github.com/devprashant19/exposcope';
const DOC = (p: string) => `${REPO}/blob/main/${p}`;

const FAQ: { q: string; a: ReactNode }[] = [
  {
    q: 'Does it need Flagsmith?',
    a: (
      <>
        Yes. Exposcope audits <b>Flagsmith Experimentation</b>: it plans identities with the
        Flagsmith CLI, traces the SDK&rsquo;s <code>$flag_exposure</code> calls, and cross-checks
        Flagsmith&rsquo;s own exposures and results.
      </>
    ),
  },
  {
    q: 'Does it work on Flagsmith Cloud?',
    a: (
      <>
        Yes, on <b>Cloud and self-hosted</b>. On Cloud the cross-check uses the{' '}
        <code>/exposures/</code> API; self-hosted can also read the warehouse rows. In the Cloud
        evidence run Flagsmith matched the planned identities exactly, 190 per arm.
      </>
    ),
  },
  {
    q: 'Does it change my experiments or push code?',
    a: (
      <>
        Never without a <b>typed approval</b>. Every git push, pull request and Flagsmith change
        goes through an <code>approve()</code> gate that previews the payload and defaults to No. In
        CI it is read-only: the GitHub Action and the MCP server never write.
      </>
    ),
  },
  {
    q: 'Are the corrected numbers statistically significant?',
    a: (
      <>
        No. The corrected lift <code>Δ / (1 − d)</code> is labelled an <b>estimate</b> of the effect
        among people who actually saw the variant, not a significance-tested result.
      </>
    ),
  },
  {
    q: 'Does it use real user data?',
    a: (
      <>
        No. It crawls with <b>synthetic identities only</b> (<code>xs-&lt;run&gt;-&lt;n&gt;</code>)
        and refuses email-like IDs. Keys are masked in every report, log and MCP response.
      </>
    ),
  },
];

const COLS: { title: string; links: { label: string; href: string; ext?: boolean }[] }[] = [
  {
    title: 'Console',
    links: [
      { label: 'Audits', href: '/audits' },
      { label: 'Live stream', href: '/live' },
      { label: 'Bug-lab', href: '/lab' },
      { label: 'How it breaks', href: '/how' },
    ],
  },
  {
    title: 'Docs on GitHub',
    links: [
      { label: 'Repository', href: REPO, ext: true },
      { label: 'How it works', href: DOC('docs/how-it-works.md'), ext: true },
      { label: 'Findings XS-01…14', href: DOC('docs/findings.md'), ext: true },
      { label: 'Flagsmith integration', href: DOC('docs/flagsmith.md'), ext: true },
    ],
  },
  {
    title: 'Project',
    links: [
      { label: 'Validation', href: DOC('docs/validation.md'), ext: true },
      { label: 'Decisions log', href: DOC('DECISIONS.md'), ext: true },
      { label: 'FAQ', href: DOC('docs/faq.md'), ext: true },
      { label: 'MIT License', href: DOC('LICENSE'), ext: true },
    ],
  },
];

function Accordion() {
  const base = useId().replace(/:/g, '');
  const [open, setOpen] = useState<number | null>(0);
  return (
    <ul className="faq-list">
      {FAQ.map((f, i) => {
        const isOpen = open === i;
        return (
          <li key={f.q} className={`faq-row ${isOpen ? 'is-open' : ''}`}>
            <h3>
              <button
                type="button"
                id={`${base}-q${i}`}
                aria-expanded={isOpen}
                aria-controls={`${base}-a${i}`}
                onClick={() => setOpen(isOpen ? null : i)}
              >
                <span className="faq-n">{String(i + 1).padStart(2, '0')}</span>
                <span className="faq-q">{f.q}</span>
                <span className="faq-icon" aria-hidden />
              </button>
            </h3>
            <div
              id={`${base}-a${i}`}
              role="region"
              aria-labelledby={`${base}-q${i}`}
              className="faq-a"
            >
              <div>
                <p>{f.a}</p>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function ExtLink({ href, ext, children }: { href: string; ext?: boolean; children: ReactNode }) {
  if (!ext)
    return (
      <Link to={href} className="ft-link">
        {children}
      </Link>
    );
  return (
    <a href={href} className="ft-link" target="_blank" rel="noreferrer">
      {children}
      <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden>
        <path d="M2 8l6-6M3.5 2H8v4.5" stroke="currentColor" strokeWidth="1.3" fill="none" />
      </svg>
    </a>
  );
}

function Footer() {
  return (
    <footer className="ft">
      <div className="ft-bloom" aria-hidden />
      <div className="ft-top">
        <div className="ft-brand ft-rv">
          <span className="ft-wordmark">
            <Mark size={30} />
            Exposcope
          </span>
          <p>
            Exposure audits for Flagsmith Experimentation. Every counted exposure, checked against
            what a real browser showed.
          </p>
          <div className="ft-ctas">
            <Link to="/audits" className="s-btn">
              Open the console
            </Link>
            <a href={REPO} className="s-btn ghost" target="_blank" rel="noreferrer">
              GitHub
            </a>
          </div>
        </div>
        <nav className="ft-cols" aria-label="Footer">
          {COLS.map((c) => (
            <div key={c.title} className="ft-col ft-rv">
              <p className="ft-col-title">{c.title}</p>
              <ul>
                {c.links.map((l) => (
                  <li key={l.label}>
                    <ExtLink href={l.href} ext={l.ext}>
                      {l.label}
                    </ExtLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="ft-tag">
        <p className="sr-only">Exposure is a claim — we check it</p>
        <p className="ft-line ft-line-1" aria-hidden>
          Exposure is a claim — we check it
        </p>
        <p className="ft-line ft-line-2" aria-hidden>
          Exposure is a claim — we check it
        </p>
        <p className="ft-line ft-line-3" aria-hidden>
          Exposure is a claim — we check it
        </p>
      </div>
      <div className="ft-bottom">
        <p>
          © 2026 Exposcope · MIT License · Built for Toggle Wars, the Flagsmith Experimentation
          hackathon · Uses Flagsmith (BSD-3-Clause)
        </p>
        <button
          type="button"
          className="ft-top-btn"
          onClick={() => window.dispatchEvent(new CustomEvent('story:jump', { detail: 'hero' }))}
          aria-label="Back to top"
        >
          <svg width="14" height="16" viewBox="0 0 14 16" aria-hidden>
            <path
              d="M7 15V2M1.5 7.5L7 2l5.5 5.5"
              stroke="currentColor"
              strokeWidth="1.6"
              fill="none"
            />
          </svg>
        </button>
      </div>
    </footer>
  );
}

function FaqLayer() {
  return (
    <div className="faq">
      <div className="faq-track">
        <section className="faq-panel" aria-label="Frequently asked questions">
          <div className="faq-bg" aria-hidden />
          <div className="faq-text">
            <p className="s-label fq-rv">Questions</p>
            <h2 className="s-display s-l fq-rv">
              Before you <br />
              ask
            </h2>
            <p className="s-body fq-rv">
              What judges and teams ask first. More in the{' '}
              <a href={DOC('docs/faq.md')} target="_blank" rel="noreferrer">
                FAQ
              </a>
              .
            </p>
          </div>
          <Accordion />
        </section>
        <Footer />
      </div>
    </div>
  );
}

export const faqScene: StoryScene = {
  id: 'faq',
  title: 'FAQ',
  length: 2.0,
  rests: [0.22, 1],
  Layer: FaqLayer,
  build: ({ tl, at, q }) => {
    tl.fromTo(
      q('.faq-bg'),
      { autoAlpha: 0 },
      { autoAlpha: 1, duration: 0.5, ease: 'power1.out' },
      at,
    );
    revealIn(tl, q('.fq-rv'), at + 0.04, { dur: 0.45, stagger: 0.06 });
    // rows stagger in 60 ms apart (≈ 0.045 units)
    tl.fromTo(
      q('.faq-row'),
      { autoAlpha: 0, y: 30 },
      { autoAlpha: 1, y: 0, duration: 0.45, stagger: 0.045, ease: 'power3.out' },
      at + 0.1,
    );

    // the footer rises into view
    tl.to(q('.faq-track'), { yPercent: -50, duration: 0.8, ease: 'power2.inOut' }, at + 0.95);
    revealIn(tl, q('.ft-rv'), at + 1.3, { dur: 0.45, stagger: 0.06 });
    tl.fromTo(
      q('.ft-bloom'),
      { autoAlpha: 0, scale: 0.6 },
      { autoAlpha: 1, scale: 1, duration: 0.8, ease: 'power2.out' },
      at + 1.1,
    );
    tl.fromTo(
      q('.ft-line-1'),
      { xPercent: -8 },
      { xPercent: 0, duration: 0.9, ease: 'power2.out' },
      at + 1.1,
    );
    tl.fromTo(
      q('.ft-line-2'),
      { xPercent: 10 },
      { xPercent: 3, duration: 0.9, ease: 'power2.out' },
      at + 1.1,
    );
    tl.fromTo(
      q('.ft-line-3'),
      { xPercent: -14 },
      { xPercent: 6, duration: 0.9, ease: 'power2.out' },
      at + 1.1,
    );
  },
};
