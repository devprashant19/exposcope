/**
 * @module console/pages/audit/Evidence
 * What: EvidenceGallery (the run's screenshots as a contact sheet, each with its seen/exposed label, affected
 *       sessions first, opening in the frame viewer) and CrossCheck (crawl-sent vs warehouse vs Flagsmith-counted exposures,
 *       SRM detail, metric semantics).
 * Why: Lets a reviewer verify every claim against the pixels and against Flagsmith's own numbers.
 * Data source: session screenshots (`/runs/<id>/screenshots/...`), `ExperimentAudit.crossCheck`,
 *              `.srm`, `.metricSemantics`.
 */
import { useState } from 'react';
import { XrayChip } from '../../components/Chips';
import { Prose } from '../../components/Prose';
import { Tabs } from '../../components/Tabs';
import { artifactUrl } from '../../lib/api';
import type { ExperimentAudit, Session } from '../../lib/types';
import { evidenceShots } from '../../lib/xray';
import { ContactSheet, type OpenFrames } from './ContactSheet';

export function EvidenceGallery({
  sessions,
  exp,
  runId,
  onOpen,
}: {
  sessions: Session[];
  exp: ExperimentAudit;
  runId: string;
  onOpen: OpenFrames;
}) {
  const affected = new Set(exp.findings.flatMap((f) => f.affectedSessions));
  const all = evidenceShots(sessions, exp.feature, affected);
  const [mode, setMode] = useState<'affected' | 'all'>(affected.size > 0 ? 'affected' : 'all');
  const shots = mode === 'affected' ? all.filter((s) => s.affected) : all;
  const shown = shots.slice(0, 12);
  const byId = new Map(sessions.map((s) => [s.sessionId, s]));
  /** when the print was taken, ms since navigation: the first $flag_exposure for at-exposure shots, session end for full pages */
  const takenAt = (sessionId: string, kind: 'at-exposure' | 'full'): number | null => {
    const s = byId.get(sessionId);
    if (!s) return null;
    if (kind === 'full') return Math.max(0, s.endedAt - s.startedAt);
    const ev = s.events.find((x) => x.event === '$flag_exposure' && x.feature_name === exp.feature);
    return ev ? Math.max(0, ev.timestamp - s.navigationStartMs) : null;
  };
  return (
    <section aria-labelledby="ev-title" className="ds-evidence">
      <div className="ds-sec-head ds-sec-row">
        <div>
          <span className="label">Contact sheet · {all.length} prints</span>
          <h2 className="ds-h2" id="ev-title">
            Evidence
          </h2>
          <p className="ds-sub">
            Screenshots the crawler took, each labelled with what the screen showed for that
            session. Click a print to open the frame viewer.
          </p>
        </div>
        {affected.size > 0 && (
          <Tabs
            role="group"
            ariaLabel="Which screenshots"
            value={mode}
            onChange={(v) => setMode(v as 'affected' | 'all')}
            items={[
              { id: 'affected', label: `Affected (${all.filter((s) => s.affected).length})` },
              { id: 'all', label: `All (${all.length})` },
            ]}
          />
        )}
      </div>
      {shown.length === 0 ? (
        <p className="ds-sub">
          No screenshots were saved for this experiment. Re-run with{' '}
          <code className="inline">--xray</code> to capture them.
        </p>
      ) : (
        <ContactSheet
          key={mode}
          ariaLabel="Evidence screenshots"
          min={170}
          frames={shown.map((s) => ({
            src: artifactUrl(runId, s.src),
            alt: `${s.identity} ${s.variant} ${s.profile} ${s.kind === 'at-exposure' ? 'screenshot at $flag_exposure' : 'full-page screenshot'}`,
            caption: `${s.identity} · ${s.variant} · ${s.profile} · ${s.kind === 'at-exposure' ? 'captured at $flag_exposure' : 'full page'}`,
            edge: `${s.variant} · ${s.profile}`,
            tag: <XrayChip state={s.state} />,
            ruler: (() => {
              const t = takenAt(s.sessionId, s.kind);
              return t === null
                ? s.kind === 'full'
                  ? 'full page'
                  : 'at exposure'
                : `t=${(t / 1000).toFixed(2)} s${s.kind === 'full' ? ' · end' : ''}`;
            })(),
            id: `${runId}/${s.sessionId}`,
            width: 320,
            height: 200,
          }))}
          onOpen={onOpen}
        />
      )}
      {shots.length > shown.length && (
        <p className="ds-sub" style={{ marginBottom: 0 }}>
          Showing 12 of {shots.length}. The static report has the rest.
        </p>
      )}
    </section>
  );
}

export function CrossCheck({ exp }: { exp: ExperimentAudit }) {
  const cc = exp.crossCheck;
  const variants = [
    ...new Set([
      ...Object.keys(cc?.crawlSentByVariant ?? {}),
      ...Object.keys(cc?.flagsmithCountedByVariant ?? {}),
      ...Object.keys(exp.dilution),
    ]),
  ];
  return (
    <section aria-labelledby="cc-title" className="ds-crosscheck">
      <span className="label">Exhibit · counts</span>
      <h2 className="ds-h2" id="cc-title">
        Flagsmith cross-check
      </h2>
      <p className="ds-sub">
        What the crawl sent, what reached Flagsmith's warehouse for this run's identities, and
        Flagsmith's own exposure count.
      </p>
      <div className="table-wrap" style={{ marginTop: 12 }}>
        <table className="table">
          <thead>
            <tr>
              <th>Variant</th>
              <th className="n">Crawl sent</th>
              <th className="n">Warehouse rows</th>
              <th className="n">Flagsmith /exposures/</th>
            </tr>
          </thead>
          <tbody>
            {variants.map((v) => (
              <tr key={v}>
                <td className="mono">{v}</td>
                <td className="n">{cc?.crawlSentByVariant?.[v] ?? '—'}</td>
                <td className="n">{cc?.warehouseRowsByVariant?.[v] ?? '—'}</td>
                <td className="n">
                  {cc?.flagsmithCountedByVariant
                    ? (cc.flagsmithCountedByVariant[v]?.toLocaleString('en-US') ?? '0')
                    : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="faint" style={{ fontSize: 12.5, marginBottom: 0 }}>
        Crawl = sessions in this run that POSTed <code className="inline">$flag_exposure</code>.
        Warehouse = identities from this run found in{' '}
        <code className="inline">experimentation_sdkexperimentationevent</code>. Flagsmith =
        environment-wide total
        {cc?.flagsmithAsOf ? `, as of ${new Date(cc.flagsmithAsOf).toLocaleString('en-US')}` : ''}
        {cc?.pendingNote ? `. ${cc.pendingNote}` : '.'}
      </p>
      {exp.metricSemantics && exp.metricSemantics.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <div className="eyebrow" style={{ marginBottom: 8 }}>
            Metric semantics
          </div>
          <ul
            style={{
              margin: 0,
              paddingLeft: 18,
              fontSize: 13,
              color: 'var(--text-2)',
              display: 'grid',
              gap: 4,
            }}
          >
            {exp.metricSemantics.map((m) => (
              <li key={m.metricName}>
                <strong style={{ color: 'var(--text)' }}>{m.metricName}</strong> (
                <code className="inline">{m.eventName}</code>, {m.aggregation}):{' '}
                <Prose text={m.note} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {exp.srm && (
        <p className="faint" style={{ fontSize: 12.5, margin: '12px 0 0' }}>
          <Prose text={exp.srm.warning} />
        </p>
      )}
    </section>
  );
}
