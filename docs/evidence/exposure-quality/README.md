# Exposure-Quality Signal & Experiment Annotation Evidence

> **Context:** Prototype of an exposure-quality signal inside Flagsmith experimentation. For every audit and arm, Exposcope computes the share of `$flag_exposure` events whose element was never on screen during the session. With `--annotate-quality` (Development only, gated by human approval via `approve()`), Exposcope appends the verified exposure quality directly to the experiment hypothesis in Flagsmith.

---

## 1. Metric Definition

For each experiment and variant arm:
$$\text{Never-on-Screen Rate} = \frac{\text{Delivered } \$flag\_exposure \text{ events where element was never in viewport}}{\text{Total delivered } \$flag\_exposure \text{ events}}$$

- **B1 (Premature off-screen exposure):** The SDK fires `$flag_exposure` eagerly on page load before scrolling. Across typical scroll profiles (`no-scroll`, `half`, `full`, `bounce-3s`), 3 out of 4 sessions never scroll down to view the banner: **75% of exposures were never on screen**.
- **Clean build (`lab=none` with `useExposureOnView`):** The SDK only sends `$flag_exposure` when the element actually enters the viewport for $\ge 500\text{ms}$ at $\ge 50\%$ ratio. Sessions that never reach the element send zero exposures: **0% of exposures were never on screen (100% on screen)**.

---

## 2. Before State (Flagsmith API)

