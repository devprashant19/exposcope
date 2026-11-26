FROM mcr.microsoft.com/playwright:v1.49.1-noble

WORKDIR /app

ENV COREPACK_ENABLE_STRICT=0
RUN corepack enable && corepack prepare pnpm@10.20.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json vitest.config.ts ./
COPY packages ./packages

RUN pnpm install --frozen-lockfile --offline || pnpm install --frozen-lockfile
RUN pnpm build

ENV EXPOSCOPE_CI=1
ENTRYPOINT ["node", "/app/packages/cli/dist/index.js"]
CMD ["--help"]
