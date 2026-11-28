# Next.js App Router Evidence (`apps/next-example`)

Minimal Next.js `15.5.29` App Router app (`apps/next-example`) reproducing `B1` (`XS-01`, diluted below-the-fold exposure) and clean (`none`, IntersectionObserver-gated `getExperimentFlag`) against self-hosted Flagsmith `2.295.2` (Development environment, feature `free_shipping_banner`).

## Setup & Build

```bash
set -a && source infra/flagsmith.env && set +a
export NEXT_PUBLIC_FLAGSMITH_ENV_KEY="$FLAGSMITH_ENVIRONMENT_KEY"
export NEXT_PUBLIC_FLAGSMITH_API="http://localhost:8000/api/v1/"
pnpm --filter next-example build
```

## Audits (`--no-llm`, 8 identities/variant × 6 profiles)

| Run         | Query       |   Score | Findings                          |
| ----------- | ----------- | ------: | --------------------------------- |
| `next-B1`   | `?lab=B1`   |  **40** | `XS-01` Diluted exposure (`high`) |
| `next-none` | `?lab=none` | **100** | _(none)_                          |

```bash
pnpm exposcope run -c apps/next-example/exposcope.yml -f free_shipping_banner --query-extra lab=B1 --run-id next-B1 --no-llm
pnpm exposcope run -c apps/next-example/exposcope.yml -f free_shipping_banner --query-extra lab=none --run-id next-none --no-llm
```
