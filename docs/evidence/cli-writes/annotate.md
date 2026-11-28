# `exposcope annotate`

- **Environment:** Development (`http://localhost:8000`)
- **Feature:** `cli_writes_demo` (id `10`)
- **Before:** experiment `12` hypothesis length `68`
- **After:** experiment `12` hypothesis length `68`

## Command & Output (`exit=1`)

```text
$ pnpm exposcope annotate cli_writes_demo --notes "Verified score 96/100 in Development" --yes
════════════════════════════════════════════════════════════════════════
APPROVAL REQUIRED [flagsmith-write]: Annotate experiment "CLI Writes Demo" (#12)
Risk: Updates experiment hypothesis text in Flagsmith.
────────────────────────────────────────────────────────────────────────
PATCH api/v1/environments/[REDACTED]/experiments/12/
{
  "hypothesis": "Throwaway Development experiment for CLI write command verification.\n\nVerified score 96/100 in Development"
}
════════════════════════════════════════════════════════════════════════
Error: Command failed with exit code 1: flagsmith api api/v1/environments/[REDACTED]/experiments/12/ -X PATCH --input -

{"feature":["Cannot change the feature of an existing experiment."]}
Error: PATCH http://localhost:8000/api/v1/environments/[REDACTED]/experiments/12/ returned 400 Bad Request
Think this shouldn't happen? Tell us: https://github.com/Flagsmith/flagsmith-cli/issues/new
```
