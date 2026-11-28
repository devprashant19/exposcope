# Exposcope Runtime Benchmark (`F-31`)

Measured live on Windows 11 against self-hosted Flagsmith `2.295.2` and Brewbox (2026-11-26T08:24:47.610Z).
All numbers below were recorded from real wall-clock runs; human manual overhead beyond the timed Playwright page steps is intentionally left unextrapolated.

## Automated `exposcope run --all`

- **Experiments audited:** 2 (`free_shipping_banner`, `checkout_cta_copy`)
- **Planned identities:** 8 (2 × 2 variants × 2 identities/variant)
- **Behaviour profiles per identity:** 6 (`no-scroll`, `half`, `full`, `bounce-3s`, `mobile`, `repeat-visit`)
- **Total parallel browser sessions:** 48
- **Flagsmith CLI + REST calls executed:** 16
- **Total automated wall-clock duration:** **43.87s** (**914 ms/session** amortized across parallel workers)
- **Outputs produced:** terminal readout, offline HTML report (`.exposcope/runs/benchmark-auto/report/index.html`, 65.3 KB), `audit.json`, X-ray screenshots, and Flagsmith CLI call log.

## Manual Single-Tab Walkthrough Stopwatch (Lower Bound, Excluding Human DevTools Latency)

Running the minimum 4 sequential route×variant page checks manually without parallel planning, X-ray overlays, SSR/bounce profiles, or HTML reporting took **8.85s** (**2212 ms/check**):

| Check Step              | Measured Time (ms) |
| ----------------------- | -----------------: |
| `/ (control)`           |               2250 |
| `/ (treatment)`         |               2251 |
| `/checkout (control)`   |               2201 |
| `/checkout (treatment)` |               2146 |

Executing all 48 comparable browser checks sequentially even at machine speed (2212 ms/check, zero human think/DevTools copy-paste time) would require ~**106.2s** sequential runtime, vs **43.87s** end-to-end with Exposcope including identity planning, X-ray screenshots, bias math, AST site location, and offline report assembly.
