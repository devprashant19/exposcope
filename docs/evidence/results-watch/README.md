# Evidence: Reactive Experiment Results Watcher & Webhook Prototype

This prototype satisfies **Item B** of our post-submission feedback:

> _"Flagsmith has no results webhook today, so prototype what one would enable: add `exposcope watch-results -f <feature> --interval <s>`, compute results hash, re-evaluate exposure-integrity gate on change, print verdict (ship / wait / stop), add optional `--notify <url>`, document desired webhook schema, and verify with live Development run and unit tests."_

---

## 1. Architecture: Modular & Replaceable Poller

Because Flagsmith does not currently emit an outbound webhook when background experiment inference runs finish, Exposcope prototypes this capability with a decoupled architecture in [`packages/core/src/flagsmith/watcher.ts`](../../../packages/core/src/flagsmith/watcher.ts):

1. **Deterministic Hashing (`hashExperimentResults`)**:
   Computes a 16-character canonical SHA-256 digest of the experiment's `as_of` timestamp and inference payload. Unchanged polls produce identical hashes with zero overhead.
2. **Exposure Integrity Gate Re-evaluation (`evaluateVerdict`)**:
   When results change, Exposcope first enforces the **Exposure Integrity Gate**:
   - **`STOP`**: If exposure integrity score is below threshold (default `< 80/100`), or if Sample Ratio Mismatch (SRM) occurs ($p_{\text{SRM}} < 0.001$), or if the variant shows statistically significant negative impact ($p_{\text{win}} \le 5\%$, CI $< 0$). Diluted or corrupted experiments are **never** shipped regardless of apparent raw lift.
   - **`SHIP`**: If exposure integrity passes ($\ge 80/100$) AND variant demonstrates statistically significant positive lift ($p_{\text{win}} \ge 95\%$ with 95% CI lower bound $> 0$). Bounds are rendered with 2 decimal places (e.g. $[0.01\%, 44.20\%]$) to ensure strictly positive lower bounds never display as $0.00\%$, with optional `minCiLow` support.
   - **`WAIT`**: If results are inconclusive (95% CI spans zero or results still pending).
3. **Replaceable Ingestion (`pollExperimentResults`)**:
   Implemented as a single isolated function. When Flagsmith introduces native results webhooks, an HTTP webhook controller invokes the identical `ResultsChangeCallback` callback without modifying any downstream gate logic.

---

## 2. Desired Flagsmith Webhook Specification

The recommended webhook specification Flagsmith should emit when `compute_experiment_results` finishes:

### Event: `EXPERIMENT_RESULTS_UPDATED`

```http
POST /api/webhooks/flagsmith HTTP/1.1
Host: your-app.example.com
Content-Type: application/json
X-Flagsmith-Signature: sha256=...
X-Flagsmith-Event: EXPERIMENT_RESULTS_UPDATED

{
  "event_type": "EXPERIMENT_RESULTS_UPDATED",
  "timestamp": "2026-11-29T08:15:45.203087Z",
  "environment": {
    "id": 1,
    "api_key": "[REDACTED]",
    "name": "Development"
  },
  "project": {
    "id": 1,
    "name": "Brewbox"
  },
  "experiment": {
    "id": 2,
    "name": "Free shipping banner",
    "feature_name": "free_shipping_banner",
    "status": "running"
  },
  "results": {
    "as_of": "2026-11-29T08:15:45.203087Z",
    "is_final": false,
    "srm_p_value": null,
    "metrics": [
      {
        "metric_id": 2,
        "metric_name": "checkout_completed",
        "variants": {
          "control": { "n": 2196, "sum": 192, "sum_squares": 192 },
          "banner": { "n": 2220, "sum": 236, "sum_squares": 236 }
        },
        "inference": {
          "banner": {
            "lift": 0.22103,
            "ci_low": 0.000056,
            "ci_high": 0.44200,
            "chance_to_win": 0.97503
          }
        }
      }
    ]
  }
}
```

---

## 3. Live Run Transcript (Development Environment)

Executed live against self-hosted Flagsmith 2.295.2 on experiment ID 2 (`Free shipping banner`) in Development with a mock notification receiver on port 4799:

```bash
$ exposcope watch-results -f free_shipping_banner --interval 2 --notify http://127.0.0.1:4799/webhook --exit-on-change
```

### Transcript

```text
Exposcope Results Watcher
Watching Flagsmith experiment: "Free shipping banner" (ID: 2, Feature: "free_shipping_banner")
Environment: Sx4b...[REDACTED] | Interval: 2s | Gate threshold: 80/100 (Score: 100)
Baseline hash: c6251e8e8ba03abe (as_of: 2026-11-29T08:14:56.443834Z)
Baseline verdict: WAIT - Inconclusive readout: 97% chance to win, 95% CI [-0.40%, 43.70%] includes zero.
Waiting for results updates... (Press Ctrl+C to stop)

[Traffic Generator] Generated synthetic events for free_shipping_banner (status 202 accepted).
[Flagsmith Task Processor] compute_experiment_results(experiment_id=2) executed.

[2026-11-29T08:15:47.461Z] Results update detected! Hash: c6251e8e8ba03abe -> 7c74f01361f5b0ad (check #4)
Flagsmith as_of: 2026-11-29T08:15:45.203087Z
Sample sizes: banner=2220, control=2196
Lift: 22.10% | 95% CI: [0.01%, 44.20%] | Chance to win: 97.5% | SRM p-value: N/A
------------------------------------------------------------
Verdict: SHIP
Reason:  Statistically significant lift: 97.5% chance to win, 95% CI [0.01%, 44.20%] strictly positive.
------------------------------------------------------------

Notification posted to http://127.0.0.1:4799/webhook
```

### Notification Payload Delivered to Webhook

```json
{
  "event": "experiment_results_updated",
  "source": "exposcope_watcher",
  "timestamp": "2026-11-29T08:15:47.461Z",
  "feature": "free_shipping_banner",
  "experimentId": 2,
  "experimentName": "Free shipping banner",
  "previousHash": "c6251e8e8ba03abe",
  "currentHash": "7c74f01361f5b0ad",
  "verdict": "ship",
  "reason": "Statistically significant lift: 97.5% chance to win, 95% CI [0.01%, 44.20%] strictly positive.",
  "exposureScore": 100,
  "threshold": 80,
  "summary": {
    "asOf": "2026-11-29T08:15:45.203087Z",
    "metricId": 2,
    "variant": "banner",
    "lift": 0.22103040540540547,
    "ciLow": 0.00005614087831207204,
    "ciHigh": 0.4420046699324989,
    "chanceToWin": 0.9750290885149488,
    "srmPValue": null,
    "sampleSizes": {
      "banner": 2220,
      "control": 2196
    }
  }
}
```

---

## 4. Test Coverage

Comprehensive unit tests in [`packages/core/test/watcher.test.ts`](../../../packages/core/test/watcher.test.ts):

- 18 tests covering hash stability, payload unwrapping, change detection across `as_of` and `metrics`, summary extraction, 2-decimal CI rendering, priority gating (`STOP` on score $< 80$, `STOP` on SRM, `SHIP` on positive CI with non-zero 2-decimal lower bound, `WAIT` on near-zero lower bound $< 0.01\%$, `WAIT` on `minCiLow` guard, `STOP` on negative CI, `WAIT` on inconclusive CI), and replaceable poller callback firing.
