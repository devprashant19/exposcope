# Server-Side Rendered (SSR) Verification (`record-server` + `XS-13`)

A minimal zero-dependency Node HTTP SSR app ([`apps/ssr-example/server.mjs`](../../../apps/ssr-example/server.mjs)) that evaluates `free_shipping_banner` on the server via Flagsmith's `/api/v1/identities/` endpoint, posts server-side `$flag_exposure` events to `exposcope record-server`, and renders HTML directly.

## Measured Results (Self-Hosted Flagsmith `2.295.2`, `8` identities × `2` profiles = `16` sessions)

| Run                        | Mode                                                              |       Score | Findings                                             | Artifact                               |
| -------------------------- | ----------------------------------------------------------------- | ----------: | ---------------------------------------------------- | -------------------------------------- |
| `ssr-clean`                | Server renders `[data-flag="free_shipping_banner"]` in HTML       | **100/100** | none                                                 | [`audit-clean.json`](audit-clean.json) |
| `ssr-buggy` (`?ssr_bug=1`) | Server records `$flag_exposure`, drops variant fragment from HTML |  **50/100** | `XS-13` (100% high: Server-counted, never delivered) | [`audit-buggy.json`](audit-buggy.json) |

Sample captured server intake lines (`phase: "server"`): [`server-events-sample.ndjson`](server-events-sample.ndjson).

## Reproduce

```bash
set -a && . infra/flagsmith.env && set +a
node packages/cli/dist/index.js record-server --port 4792 --out .exposcope/server-events.ndjson &
pnpm -s exposcope run -c apps/ssr-example/exposcope.yml --run-id ssr-clean --no-llm --ci
: > .exposcope/server-events.ndjson
pnpm -s exposcope run -c apps/ssr-example/exposcope.yml --run-id ssr-buggy --query-extra ssr_bug=1 --no-llm --ci
```
