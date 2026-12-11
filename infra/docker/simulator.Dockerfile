# syntax=docker/dockerfile:1.7
# Simulador (so para demo/testes): docker compose --profile demo run --rm simulator --help
ARG NODE_IMAGE=node:22-alpine
FROM ${NODE_IMAGE} AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY patches ./patches
COPY packages/shared packages/shared
COPY apps/simulator apps/simulator
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@crm/simulator..." \
 && pnpm --filter @crm/shared build && pnpm --filter @crm/simulator build

FROM ${NODE_IMAGE}
WORKDIR /repo
COPY --from=build --chown=node:node /repo ./
USER node
WORKDIR /repo/apps/simulator
ENTRYPOINT ["node", "dist/cli.js"]
