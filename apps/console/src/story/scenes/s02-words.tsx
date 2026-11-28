/**
 * @module console/story/scenes/s02-words
 * What: S2 Words. Three beats, one word at a time, centred over drifting dust: COUNTED → SEEN? → PROVEN, swapped with
 *       the roll-over pattern (outgoing tips away upward, incoming rises and flattens). On "SEEN?" the numbers orbit the
 *       word at different depths (12,480 counted · 5,229 saw it · 42% · 7,251 never did) and a warm glow rises from below.
 * Why: The gap between "counted" and "seen" stated in three words before any detail.
 * Data source: the hero's demo numbers (labelled demo data).
 */
import { fadeOut, glTo, rollSwap } from '../engine/helpers';
import type { StoryScene } from '../engine/types';

const ORBIT = [
  { t: '12,480', s: 'counted as exposed', x: -34, y: -22, z: 1, c: 'amber' },
  { t: '5,229', s: 'actually saw it', x: 30, y: -26, z: 0.85, c: 'green' },
  { t: '42%', s: 'seen rate', x: 36, y: 20, z: 0.7, c: 'green' },
  { t: '7,251', s: 'counted, never on screen', x: -30, y: 24, z: 0.9, c: 'gap' },
];

function WordsLayer() {
  return (
    <div className="words">
      <p className="s-label words-kicker">What Flagsmith is told vs what happened</p>
      <div className="words-stage" aria-live="off">
        <h2 className="s-display s-l w w1">Counted</h2>
        <h2 className="s-display s-l w w2">Seen?</h2>
        <h2 className="s-display s-l w w3">Proven</h2>
        <span className="words-aim" aria-hidden />
      </div>
      <ul className="words-orbit" aria-label="Demo numbers">
        {ORBIT.map((o) => (
          <li
            key={o.t}
            className={`orb orb-${o.c}`}
            style={{
              left: `calc(50% + ${o.x}vw)`,
              top: `calc(50% + ${o.y}vh)`,
              scale: String(o.z),
            }}
          >
            <b>{o.t}</b>
            <span>{o.s}</span>
          </li>
        ))}
      </ul>
      <p className="words-note s-label">demo data · one experiment, 12,480 sessions</p>
      <div className="words-glow" aria-hidden />
    </div>
  );
}

export const wordsScene: StoryScene = {
  id: 'words',
  title: 'Counted, seen, proven',
  length: 2.2,
  rests: [0.14, 0.5, 0.86],
  Layer: WordsLayer,
  build: ({ tl, at, q, gl }) => {
    const [w1, w2, w3] = q('.w');
    tl.set([w2, w3], { autoAlpha: 0 }, 0);
    tl.fromTo(
      w1!,
      { autoAlpha: 0, yPercent: 30, filter: 'blur(10px)' },
      { autoAlpha: 1, yPercent: 0, filter: 'blur(0px)', duration: 0.25, ease: 'expo.out' },
      at + 0.02,
    );
    tl.fromTo(q('.words-kicker'), { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.2 }, at + 0.05);
    rollSwap(tl, w1!, w2!, at + 0.5);
    // the numbers orbit in around "SEEN?" at different depths, the warm glow rises
    tl.fromTo(
      q('.orb'),
      { autoAlpha: 0, scale: 0.7, filter: 'blur(8px)' },
      {
        autoAlpha: 1,
        scale: (i: number) => ORBIT[i]!.z,
        filter: 'blur(0px)',
        duration: 0.3,
        stagger: 0.06,
        ease: 'expo.out',
      },
      at + 0.72,
    );
    tl.fromTo(q('.words-note'), { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.2 }, at + 0.9);
    tl.fromTo(
      q('.words-glow'),
      { yPercent: 60, autoAlpha: 0 },
      { yPercent: 0, autoAlpha: 1, duration: 0.5, ease: 'power2.out' },
      at + 0.7,
    );
    tl.to(
      q('.orb'),
      { y: (i: number) => (i % 2 ? -40 : 40), duration: 0.9, ease: 'none' },
      at + 0.9,
    );
    fadeOut(tl, q('.orb, .words-note'), at + 1.35, { dur: 0.25 });
    rollSwap(tl, w2!, w3!, at + 1.45);
    glTo(tl, gl, { dust: 0.04 }, at + 1.4, 0.4);
    fadeOut(tl, q('.w3, .words-kicker, .words-glow'), at + 1.95, { dur: 0.22 });
  },
};
