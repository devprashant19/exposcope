# syntax=docker/dockerfile:1
# CLI-only image: `docker run --rm exposcope-cli <command> ...`. EXPOSCOPE_CI=1 makes every write refuse, so the image
# only reads. For the full demo (Flagsmith + Brewbox + console) use infra/docker-compose.demo.yml instead.
# Same stages as infra/docker/Dockerfile: build with Node 22, run on the Playwright image whose Chromium matches the
# `playwright` version in pnpm-lock.yaml (1.65.1), with the Flagsmith CLI v2 the planner calls (`flagsmith evaluate`).

ARG NODE_IMAGE=node:22-bookworm-slim
ARG PLAYWRIGHT_IMAGE=mcr.microsoft.com/playwright:v1.65.1-noble
ARG FLAGSMITH_CLI_VERSION=2.0.0

FROM ${NODE_IMAGE} AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN npm install -g pnpm@10.20.0 >/dev/null
WORKDIR /app
# The whole workspace, so the frozen lockfile matches every importer; .dockerignore keeps secrets and media out.
COPY . .
RUN --mount=type=cache,id=exposcope-pnpm-store,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && pnpm install --frozen-lockfile
# Only the CLI and the packages it imports.
RUN pnpm --filter exposcope... build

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
    install -m 0755 flagsmith /usr/local/bin/flagsmith

FROM ${PLAYWRIGHT_IMAGE}
LABEL org.opencontainers.image.source="https://github.com/devprashant19/exposcope" \
      org.opencontainers.image.description="Exposure is a claim. Exposcope checks it." \
      org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production EXPOSCOPE_CI=1
WORKDIR /work
COPY --from=build /app /app
COPY --from=flagsmith-cli /usr/local/bin/flagsmith /usr/local/bin/flagsmith
ENTRYPOINT ["node", "/app/packages/cli/dist/index.js"]
CMD ["--help"]
