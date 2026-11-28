/**
 * @module console/pages/audit/PenEvidence
 * What: One evidence print for a finding: the full-page screenshot of an affected `no-scroll` session, with the
 *       flagged element circled in red pen (from the element's recorded bounding box), the fold drawn where the
 *       viewport ended (height of the at-exposure screenshot), and a handwritten note that states the finding's
 *       measured rate and counts. Clicking the print opens it in the frame viewer.
 * Why: "Exposed but never seen" is easiest to believe when you see where the element actually was.
 *      Only `no-scroll` sessions are used: their viewport never moved, so the recorded box is in page
 *      coordinates and the circle lands on the real element. Nothing is drawn if the box does not fit the image.
 * Data source: sessions (`visibility[].boundingBox`, `screenshots.fullPage`, `screenshots.atExposure`) +
 *              the finding (`rate`, `affectedSessions`, `applicableSessions`).
 */
import { useEffect, useRef, useState } from 'react';
import { PenMark } from '../../components/fx/Dossier';
import { artifactUrl } from '../../lib/api';
import type { Finding, Session, VisibilitySample } from '../../lib/types';
import type { OpenFrames } from './ContactSheet';

type Box = { x: number; y: number; width: number; height: number };
type WithBox = VisibilitySample & { boundingBox?: Box };

function noteFor(f: Finding): string {
  const pct = `${Math.round(f.rate * 100)}%`;
  const n = `${f.affectedSessions.length}/${f.applicableSessions}`;
  if (f.code === 'XS-01') return `never on screen · ${pct} of exposed (${n})`;
  if (f.code === 'XS-02') return `on screen, no exposure · ${pct} (${n})`;
  return `${f.code} · ${pct} of sessions (${n})`;
}

export function pickPenSession(f: Finding, sessions: Session[]) {
  const affected = new Set(f.affectedSessions);
  for (const s of sessions) {
    if (!affected.has(s.sessionId) || s.profile !== 'no-scroll' || !s.screenshots?.fullPage)
      continue;
    const vis = s.visibility.find((v) => v.feature === f.feature) as WithBox | undefined;
    if (vis?.boundingBox && vis.boundingBox.width > 0 && vis.boundingBox.height > 0)
      return { s, box: vis.boundingBox };
  }
  return null;
}

/** Seconds from the pen starting until the circle and its note are both down (PenMark: 0.9 s stroke, note at +0.85 s for 0.32 s). */
export const PEN_DONE_S = 1.2;

export function PenEvidence({
  f,
  sessions,
  runId,
  onOpen,
  delay = 0.15,
  onPlaced,
}: {
  f: Finding;
  sessions: Session[];
  runId: string;
  onOpen: OpenFrames;
  /** seconds before the pen starts once the print is in view */
  delay?: number;
  /** fires once when the circle is placed on the measured box (the pen starts `delay` s later, when in view) */
  onPlaced?: () => void;
}) {
  const pick = pickPenSession(f, sessions);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [viewportH, setViewportH] = useState<number | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const atExposure = pick?.s.screenshots?.atExposure;
  useEffect(() => {
    if (!atExposure) return;
    const im = new Image();
    im.onload = () => setViewportH(im.naturalHeight);
    im.src = artifactUrl(runId, atExposure);
  }, [atExposure, runId]);
  const box0 = pick?.box;
  const fits =
    !!nat &&
    !!box0 &&
    box0.x >= 0 &&
    box0.y >= 0 &&
    box0.x + box0.width <= nat.w &&
    box0.y + box0.height <= nat.h;
  useEffect(() => {
    if (fits) onPlaced?.();
    // fire once per placement
  }, [fits]);
  if (!pick) return null;
  const { s, box } = pick;
  const src = artifactUrl(runId, s.screenshots!.fullPage!);
  const pctX = (v: number) => `${(v / nat!.w) * 100}%`;
  const pctY = (v: number) => `${(v / nat!.h) * 100}%`;
  const caption = `${s.identity.id} · ${s.identity.expected} · ${s.profile} · full page at the end of the session`;
  // a pen circles with room to spare: pad the loop vertically so a wide, short element is enclosed, not struck through
  const padY = Math.max(box.height * 0.9, box.width * 0.07);
  const seed = [...s.sessionId].reduce((a, c) => a + c.charCodeAt(0), 0);
  return (
    <figure className="pen-ev">
      <div className="pen-ev-print">
        <button
          ref={btn}
          type="button"
          className="pen-ev-img"
          onClick={() =>
            onOpen(
              [{ src, alt: `${s.identity.id} ${s.profile} full-page screenshot`, caption }],
              0,
              () => btn.current,
            )
          }
          aria-label={`Open full-page screenshot of ${s.identity.id} (${s.profile}) in the frame viewer`}
          style={nat ? { aspectRatio: `${nat.w} / ${nat.h}` } : undefined}
        >
          <img
            src={src}
            alt=""
            decoding="async"
            width={nat?.w ?? 1280}
            height={nat?.h ?? 1600}
            onLoad={(e) =>
              setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })
            }
          />
        </button>
        {fits && nat && viewportH !== null && viewportH < nat.h && (
          <div className="pen-ev-fold" style={{ top: pctY(viewportH) }} aria-hidden>
            <span className="mono">fold · {viewportH} px</span>
          </div>
        )}
        {fits && (
          <PenMark
            kind="circle"
            seed={seed}
            delay={delay}
            note={noteFor(f)}
            noteSide="below"
            className="pen-ev-mark"
            style={{
              position: 'absolute',
              left: pctX(box.x),
              top: pctY(box.y - padY),
              width: pctX(box.width),
              height: pctY(box.height + 2 * padY),
            }}
          >
            <span className="sr-only">
              {f.feature} element at {box.x},{box.y} ({box.width}×{box.height} px): {noteFor(f)}
            </span>
          </PenMark>
        )}
      </div>
      <figcaption>
        <span className="label">
          Exhibit · {s.identity.expected} · {s.profile}
          {fits ? ` · box ${box.width}×${box.height} at y ${box.y}` : ''}
        </span>
        <span className="cs-id mono" title={`${runId}/${s.sessionId}`}>
          {runId}/{s.sessionId}
        </span>
      </figcaption>
    </figure>
  );
}
