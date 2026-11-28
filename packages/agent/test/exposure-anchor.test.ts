/**
 * Tests for compilable, SRM-safe exposure codemods (CM-1 / CM-2 / CM-8) and the post-fix parity gate in
 * runFixWorkflow. Shape checks run everywhere; the real-compile check type-checks the generated code against
 * Brewbox's tsconfig and React types when apps/brewbox/node_modules is installed.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Project, ts } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import type { AuditRunOutput, Session } from '@exposcope/core';
import {
  ANCHOR_MARKER,
  applyCm1ExposureOnView,
  applyCm2ReadWithExposure,
  applyCm8AddSeenTracking,
  buildPrBody,
  runFixWorkflow,
  templateFor,
} from '../src/index.js';

const F = 'free_shipping_banner';
const REF_DECL = /const exposureRef = useRef<HTMLElement \| null>\(null\);/;
const REACT_USEREF_IMPORT = /import (?:React, )?\{[^}]*\buseRef\b[^}]*\} from 'react';/;
const SLOT_OPEN = `<ExposureSlot feature="${F}" anchorRef={exposureRef}>`;

/** CM-1 input/output fixtures. `anchored` = the codemod could wrap the variant in <ExposureSlot> itself. */
const CM1_FIXTURES: {
  name: string;
  filePath: string;
  code: string;
  anchored: boolean;
  manual: RegExp[];
}[] = [
  {
    name: 'ternary with data-flag in both arms',
    filePath: 'apps/brewbox/src/__exposcope_test__/Banner.tsx',
    anchored: true,
    manual: [],
    code: `import { flagsmith } from '../flagsmithClient';

export function Banner() {
  const flag = flagsmith.getExperimentFlag('${F}');
  return (
    <section>
      {flag?.variant === 'banner' ? (
        <div data-flag="${F}" data-variant="banner">Free shipping</div>
      ) : (
        <div data-flag="${F}" data-variant="control">Standard shipping</div>
      )}
    </section>
  );
}
`,
  },
  {
    name: 'component that renders nothing for control',
    filePath: 'apps/brewbox/src/__exposcope_test__/Promo.tsx',
    anchored: true,
    manual: [
      /one arm renders nothing inside <ExposureSlot anchorRef=\{exposureRef\}>; pass minHeight/,
    ],
    code: `import { useState } from 'react';
import { flagsmith } from '../flagsmithClient';

export const Promo = () => {
  const [open] = useState(true);
  const flag = flagsmith.getExperimentFlag('${F}');
  return flag?.enabled && open ? <aside data-flag="${F}">Free shipping today</aside> : null;
};
`,
  },
  {
    name: 'eager statement inside useEffect, anchored on the flag variable',
    filePath: 'apps/brewbox/src/__exposcope_test__/Hero.tsx',
    anchored: true,
    // `flag?.enabled && <strong>` renders nothing for control inside the slot: reserve space with minHeight.
    manual: [
      /Hero\.tsx:\d+: one arm renders nothing inside <ExposureSlot anchorRef=\{exposureRef\}>/,
    ],
    code: `import { useEffect } from 'react';
import { flagsmith } from '../flagsmithClient';

export function Hero() {
  const flag = flagsmith.getAllFlags()?.['${F}'];
  useEffect(() => {
    flagsmith.getExperimentFlag('${F}');
  }, []);
  return <div className="hero">{flag?.enabled && <strong>Free shipping</strong>}</div>;
}
`,
  },
  {
    name: 'early return for control (cannot restructure safely)',
    filePath: 'apps/brewbox/src/__exposcope_test__/EarlyReturn.tsx',
    anchored: false,
    manual: [
      /EarlyReturn\.tsx:\d+: attach exposureRef to an element rendered in every arm \(control included\)/,
    ],
    code: `import { flagsmith } from '../flagsmithClient';

export function EarlyReturn() {
  const flag = flagsmith.getExperimentFlag('${F}');
  if (!flag?.enabled) return null;
  return <aside data-flag="${F}">Free shipping</aside>;
}
`,
  },
];

