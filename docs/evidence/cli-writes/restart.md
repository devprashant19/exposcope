# `exposcope restart --execute`

- **Environment:** Development (`http://localhost:8000`)
- **Feature:** `cli_writes_demo` (id `10`)
- **Before:** v1 experiment `14` (`status=paused`)
- **After:** v1 experiment `14` (`status=completed`, `rollout_decision=control`), v2 experiment `15` (`status=running`)

## Command & Output (`exit=0`)

```text
$ pnpm exposcope restart cli_writes_demo --after-score 96 --force-unmerged --execute --yes
════════════════════════════════════════════════════════════════════════
APPROVAL REQUIRED [flagsmith-write]: Step 1/2 (IRREVERSIBLE): Complete "CLI Writes Demo v2" (#14) as control
Risk: Freezes v1 results permanently and rolls everyone back to control.
────────────────────────────────────────────────────────────────────────
POST api/v1/environments/[REDACTED]/experiments/14/complete/
{
  "rollout_decision": "control"
}
════════════════════════════════════════════════════════════════════════

════════════════════════════════════════════════════════════════════════
APPROVAL REQUIRED [flagsmith-write]: Step 2/2: Create & Start "CLI Writes Demo v2 (new)" (readout 2027-02-26)
Risk: Creates and starts v2 experiment; locks feature variations while running.
────────────────────────────────────────────────────────────────────────
POST api/v1/environments/[REDACTED]/experiments/
{
  "name": "CLI Writes Demo v2 (new)",
  "feature": 10,
  "hypothesis": "Throwaway Development experiment for CLI write command verification.\n\n[Exposcope restart 2026-11-28: score 96. Readout: 2027-02-26 (pre-registered; do not stop early)]",
  "metrics": [
    {
      "metric": 1,
      "expected_direction": "increase"
    },
    {
      "metric": 12,
      "expected_direction": "increase"
    }
  ],
  "experiment_rollout": {
    "enabled": true,
    "rollout_percentage": 100,
    "feature_state_value": {
      "type": "string",
      "value": "control"
    },
    "multivariate_feature_state_values": [
      {
        "multivariate_feature_option": 8,
        "percentage_allocation": 50
      }
    ]
  }
}

POST .../experiments/<new_id>/start/
════════════════════════════════════════════════════════════════════════
{
  "oldExperimentId": 14,
  "oldExperimentName": "CLI Writes Demo v2",
  "readoutDateIso": "2027-02-26",
  "requiredPerArm": 14751,
  "calls": [
    {
      "step": 1,
      "method": "POST",
      "path": "api/v1/environments/[REDACTED]/experiments/14/complete/",
      "body": {
        "rollout_decision": "control"
      }
    },
    {
      "step": 3,
      "method": "POST",
      "path": "api/v1/environments/[REDACTED]/experiments/",
      "body": {
        "name": "CLI Writes Demo v2 (new)",
        "feature": 10,
        "hypothesis": "Throwaway Development experiment for CLI write command verification.\n\n[Exposcope restart 2026-11-28: score 96. Readout: 2027-02-26 (pre-registered; do not stop early)]",
        "metrics": [
          {
            "metric": 1,
            "expected_direction": "increase"
          },
          {
            "metric": 12,
            "expected_direction": "increase"
          }
        ],
        "experiment_rollout": {
          "enabled": true,
          "rollout_percentage": 100,
          "feature_state_value": {
            "type": "string",
            "value": "control"
          },
          "multivariate_feature_state_values": [
            {
              "multivariate_feature_option": 8,
              "percentage_allocation": 50
            }
          ]
        }
      }
    },
    {
      "step": 4,
      "method": "POST",
      "path": "api/v1/environments/[REDACTED]/experiments/<new_id>/start/",
      "body": {}
    }
  ],
  "executed": true,
  "newExperimentId": 15
}
```
