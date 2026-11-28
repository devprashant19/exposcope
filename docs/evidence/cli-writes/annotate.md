# `exposcope annotate`

- **Environment:** Development (`http://localhost:8000`)
- **Feature:** `cli_writes_demo` (id `10`)
- **Before:** experiment `16` hypothesis length `63`
- **After:** experiment `16` hypothesis length `101`

## Command & Output (`exit=0`)

```text
$ pnpm exposcope annotate cli_writes_demo --notes "Verified score 96/100 in Development" --yes
════════════════════════════════════════════════════════════════════════
APPROVAL REQUIRED [flagsmith-write]: Annotate experiment "CLI Writes Demo Annotate" (#16)
Risk: Updates experiment hypothesis text in Flagsmith.
────────────────────────────────────────────────────────────────────────
PATCH api/v1/environments/[REDACTED]/experiments/16/
{
  "hypothesis": "Throwaway Development experiment for CLI annotate verification.\n\nVerified score 96/100 in Development"
}
════════════════════════════════════════════════════════════════════════
{
  "updated": true,
  "experimentId": 16
}
```
