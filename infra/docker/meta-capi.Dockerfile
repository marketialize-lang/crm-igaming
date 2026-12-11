# syntax=docker/dockerfile:1.7
# Servico Meta CAPI (Pixel da Meta pelo servidor) do CRM — multi-stage, final enxuta e sem root.
# Build a partir da RAIZ do repositorio:  docker build -f infra/docker/meta-capi.Dockerfile .

ARG NODE_IMAGE=node:22-alpine

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY patches ./patches
COPY packages/shared/package.json packages/shared/
COPY apps/meta-capi/package.json apps/meta-capi/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@crm/meta-capi..."

FROM deps AS build
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/meta-capi apps/meta-capi
RUN pnpm --filter @crm/shared build && pnpm --filter @crm/meta-capi build

FROM base AS prod-deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY patches ./patches
COPY packages/shared/package.json packages/shared/
COPY apps/meta-capi/package.json apps/meta-capi/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter "@crm/meta-capi..."

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
RUN apk add --no-cache tini wget
WORKDIR /repo
COPY --from=prod-deps --chown=node:node /repo ./
COPY --from=build --chown=node:node /repo/packages/shared/dist packages/shared/dist
COPY --from=build --chown=node:node /repo/apps/meta-capi/dist apps/meta-capi/dist
USER node
WORKDIR /repo/apps/meta-capi
EXPOSE 4300
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD wget -qO- http://127.0.0.1:4300/health >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
