# `exposcope pause`

- **Environment:** Development (`http://localhost:8000`)
- **Feature:** `cli_writes_demo` (id `10`)
- **Before:** experiment `12` (`status=running`)
- **After:** experiment `12` (`status=paused`)

## Command & Output (`exit=0`)

```text
$ pnpm exposcope pause cli_writes_demo --reason "Paused during CLI write verification" --yes
════════════════════════════════════════════════════════════════════════
APPROVAL REQUIRED [flagsmith-write]: Pause running experiment "CLI Writes Demo" (#12)
Risk: Stops new enrolment while preserving existing data. Reason: Paused during CLI write verification
────────────────────────────────────────────────────────────────────────
POST api/v1/environments/[REDACTED]/experiments/12/pause/
{}
════════════════════════════════════════════════════════════════════════
{
  "paused": true,
  "experimentId": 12
}
```
