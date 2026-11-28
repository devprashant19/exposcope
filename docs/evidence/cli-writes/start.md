# `exposcope start`

- **Environment:** Development (`http://localhost:8000`)
- **Feature:** `cli_writes_demo` (id `10`)
- **Before:** experiment `12` (`status=created`)
- **After:** experiment `12` (`status=running`)

## Command & Output (`exit=0`)

```text
$ pnpm exposcope start cli_writes_demo --score 96 --yes
════════════════════════════════════════════════════════════════════════
APPROVAL REQUIRED [flagsmith-write]: Start experiment "CLI Writes Demo" (#12) after preview passed (96/100)
Risk: Transitions experiment created -> running and locks feature variations.
────────────────────────────────────────────────────────────────────────
POST api/v1/environments/[REDACTED]/experiments/12/start/
{}
════════════════════════════════════════════════════════════════════════
{
  "started": true,
  "experimentId": 12,
  "score": 96,
  "readoutDateIso": "2027-02-10",
  "reason": "Started experiment #12 after passing gated preview audit (96/100)."
}
```