describe('CM-1 generates compilable, variant-independent exposure code', () => {
  for (const fx of CM1_FIXTURES) {
    it(`${fx.name}: declares useRef, imports React + helpers, anchors in every arm, idempotent`, () => {
      const r = applyCm1ExposureOnView({ code: fx.code, filePath: fx.filePath, feature: F });
      expect(r.changed).toBe(true);
      expect(r.code).not.toContain('getExperimentFlag');
      expect(r.code).toMatch(REF_DECL);
      expect(r.code).toMatch(REACT_USEREF_IMPORT);
      expect(r.code).toContain(
        `import { useExposureOnView } from '../exposcope/useExposureOnView';`,
      );
      expect(r.code).toContain(`useExposureOnView(flagsmith, '${F}', exposureRef);`);
      // Hooks go before the first return so they never run conditionally.
      expect(r.code.indexOf('useExposureOnView(flagsmith')).toBeLessThan(
        r.code.search(/\breturn\b/),
      );

      if (fx.anchored) {
        expect(r.code).toContain(`import { ExposureSlot } from '../exposcope/ExposureSlot';`);
        expect(r.code).toContain(SLOT_OPEN);
        expect(r.code).not.toContain(ANCHOR_MARKER);
        // The variant branch sits INSIDE the slot, so the slot itself renders for control too.
        const slotAt = r.code.indexOf(SLOT_OPEN);
        const branchAt = r.code.search(/\?\s*\(|\? <|&& <|&& open/);
        expect(slotAt).toBeGreaterThan(-1);
        expect(branchAt).toBeGreaterThan(slotAt);
      } else {
        expect(r.code).toContain(ANCHOR_MARKER);
        expect(r.code).not.toContain('<ExposureSlot');
      }
      for (const m of fx.manual) expect((r.manualSteps ?? []).some((s) => m.test(s))).toBe(true);
      if (fx.manual.length === 0) expect(r.manualSteps).toEqual([]);

      const again = applyCm1ExposureOnView({ code: r.code, filePath: fx.filePath, feature: F });
      expect(again.changed).toBe(false);
      expect(again.code).toBe(r.code);
    });
  }

  it('adds useRef to an existing react import instead of duplicating it', () => {
    const r = applyCm1ExposureOnView({
      code: CM1_FIXTURES[2]!.code,
      filePath: CM1_FIXTURES[2]!.filePath,
      feature: F,
    });
    expect(r.code).toContain(`import { useEffect, useRef } from 'react';`);
    expect(r.code.match(/from 'react'/g)).toHaveLength(1);
  });

  it('aliases the Exposcope hook when the app already binds useExposureOnView to its own hook', () => {
    const code = `import { useExposureOnView } from '../useExposureOnView';\nimport { flagsmith } from '../flagsmithClient';\n\nexport function Page() {\n  const flag = flagsmith.getExperimentFlag('${F}');\n  return <div>{flag?.enabled ? <b data-flag="${F}">Free</b> : <i data-flag="${F}">Std</i>}</div>;\n}\n`;
    const r = applyCm1ExposureOnView({ code, filePath: 'src/pages/Page.tsx', feature: F });
    expect(r.code).toContain(
      `import { useExposureOnView as useExposcopeExposureOnView } from '../exposcope/useExposureOnView';`,
    );
    expect(r.code).toContain(`useExposcopeExposureOnView(flagsmith, '${F}', exposureRef);`);
  });

  it('eager call outside any component: leaves it, marks it once, and re-runs as a no-op', () => {
    const code = `import { flagsmith } from './flagsmithClient';\n\nexport function useBannerFlag() {\n  return flagsmith.getExperimentFlag('${F}');\n}\nconst x = <div />;\n`;
    const r = applyCm1ExposureOnView({ code, filePath: 'src/hooks.tsx', feature: F });
    expect(r.changed).toBe(true);
    expect(r.manualSteps?.[0]).toMatch(
      /hooks\.tsx:\d+: move this flag read into the React component/,
    );
    const again = applyCm1ExposureOnView({ code: r.code, filePath: 'src/hooks.tsx', feature: F });
    expect(again.changed).toBe(false);
    expect(again.code).toBe(r.code);
  });

  it('plain DOM file: element lookup instead of a hook, plus the anchor manual step', () => {
    const code = `import flagsmith from '@flagsmith/flagsmith';\n\nexport function renderPromo(): void {\n  flagsmith.getExperimentFlag('${F}');\n  document.body.append('promo');\n}\n`;
    const r = applyCm1ExposureOnView({ code, filePath: 'src/promo.ts', feature: F });
    expect(r.changed).toBe(true);
    expect(r.code).not.toContain('useRef');
    expect(r.code).toContain(
      `import { observeExposureOnView } from './exposcope/observeExposureOnView';`,
    );
    expect(r.code).toContain(`observeExposureOnView(flagsmith, '${F}');`);
    expect(r.manualSteps?.[0]).toMatch(
      /promo\.ts:\d+: render the exposure anchor \[data-flag="free_shipping_banner"\]\[data-exposure-anchor\] in every arm/,
    );
    expect(
      applyCm1ExposureOnView({ code: r.code, filePath: 'src/promo.ts', feature: F }).changed,
    ).toBe(false);
  });

  it('CM-2 installs the same ref + hook + ExposureSlot instead of only importing the hook', () => {
    const code = `import { flagsmith } from '../flagsmithClient';\n\nexport function Mobile() {\n  const show = flagsmith.hasFeature('${F}');\n  return <div>{show && <b data-flag="${F}">Free</b>}</div>;\n}\n`;
    const r = applyCm2ReadWithExposure({ code, filePath: 'src/pages/Mobile.tsx', feature: F });
    expect(r.code).toMatch(REF_DECL);
    expect(r.code).toMatch(REACT_USEREF_IMPORT);
    expect(r.code).toContain(`Boolean(flagsmith.getAllFlags()?.['${F}']?.enabled)`);
    expect(r.code).toContain(SLOT_OPEN);
    expect(
      applyCm2ReadWithExposure({ code: r.code, filePath: 'src/pages/Mobile.tsx', feature: F })
        .changed,
    ).toBe(false);
  });

  it('CM-8 declares an undeclared ref inside a component and leaves app-owned hooks alone', () => {
    const code = `export function X() {\n  useExposureOnView(flagsmith, '${F}', bannerRef);\n  return <div />;\n}\n`;
    const r = applyCm8AddSeenTracking({ code, filePath: 'src/X.tsx' });
    expect(r.code).toContain(`import { useRef } from 'react';`);
    expect(r.code).toContain('const bannerRef = useRef<HTMLElement | null>(null);');
    expect(r.code).toContain(
      '// EXPOSCOPE: attach bannerRef to an element rendered in every arm (control included)',
    );
    expect(r.code).toContain(`import { useExposureOnView } from './exposcope/useExposureOnView';`);
    expect(r.code).toContain('{ withSeen: true }');

    const appOwned = `import { useExposureOnView } from '../useExposureOnView';\nexport function Y() {\n  useExposureOnView(flagsmith, '${F}', ref, { enabled: true });\n  return null;\n}\n`;
    expect(applyCm8AddSeenTracking({ code: appOwned, filePath: 'src/pages/Y.tsx' }).changed).toBe(
      false,
    );
  });
});

const BREWBOX = path.resolve(__dirname, '..', '..', '..', 'apps', 'brewbox');
const hasBrewboxDeps = fs.existsSync(path.join(BREWBOX, 'node_modules', '@types', 'react'));

describe('CM-1 output type-checks against a real React app (Brewbox tsconfig)', () => {
  it.skipIf(!hasBrewboxDeps)(
    'fixtures, the patched Brewbox HomePage (lab B1) and the templates compile with zero diagnostics',
    () => {
      // Files are created in memory only (never saved), so the working tree is untouched.
      const project = new Project({
        tsConfigFilePath: path.join(BREWBOX, 'tsconfig.json'),
        skipAddingFilesFromTsConfig: true,
      });
      const created = [
        project.createSourceFile(
          path.join(BREWBOX, 'src/exposcope/useExposureOnView.ts'),
          templateFor('useExposureOnView'),
          { overwrite: true },
        ),
        project.createSourceFile(
          path.join(BREWBOX, 'src/exposcope/ExposureSlot.tsx'),
          templateFor('ExposureSlot'),
          { overwrite: true },
        ),
        project.createSourceFile(
          path.join(BREWBOX, 'src/exposcope/observeExposureOnView.ts'),
          templateFor('observeExposureOnView'),
          { overwrite: true },
        ),
      ];
      for (const fx of CM1_FIXTURES) {
        const r = applyCm1ExposureOnView({ code: fx.code, filePath: fx.filePath, feature: F });
        created.push(
          project.createSourceFile(path.resolve(BREWBOX, '..', '..', fx.filePath), r.code, {
            overwrite: true,
          }),
        );
      }
      const homeRel = 'apps/brewbox/src/pages/HomePage.tsx';
      const home = applyCm1ExposureOnView({
        code: fs.readFileSync(path.join(BREWBOX, 'src/pages/HomePage.tsx'), 'utf8'),
        filePath: homeRel,
        feature: F,
      });
      expect(home.changed).toBe(true);
      expect(home.code).not.toContain(`getExperimentFlag('${F}')`);
      expect(home.code.match(/<ExposureSlot feature="free_shipping_banner"/g)).toHaveLength(2); // mobile + desktop slots
      created.push(
        project.createSourceFile(path.join(BREWBOX, 'src/pages/HomePage.tsx'), home.code, {
          overwrite: true,
        }),
      );

      const diagnostics = created.flatMap((sf) =>
        project
          .getProgram()
          .compilerObject.getSemanticDiagnostics(sf.compilerNode as never)
          .concat(
            project.getProgram().compilerObject.getSyntacticDiagnostics(sf.compilerNode as never),
          ),
      );
      const text = diagnostics.map(
        (d) => `${d.file?.fileName ?? ''}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`,
      );
      expect(text).toEqual([]);
    },
    120_000,
  );
});

// ---------- post-fix parity gate in runFixWorkflow ----------

function recrawlSession(
  id: string,
  arm: string,
  profile: Session['profile'],
  exposed: boolean,
): Session {
  return {
    sessionId: id,
    runId: 'verify',
    identity: { id, feature: F, expected: arm },
    profile,
    route: '/',
    flagsSource: 'server',
    flagsFetches: [],
    events: exposed
      ? [
          {
            event: '$flag_exposure',
            feature_name: F,
            identifier: id,
            value: arm,
            traits: null,
            metadata: null,
            timestamp: 1,
            sentAt: 2,
            phase: 'natural',
            delivered: true,
          },
        ]
      : [],
    visibility: [],
    frames: [],
    console: [],
    startedAt: 0,
    endedAt: 1,
    navigationStartMs: 0,
  };
}

function recrawl(control: boolean[], banner: boolean[]): Session[] {
  return [
    ...control.map((e, i) => recrawlSession(`c${i}`, 'control', i % 2 ? 'full' : 'half', e)),
    ...banner.map((e, i) => recrawlSession(`b${i}`, 'banner', i % 2 ? 'full' : 'half', e)),
  ];
}

function makeFixFixture(): { rootDir: string; audit: AuditRunOutput } {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exposcope-fix-'));
  fs.mkdirSync(path.join(rootDir, 'src', 'pages'), { recursive: true });
  fs.writeFileSync(
    path.join(rootDir, 'src', 'pages', 'Banner.tsx'),
    CM1_FIXTURES[0]!.code.replace('../flagsmithClient', '../flagsmith'),
    'utf8',
  );
  const audit = {
    schemaVersion: '1.0.0',
    runId: 'fixture',
    timestamp: '2026-11-26T00:00:00Z',
    overallScore: 40,
    experiments: [
      {
        schemaVersion: '1.0.0',
        runId: 'fixture',
        timestamp: '2026-11-26T00:00:00Z',
        experimentId: 1,
        experimentName: 'Banner',
        feature: F,
        score: 40,
        scoreBreakdown: [],
        dilution: {},
        srm: {
          observed: { control: 0, banner: 0 },
          expectedShares: { control: 0.5, banner: 0.5 },
          pValue: null,
          flagsmithSrmPValue: null,
          warning: '',
        },
        thresholdsUsed: {
          visibleRatio: 0.5,
          visibleMs: 500,
          flickerMs: 100,
          failBelowScore: 80,
          profileWeights: {},
        },
        findings: [
          {
            code: 'XS-01',
            title: 'Diluted exposure',
            severity: 'high',
            feature: F,
            affectedSessions: [],
            applicableSessions: 1,
            rate: 1,
            evidence: {},
            explanation: '',
            fixHint: 'CM-1',
            locations: [
              {
                feature: F,
                kind: 'getExperimentFlag',
                file: 'src/pages/Banner.tsx',
                line: 4,
                column: 3,
              },
            ],
          },
        ],
      },
    ],
  } as unknown as AuditRunOutput;
  return { rootDir, audit };
}

describe('runFixWorkflow post-fix exposure parity (SRM safety) gate', () => {
  it('fails verification and never reaches push/PR approval when the fix creates differential exposure', async () => {
    const { rootDir, audit } = makeFixFixture();
    let ghCalls = 0;
    let prompts = 0;
    const result = await runFixWorkflow({
      rootDir,
      audit,
      skipBranch: true,
      skipVerifyCmds: true,
      nonInteractiveYes: true,
      promptFn: async () => {
        prompts++;
        return 'yes';
      },
      execGhFn: async () => {
        ghCalls++;
        return { stdout: 'https://example.invalid/pr/1' };
      },
      // Treatment-only anchor: control is never "seen".
      verifyRecrawlFn: async () => ({
        afterScore: 90,
        remainingFindings: 0,
        sessions: recrawl([false, false, false, false], [true, true, true, false]),
      }),
    });
    expect(result.appliedFixes).toHaveLength(1);
    expect(result.verification?.status).toBe('fail');
    expect(result.verification?.messages[0]).toBe(
      'Fix would create differential exposure between arms (SRM risk): control 0% vs treatment (banner) 75% (gap 75 pts > 10 pts)',
    );
    expect(result.pushDecision).toBeUndefined();
    expect(result.prDecision).toBeUndefined();
    expect(result.prUrl).toBeUndefined();
    expect(prompts + ghCalls).toBe(0);
    const log = fs.readFileSync(path.join(rootDir, '.exposcope', 'audit.log'), 'utf8');
    expect(log).toContain('"kind":"fix-verification"');
    expect(log).toContain('"status":"fail"');
    // The generated helpers sit next to the patched file's src/.
    expect(fs.existsSync(path.join(rootDir, 'src', 'exposcope', 'ExposureSlot.tsx'))).toBe(true);
  });

  it('passes when per-arm exposure rates match, records it, and still requires approval (CI refuses)', async () => {
    const { rootDir, audit } = makeFixFixture();
    const result = await runFixWorkflow({
      rootDir,
      audit,
      ciMode: true,
      skipBranch: true,
      skipVerifyCmds: true,
      verifyRecrawlFn: async () => ({
        afterScore: 95,
        remainingFindings: 0,
        sessions: recrawl([true, true, false, true], [true, true, true, false]),
      }),
    });
    expect(result.verification?.status).toBe('pass');
    expect(result.verification?.messages[0]).toBe(
      'SRM-safe: per-arm exposure rates within 10 pts (control 75% vs treatment (banner) 75%, gap 0 pts)',
    );
    expect(result.pushDecision?.approved).toBe(false); // approve() gating intact
    const log = fs.readFileSync(path.join(rootDir, '.exposcope', 'audit.log'), 'utf8');
    expect(log).toContain('"status":"pass"');
  });

  it('fails verification when re-crawl detects a collapsed empty control slot (0px height)', async () => {
    const { rootDir, audit } = makeFixFixture();
    const sessions = recrawl([true, true, false, true], [true, true, true, false]).map((s) => ({
      ...s,
      visibility: [
        {
          feature: 'free_shipping_banner',
          existsInDom: true,
          inViewMs: 600,
          maxRatio: 1,
          boundingBox:
            s.identity.expected === 'control'
              ? { x: 0, y: 900, width: 1200, height: 0 }
              : { x: 0, y: 900, width: 1200, height: 72 },
        },
      ],
    }));
    const result = await runFixWorkflow({
      rootDir,
      audit,
      skipBranch: true,
      skipVerifyCmds: true,
      nonInteractiveYes: true,
      verifyRecrawlFn: async () => ({
        afterScore: 95,
        remainingFindings: 0,
        sessions,
      }),
    });
    expect(result.verification?.status).toBe('fail');
    expect(result.verification?.messages[0]).toContain('collapsed the exposure anchor in control');
    expect(result.pushDecision).toBeUndefined();
    expect(result.prUrl).toBeUndefined();
  });

  it('PR body carries the parity result and the manual steps', () => {
    const { audit } = makeFixFixture();
    const body = buildPrBody({
      audit,
      appliedFixes: [],
      afterScore: 95,
      verification: {
        status: 'pass',
        messages: [
          'SRM-safe: per-arm exposure rates within 10 pts (control 50% vs treatment (banner) 50%, gap 0 pts)',
        ],
        parity: [
          {
            feature: F,
            status: 'pass',
            gap: 0,
            maxGap: 0.1,
            profiles: ['full', 'half'],
            byProfile: {},
            arms: [
              { arm: 'control', planned: 4, exposed: 2, rate: 0.5 },
              { arm: 'banner', planned: 4, exposed: 2, rate: 0.5 },
            ],
            message:
              'SRM-safe: per-arm exposure rates within 10 pts (control 50% vs treatment (banner) 50%, gap 0 pts)',
          },
        ],
      },
      manualSteps: [
        'src/Promo.tsx:7: attach exposureRef to an element rendered in every arm (control included)',
      ],
    });
    expect(body).toContain('### Exposure parity (SRM safety)');
    expect(body).toContain('SRM-safe: per-arm exposure rates within 10 pts');
    expect(body).toContain('| control | 4 | 2 | 50% |');
    expect(body).toContain('### Manual steps');
    expect(body).toContain(
      '- [ ] src/Promo.tsx:7: attach exposureRef to an element rendered in every arm (control included)',
    );
  });
});
