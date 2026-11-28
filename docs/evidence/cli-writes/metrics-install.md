# `exposcope metrics install`

- **Environment:** Development (`http://localhost:8000`)
- **Feature:** `cli_writes_demo` (id `10`)
- **Before:** experiment `12` (`status=created`), metrics `[]`
- **After:** experiment `12`, metrics `[1, 12]`

## Command & Output (`exit=0`)

```text
$ pnpm exposcope metrics install cli_writes_demo --yes
════════════════════════════════════════════════════════════════════════
APPROVAL REQUIRED [flagsmith-write]: Install Exposcope Seen metric for "cli_writes_demo"
Risk: Creates an informational metric and attaches it to the experiment.
────────────────────────────────────────────────────────────────────────
POST api/v1/environments/[REDACTED]/experiment-metrics/
{
  "name": "Seen: cli_writes_demo",
  "description": "Informational Exposcope metric measuring real-traffic viewport visibility (>=50% for >=500ms).",
  "aggregation": "occurrence",
  "direction": "informational",
  "definition": {
    "version": 1,
    "event": "seen_cli_writes_demo"
  }
}

POST api/v1/environments/[REDACTED]/experiments/12/metrics/ {"metric": <id>, "expected_direction": "increase"}
════════════════════════════════════════════════════════════════════════
{
  "metricId": 12,
  "attached": true
}
```
