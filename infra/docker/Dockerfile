# syntax=docker/dockerfile:1
# Exposcope one-command demo images. Built by infra/docker-compose.demo.yml (context = repo root).
#   target `exposcope`: CLI + console on the official Playwright image (Chromium included) + Flagsmith CLI v2
#   target `brewbox`  : the Brewbox demo store, static build served by nginx, /api proxied to Flagsmith
#   target `setup`    : python + bash + curl to run infra/bootstrap.sh and apps/brewbox/scripts/setup-experiments.sh
# No secrets are baked in: Flagsmith keys are created at runtime by `setup` and shared through a volume.

ARG NODE_IMAGE=node:22-bookworm-slim
# Must match the `playwright` version resolved in pnpm-lock.yaml (1.65.1) so the bundled Chromium fits.
ARG PLAYWRIGHT_IMAGE=mcr.microsoft.com/playwright:v1.65.1-noble
ARG FLAGSMITH_CLI_VERSION=2.0.0

# ---------------------------------------------------------------------------------------------
# build: install the workspace and build every package, the console and Brewbox
FROM ${NODE_IMAGE} AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN npm install -g pnpm@10.20.0 >/dev/null
WORKDIR /app
COPY . .
RUN --mount=type=cache,id=exposcope-pnpm-store,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && pnpm install --frozen-lockfile
RUN pnpm build
# Brewbox talks to Flagsmith same-origin (/api -> nginx -> flagsmith:8000), so the same bundle works from the
# host browser and from Chromium inside the exposcope container. The environment key does not exist at build
# time; a placeholder is swapped for the real key when the brewbox container starts.
RUN VITE_FLAGSMITH_ENVIRONMENT_KEY=__EXPOSCOPE_DEMO_ENV_KEY__ \
    VITE_FLAGSMITH_API_URL=/api/v1/ \
    VITE_FLAGSMITH_EVENTS_URL=/api/ \
    pnpm --filter brewbox build

# ---------------------------------------------------------------------------------------------
# flagsmith-cli: the official Go CLI v2 (Exposcope plans identities with `flagsmith evaluate`)
FROM ${NODE_IMAGE} AS flagsmith-cli
ARG FLAGSMITH_CLI_VERSION
ARG TARGETARCH
RUN set -eu; \
    arch="${TARGETARCH:-amd64}"; \
    base="https://github.com/Flagsmith/flagsmith-cli/releases/download/v${FLAGSMITH_CLI_VERSION}"; \
    tgz="flagsmith_${FLAGSMITH_CLI_VERSION}_linux_${arch}.tar.gz"; \
    cd /tmp; \
    node -e "const [u,o]=process.argv.slice(1);fetch(u).then(r=>{if(!r.ok)throw new Error(u+' '+r.status);return r.arrayBuffer()}).then(b=>require('fs').writeFileSync(o,Buffer.from(b)))" "$base/$tgz" "$tgz"; \
    node -e "const [u,o]=process.argv.slice(1);fetch(u).then(r=>{if(!r.ok)throw new Error(u+' '+r.status);return r.text()}).then(t=>require('fs').writeFileSync(o,t))" "$base/checksums.txt" checksums.txt; \
    grep " ${tgz}\$" checksums.txt | sha256sum -c -; \
    tar -xzf "$tgz" flagsmith; \
    install -m 0755 flagsmith /usr/local/bin/flagsmith; \
    /usr/local/bin/flagsmith --version

# ---------------------------------------------------------------------------------------------
# exposcope: runs one real audit of planted bug B1, then keeps serving the console on :4791
FROM ${PLAYWRIGHT_IMAGE} AS exposcope
ENV NODE_ENV=production \
    EXPOSCOPE_UI_HOST=0.0.0.0
WORKDIR /app
COPY --from=build /app /app
COPY --from=flagsmith-cli /usr/local/bin/flagsmith /usr/local/bin/flagsmith
COPY --chmod=0755 infra/docker/exposcope-demo.sh /usr/local/bin/exposcope-demo
EXPOSE 4791
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=30 \
  CMD node -e "fetch('http://127.0.0.1:4791/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["exposcope-demo"]

# ---------------------------------------------------------------------------------------------
# brewbox: static store + same-origin proxy to Flagsmith
FROM nginx:1.27-alpine AS brewbox
COPY --from=build /app/apps/brewbox/dist /opt/brewbox-dist
COPY infra/docker/brewbox-nginx.conf /etc/nginx/conf.d/default.conf
COPY --chmod=0755 infra/docker/brewbox-env.sh /docker-entrypoint.d/40-exposcope-env-key.sh
EXPOSE 5183
HEALTHCHECK --interval=5s --timeout=3s --start-period=5s --retries=20 \
  CMD wget -q -O /dev/null http://127.0.0.1:5183/ || exit 1

# ---------------------------------------------------------------------------------------------
# setup: one-shot, idempotent Flagsmith bootstrap (admin, org, project, envs, keys, experiments)
FROM python:3.12-alpine AS setup
RUN apk add --no-cache bash curl
WORKDIR /work
COPY infra/bootstrap.sh infra/bootstrap.sh
COPY apps/brewbox/scripts/setup-experiments.sh apps/brewbox/scripts/setup-experiments.sh
COPY --chmod=0755 infra/docker/setup.sh /usr/local/bin/exposcope-setup
# The repo scripts write infra/flagsmith.env and apps/brewbox/.env.local next to themselves; inside this
# image those paths point into the shared /demo-env volume, so nothing is ever written into the repo.
RUN mkdir -p /demo-env \
 && ln -s /demo-env/flagsmith.env infra/flagsmith.env \
 && ln -s /demo-env/brewbox.env apps/brewbox/.env.local
CMD ["exposcope-setup"]
