/**
 * @module @exposcope/report/sarif
 * What: Emits SARIF 2.1.0 JSON for GitHub Code Scanning integration (F-30).
 * Why: Surfaces XS-01..XS-14 directly on offending source lines in pull requests.
 * Flagsmith source: Maps each finding to Flagsmith SDK call sites or `exposcope.yml` fallback.
 */

import type { AuditRunOutput, Finding } from '@exposcope/core';

export interface SarifLog {
  $schema: string;
  version: '2.1.0';
  runs: {
    tool: {
      driver: {
        name: string;
        informationUri: string;
        version: string;
        rules: {
          id: string;
          name: string;
          shortDescription: { text: string };
          helpUri: string;
          defaultConfiguration: { level: 'error' | 'warning' | 'note' };
        }[];
      };
    };
    results: {
      ruleId: string;
      level: 'error' | 'warning' | 'note';
      message: { text: string };
      locations: {
        physicalLocation: {
          artifactLocation: { uri: string };
          region: { startLine: number; startColumn: number };
        };
      }[];
    }[];
  }[];
}

function toSarifLevel(sev: Finding['severity']): 'error' | 'warning' | 'note' {
  if (sev === 'critical' || sev === 'high') return 'error';
  if (sev === 'medium' || sev === 'low') return 'warning';
  return 'note';
}

export function buildSarif(run: AuditRunOutput): SarifLog {
  const allFindings: Finding[] = [
    ...run.experiments.flatMap((e) => e.findings),
    ...run.coExposureFindings,
  ];

  const rulesMap = new Map<string, SarifLog['runs'][0]['tool']['driver']['rules'][0]>();
  for (const f of allFindings) {
    if (!rulesMap.has(f.code)) {
      rulesMap.set(f.code, {
        id: f.code,
        name: f.title.replace(/[^a-zA-Z0-9]+/g, ''),
        shortDescription: { text: f.title },
        helpUri: `https://github.com/devprashant19/exposcope/blob/main/docs/findings.md#${f.code.toLowerCase()}`,
        defaultConfiguration: { level: toSarifLevel(f.severity) },
      });
    }
  }

  const results = allFindings.map((f) => {
    const loc = f.locations?.[0];
    return {
      ruleId: f.code,
      level: toSarifLevel(f.severity),
      message: { text: `[${f.feature}] ${f.explanation}` },
      locations: [
        {
          physicalLocation: {
            artifactLocation: {
              uri: (loc?.file || 'exposcope.yml').replace(/\\/g, '/'),
            },
            region: {
              startLine: Math.max(1, loc?.line ?? 1),
              startColumn: Math.max(1, loc?.column ?? 1),
            },
          },
        },
      ],
    };
  });

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'Exposcope',
            informationUri: 'https://github.com/devprashant19/exposcope',
            version: '0.1.0',
            rules: [...rulesMap.values()],
          },
        },
        results,
      },
    ],
  };
}
