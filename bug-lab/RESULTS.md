# Brewbox Bug-Lab Evaluation Results

Measured on real Playwright + Flagsmith 2.295.2 (branch `main`, 2026-11-26T08:34:36.555Z).

- **Recall (`B1`..`B10`)**: 10/10 (100.0%)
- **Precision (all cases)**: 10/14 (71.4%)
- **Clean (`?lab=none`) False Positives**: 0

| Lab Case | Expected | Detected | Score(s) | TP | FN | FP | Status | Time (ms) | Notes |
|---|---|---|---|---:|---:|---:|---|---:|---|
| `B1` | XS-01@free_shipping_banner | XS-01@free_shipping_banner | free_shipping_banner=55 | 1 | 0 | 0 | PASS | 24941 | — |
| `B2` | XS-02@free_shipping_banner | XS-02@free_shipping_banner | free_shipping_banner=70 | 1 | 0 | 0 | PASS | 23950 | — |
| `B3` | XS-03@checkout_cta_copy | XS-02@checkout_cta_copy, XS-03@checkout_cta_copy, XS-07@checkout_cta_copy | checkout_cta_copy=0 | 1 | 0 | 2 | PASS | 26102 | Extra finding XS-02 on checkout_cta_copy (100%); Extra finding XS-07 on checkout_cta_copy (100%) |
| `B4` | XS-04@checkout_cta_copy | XS-03@checkout_cta_copy, XS-04@checkout_cta_copy | checkout_cta_copy=78 | 1 | 0 | 1 | PASS | 26319 | Extra finding XS-03 on checkout_cta_copy (17%) |
| `B5` | XS-05@checkout_cta_copy | XS-05@checkout_cta_copy | checkout_cta_copy=40 | 1 | 0 | 0 | PASS | 30062 | — |
| `B6` | XS-06@checkout_cta_copy | XS-06@checkout_cta_copy | checkout_cta_copy=20 | 1 | 0 | 0 | PASS | 29453 | — |
| `B7` | XS-07@free_shipping_banner | XS-07@free_shipping_banner | free_shipping_banner=60 | 1 | 0 | 0 | PASS | 23608 | — |
| `B8` | XS-12@checkout_cta_copy | XS-12@checkout_cta_copy | checkout_cta_copy=20 | 1 | 0 | 0 | PASS | 29092 | — |
| `B9` | XS-09@checkout_cta_copy | XS-03@checkout_cta_copy, XS-09@checkout_cta_copy | checkout_cta_copy=63 | 1 | 0 | 1 | PASS | 29352 | Extra finding XS-03 on checkout_cta_copy (17%) |
| `B10` | XS-11@checkout_cta_copy | XS-11@checkout_cta_copy | checkout_cta_copy=60 | 1 | 0 | 0 | PASS | 29214 | — |
| `none` | _(none)_ | _(none)_ | free_shipping_banner=100, checkout_cta_copy=100 | 0 | 0 | 0 | PASS | 43393 | — |
