# `exposcope pause`

- **Environment:** Development (`http://localhost:8000`)
- **Feature:** `cli_writes_demo` (id `10`)
- **Before:** experiment `14` (`status=running`)
- **After:** experiment `14` (`status=paused`)

## Command & Output (`exit=0`)

```text
$ pnpm exposcope pause cli_writes_demo --reason "Paused during CLI write verification" --yes
════════════════════════════════════════════════════════════════════════
APPROVAL REQUIRED [flagsmith-write]: Pause running experiment "CLI Writes Demo v2" (#14)
Risk: Stops new enrolment while preserving existing data. Reason: Paused during CLI write verification
────────────────────────────────────────────────────────────────────────
POST api/v1/environments/[REDACTED]/experiments/14/pause/
{}
════════════════════════════════════════════════════════════════════════
{
  "paused": true,
  "experimentId": 14
}
```
