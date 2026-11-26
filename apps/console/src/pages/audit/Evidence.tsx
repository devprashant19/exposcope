/**
 * @module console/pages/audit/Evidence
 * What: EvidenceGallery (the run's screenshots with X-ray state overlays, affected sessions first,
 *       opening in a lightbox) and CrossCheck (crawl-sent vs warehouse vs Flagsmith-counted exposures,
 *       SRM detail, metric semantics).
 * Why: Lets a reviewer verify every claim against the pixels and against Flagsmith's own numbers.
 * Data source: session screenshots (`/runs/<id>/screenshots/...`), `ExperimentAudit.crossCheck`,
 *              `.srm`, `.metricSemantics`.
 */
import { motion } from 'motion/react';
import { useState } from 'react';
import { XrayChip } from '../../components/Chips';
import { Prose } from '../../components/Prose';
import { Tabs } from '../../components/Tabs';
import { artifactUrl } from '../../lib/api';
import { listItem, listParent } from '../../lib/motion';
import type { ExperimentAudit, Session } from '../../lib/types';
import { evidenceShots } from '../../lib/xray';

export function EvidenceGallery({
  sessions,
  exp,
  runId,
  onOpen,
}: {
  sessions: Session[];
  exp: ExperimentAudit;
  runId: string;
  onOpen: (items: { src: string; alt: string; caption: string }[], index: number) => void;
}) {
  const affected = new Set(exp.findings.flatMap((f) => f.affectedSessions));
  const all = evidenceShots(sessions, exp.feature, affected);
  const [mode, setMode] = useState<'affected' | 'all'>(affected.size > 0 ? 'affected' : 'all');
  const shots = mode === 'affected' ? all.filter((s) => s.affected) : all;
  const shown = shots.slice(0, 12);
  const items = shown.map((s) => ({
    src: artifactUrl(runId, s.src),
    alt: `${s.identity} ${s.profile} ${s.kind === 'at-exposure' ? 'at exposure' : 'full page'} screenshot`,
    caption: `${s.identity} · ${s.variant} · ${s.profile} · ${s.kind === 'at-exposure' ? 'captured at $flag_exposure' : 'full page with X-ray chip'}`,
  }));
  return (
    <section className="panel panel-pad" aria-labelledby="ev-title">
      <div className="section-head" style={{ marginBottom: 12 }}>
        <div>
          <h3 className="panel-title" id="ev-title">
            Evidence
          </h3>
          <p className="panel-sub">
            Screenshots captured by the crawler, with the X-ray verdict for that session. {all.length} available.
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
        <p className="muted" style={{ fontSize: 14 }}>No screenshots were saved for this experiment. Re-run with <code className="inline">--xray</code> to capture them.</p>
      ) : (
        <motion.div className="gallery" variants={listParent} initial="hidden" animate="show" key={mode}>
          {shown.map((s, i) => (
            <motion.button key={s.src + i} type="button" className="shot" variants={listItem} onClick={() => onOpen(items, i)} aria-label={`Open ${items[i]!.alt}`}>
              <img src={artifactUrl(runId, s.src)} alt="" loading="lazy" decoding="async" width={320} height={200} />
              <div className="overlay">
                <span className="who">
                  {s.variant} · {s.profile}
                </span>
                <XrayChip state={s.state} compact />
              </div>
            </motion.button>
          ))}
        </motion.div>
      )}
      {shots.length > shown.length && <p className="faint" style={{ fontSize: 12.5, marginBottom: 0 }}>Showing 12 of {shots.length}. The static report has the rest.</p>}
    </section>
  );
}

export function CrossCheck({ exp }: { exp: ExperimentAudit }) {
  const cc = exp.crossCheck;
  const variants = [
    ...new Set([...Object.keys(cc?.crawlSentByVariant ?? {}), ...Object.keys(cc?.flagsmithCountedByVariant ?? {}), ...Object.keys(exp.dilution)]),
  ];
  return (
    <section className="panel panel-pad" aria-labelledby="cc-title">
      <h3 className="panel-title" id="cc-title">
        Flagsmith cross-check
      </h3>
      <p className="panel-sub">What the crawl sent, what reached Flagsmith's warehouse for this run's identities, and Flagsmith's own exposure count.</p>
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
                <td className="n">{cc?.flagsmithCountedByVariant ? (cc.flagsmithCountedByVariant[v]?.toLocaleString('en-US') ?? '0') : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="faint" style={{ fontSize: 12.5, marginBottom: 0 }}>
        Crawl = sessions in this run that POSTed <code className="inline">$flag_exposure</code>. Warehouse = identities from this run found in{' '}
        <code className="inline">experimentation_sdkexperimentationevent</code>. Flagsmith = environment-wide total
        {cc?.flagsmithAsOf ? `, as of ${new Date(cc.flagsmithAsOf).toLocaleString('en-US')}` : ''}
        {cc?.pendingNote ? `. ${cc.pendingNote}` : '.'}
      </p>
      {exp.metricSemantics && exp.metricSemantics.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <div className="eyebrow" style={{ marginBottom: 8 }}>Metric semantics</div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: 'var(--text-2)', display: 'grid', gap: 4 }}>
            {exp.metricSemantics.map((m) => (
              <li key={m.metricName}>
                <strong style={{ color: 'var(--text)' }}>{m.metricName}</strong> (<code className="inline">{m.eventName}</code>, {m.aggregation}): <Prose text={m.note} />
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
