# Brewbox Bug-Lab Evaluation Results

Measured on real Playwright + Flagsmith 2.295.2 (branch `main`, 2026-11-27T09:58:22.412Z).

- **Recall (`B1`..`B10`)**: 10/10 (100.0%)
- **Precision (all cases)**: 10/10 (100.0%)
- **Clean (`?lab=none`) False Positives**: 0

| Lab Case | Expected                   | Detected                   | Score(s)                                        |  TP |  FN |  FP | Status | Time (ms) | Notes |
| -------- | -------------------------- | -------------------------- | ----------------------------------------------- | --: | --: | --: | ------ | --------: | ----- |
| `B1`     | XS-01@free_shipping_banner | XS-01@free_shipping_banner | free_shipping_banner=55                         |   1 |   0 |   0 | PASS   |     34216 | —     |
| `B2`     | XS-02@free_shipping_banner | XS-02@free_shipping_banner | free_shipping_banner=70                         |   1 |   0 |   0 | PASS   |     25565 | —     |
| `B3`     | XS-03@checkout_cta_copy    | XS-03@checkout_cta_copy    | checkout_cta_copy=60                            |   1 |   0 |   0 | PASS   |     32223 | —     |
| `B4`     | XS-04@checkout_cta_copy    | XS-04@checkout_cta_copy    | checkout_cta_copy=85                            |   1 |   0 |   0 | PASS   |     29929 | —     |
| `B5`     | XS-05@checkout_cta_copy    | XS-05@checkout_cta_copy    | checkout_cta_copy=40                            |   1 |   0 |   0 | PASS   |     31652 | —     |
| `B6`     | XS-06@checkout_cta_copy    | XS-06@checkout_cta_copy    | checkout_cta_copy=20                            |   1 |   0 |   0 | PASS   |     32216 | —     |
| `B7`     | XS-07@free_shipping_banner | XS-07@free_shipping_banner | free_shipping_banner=60                         |   1 |   0 |   0 | PASS   |     28429 | —     |
| `B8`     | XS-12@checkout_cta_copy    | XS-12@checkout_cta_copy    | checkout_cta_copy=20                            |   1 |   0 |   0 | PASS   |     29991 | —     |
| `B9`     | XS-09@checkout_cta_copy    | XS-09@checkout_cta_copy    | checkout_cta_copy=70                            |   1 |   0 |   0 | PASS   |     30208 | —     |
| `B10`    | XS-11@checkout_cta_copy    | XS-11@checkout_cta_copy    | checkout_cta_copy=60                            |   1 |   0 |   0 | PASS   |     29601 | —     |
| `none`   | _(none)_                   | _(none)_                   | free_shipping_banner=100, checkout_cta_copy=100 |   0 |   0 |   0 | PASS   |     46167 | —     |