Before running the audit with `--annotate-quality`, the experiment hypothesis in Development (Experiment #2, `free_shipping_banner`) contained only its original description:

```json
{
  "id": 2,
  "feature": {
    "id": 2,
    "name": "free_shipping_banner",
    "type": "MULTIVARIATE",
    "initial_value": "control",
    "multivariate_options": [
      {
        "id": 2,
        "uuid": "994bb385-adbb-4d69-b238-86f60ed72acc",
        "type": "unicode",
        "integer_value": null,
        "string_value": "banner",
        "boolean_value": null,
        "default_percentage_allocation": 0,
        "key": "banner"
      }
    ]
  },
  "name": "Free shipping banner",
  "hypothesis": "Showing a free express shipping banner increases checkout completion by >= 5%.",
  "status": "running",
  "metrics": [
    {
      "id": 2,
      "metric": 2,
      "metric_name": "Checkout Completed",
      "aggregation": "occurrence",
      "direction": "up",
      "expected_direction": "increase",
      "created_at": "2026-11-26T07:42:27.498339Z"
    },
    {
      "id": 6,
      "metric": 5,
      "metric_name": "Seen: free_shipping_banner",
      "aggregation": "occurrence",
      "direction": "informational",
      "expected_direction": "increase",
      "created_at": "2026-11-26T08:24:54.520782Z"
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
        "multivariate_feature_option": 2,
        "percentage_allocation": 50
      }
    ],
    "audience": {
      "match": "any",
      "segments": []
    }
  },
  "created_at": "2026-11-26T07:42:27.497118Z",
  "updated_at": "2026-11-26T07:42:27.661447Z",
  "started_at": "2026-11-26T07:42:27.657772Z",
  "ended_at": null,
  "rollout_decision": null,
  "rollout_variant": null
}
```

---

## 3. Live Run Transcripts

### A. BugLab B1 Audit (`--query-extra "lab=B1"`): 75% Never On Screen

```bash
$ exposcope run -f free_shipping_banner --query-extra "lab=B1" -n 2 -p no-scroll,half,full,bounce-3s --annotate-quality --yes --no-llm

Exposcope · free_shipping_banner (experiment 2) · 4 identities × 4 profiles
Exposure Integrity Score: 40/100  ✖

  XS-01  Diluted exposure            high      100% of sessions    100% of exposed sessions recorded $flag_exposure without the free_shipping_banner element reaching >=50% viewport visibility for >=500ms.

Exposure quality: 75% of exposures never on screen (12/16) [control=75%, banner=75%]
Flagsmith says +21.1% [-0.8%, +42.9%], 97% chance to win. Among users who saw it: ≈ +105.3% (d=80% [-5.1%, +218.1%], crosses zero).
Report: .exposcope/runs/20261129073925-a8mp/report/index.html
Next:   exposcope fix --run 20261129073925-a8mp     (opens a draft PR after your approval)

════════════════════════════════════════════════════════════════════════
APPROVAL REQUIRED [flagsmith-write]: Annotate experiment "Free shipping banner" (#2)
Risk: Updates experiment hypothesis text in Flagsmith.
────────────────────────────────────────────────────────────────────────
PATCH api/v1/environments/[REDACTED]/experiments/2/
{
  "hypothesis": "Showing a free express shipping banner increases checkout completion by >= 5%.\n\nExposcope: 75% of exposures never on screen (B1, 2026-11-29)"
}
Undo: flagsmith api api/v1/environments/[REDACTED]/experiments/2/ -X PATCH -d '{"hypothesis":"Showing a free express shipping banner increases checkout completion by >= 5%."}'
════════════════════════════════════════════════════════════════════════
✔ Experiment #2 annotated: "Exposcope: 75% of exposures never on screen (B1, 2026-11-29)"
  Undo: flagsmith api api/v1/environments/[REDACTED]/experiments/2/ -X PATCH -d '{"hypothesis":"Showing a free express shipping banner increases checkout completion by >= 5%."}'
```

### B. Clean Build Audit (`--query-extra "lab=none"`): 0% Never On Screen

```bash
$ exposcope run -f free_shipping_banner --query-extra "lab=none" -n 2 -p no-scroll,half,full,bounce-3s --annotate-quality --yes --no-llm

Exposcope · free_shipping_banner (experiment 2) · 4 identities × 4 profiles
Exposure Integrity Score: 100/100  ✔

  No exposure integrity defects found.

Exposure quality: 0% of exposures never on screen (0/4) [control=0%, banner=0%]
Report: .exposcope/runs/20261129073832-pxzw/report/index.html

════════════════════════════════════════════════════════════════════════
APPROVAL REQUIRED [flagsmith-write]: Annotate experiment "Free shipping banner" (#2)
Risk: Updates experiment hypothesis text in Flagsmith.
────────────────────────────────────────────────────────────────────────
PATCH api/v1/environments/[REDACTED]/experiments/2/
{
  "hypothesis": "Showing a free express shipping banner increases checkout completion by >= 5%.\n\nExposcope: 0% of exposures never on screen (clean, 2026-11-29)"
}
Undo: flagsmith api api/v1/environments/[REDACTED]/experiments/2/ -X PATCH -d '{"hypothesis":"Showing a free express shipping banner increases checkout completion by >= 5%."}'
════════════════════════════════════════════════════════════════════════
✔ Experiment #2 annotated: "Exposcope: 0% of exposures never on screen (clean, 2026-11-29)"
  Undo: flagsmith api api/v1/environments/[REDACTED]/experiments/2/ -X PATCH -d '{"hypothesis":"Showing a free express shipping banner increases checkout completion by >= 5%."}'
```

---

## 4. After State (Flagsmith API)

After running both annotations, the experiment hypothesis reflects both the B1 signal and the clean build signal:

```json
{
  "id": 2,
  "feature": {
    "id": 2,
    "name": "free_shipping_banner",
    "type": "MULTIVARIATE",
    "initial_value": "control",
    "multivariate_options": [
      {
        "id": 2,
        "uuid": "994bb385-adbb-4d69-b238-86f60ed72acc",
        "type": "unicode",
        "integer_value": null,
        "string_value": "banner",
        "boolean_value": null,
        "default_percentage_allocation": 0,
        "key": "banner"
      }
    ]
  },
  "name": "Free shipping banner",
  "hypothesis": "Showing a free express shipping banner increases checkout completion by >= 5%.\n\nExposcope: 0% of exposures never on screen (clean, 2026-11-29)\n\nExposcope: 75% of exposures never on screen (B1, 2026-11-29)",
  "status": "running",
  "metrics": [
    {
      "id": 2,
      "metric": 2,
      "metric_name": "Checkout Completed",
      "aggregation": "occurrence",
      "direction": "up",
      "expected_direction": "increase",
      "created_at": "2026-11-26T07:42:27.498339Z"
    },
    {
      "id": 6,
      "metric": 5,
      "metric_name": "Seen: free_shipping_banner",
      "aggregation": "occurrence",
      "direction": "informational",
      "expected_direction": "increase",
      "created_at": "2026-11-26T08:24:54.520782Z"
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
        "multivariate_feature_option": 2,
        "percentage_allocation": 50
      }
    ],
    "audience": {
      "match": "any",
      "segments": []
    }
  },
  "created_at": "2026-11-26T07:42:27.497118Z",
  "updated_at": "2026-11-29T07:39:57.081756Z",
  "started_at": "2026-11-26T07:42:27.657772Z",
  "ended_at": null,
  "rollout_decision": null,
  "rollout_variant": null
}
```

---

## 5. Flagsmith UI Screenshot

Live capture of self-hosted Flagsmith (`2.295.2`, `http://localhost:8000`) showing Experiment #2 (`Free shipping banner`) in the Development environment:

![Flagsmith Experiment with Exposure Quality Annotation](flagsmith-experiment-exposure-quality.png)
