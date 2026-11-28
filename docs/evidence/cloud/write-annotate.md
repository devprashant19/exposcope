# Flagsmith Cloud Write Verification (`exposcope annotate`)

- **Target:** Flagsmith Cloud (`https://api.flagsmith.com/api/v1/`), organisation `GDG` (`42314`) → project `Exposcope Cloud Demo` (`56655`) → environment **Development** (`121179`). Production (`121180`) was not touched.
- **Auth:** `FLAGSMITH_API_KEY` set to a project Master API key (`Authorization: Api-Key $K`), passed through `flagsmith api` (`v2.0.0`) with `EXPOSCOPE_ENV_FILE=infra/flagsmith.cloud.env`.
- **Feature:** `free_shipping_banner` (id `306062`)
- **Experiment:** `Free shipping banner (Cloud)` (id `694`, status `running`)

## Before

```json
{
  "id": 694,
  "name": "Free shipping banner (Cloud)",
  "status": "running",
  "hypothesis": "Showing a free express shipping banner increases checkout completion by >= 5% (Flagsmith Cloud replica of the self-hosted Brewbox E1; synthetic traffic only)."
}
```

## Command & Output (`exit=0`)

```text
$ EXPOSCOPE_ENV_FILE=infra/flagsmith.cloud.env FLAGSMITH_API_KEY="$FLAGSMITH_CLOUD_MASTER_KEY" \
    pnpm exposcope annotate -c exposcope.cloud.yml free_shipping_banner \
    --notes "Exposcope Cloud write check (Development env 121179, Master API key, 2026-11-28)" --yes
════════════════════════════════════════════════════════════════════════
APPROVAL REQUIRED [flagsmith-write]: Annotate experiment "Free shipping banner (Cloud)" (#694)
Risk: Updates experiment hypothesis text in Flagsmith.
────────────────────────────────────────────────────────────────────────
PATCH api/v1/environments/[REDACTED]/experiments/694/
{
  "hypothesis": "Showing a free express shipping banner increases checkout completion by >= 5% (Flagsmith Cloud replica of the self-hosted Brewbox E1; synthetic traffic only).\n\nExposcope Cloud write check (Development env 121179, Master API key, 2026-11-28)"
}
════════════════════════════════════════════════════════════════════════
{
  "updated": true,
  "experimentId": 694
}
```

## After

```json
{
  "id": 694,
  "name": "Free shipping banner (Cloud)",
  "status": "running",
  "hypothesis": "Showing a free express shipping banner increases checkout completion by >= 5% (Flagsmith Cloud replica of the self-hosted Brewbox E1; synthetic traffic only).\n\nExposcope Cloud write check (Development env 121179, Master API key, 2026-11-28)"
}
```
