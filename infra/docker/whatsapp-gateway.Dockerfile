# syntax=docker/dockerfile:1.7
# Gateway de WhatsApp do CRM — multi-stage, final enxuta e sem root.
# Build a partir da RAIZ do repositorio:  docker build -f infra/docker/whatsapp-gateway.Dockerfile .
# NAO inclui o plugin de QR Code (plugins/whatsapp-qr tem imagem e licenca proprias).

ARG NODE_IMAGE=node:22-alpine

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY patches ./patches
COPY packages/shared/package.json packages/shared/
COPY apps/whatsapp-gateway/package.json apps/whatsapp-gateway/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@crm/whatsapp-gateway..."

FROM deps AS build
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/whatsapp-gateway apps/whatsapp-gateway
RUN pnpm --filter @crm/shared build && pnpm --filter @crm/whatsapp-gateway build

FROM base AS prod-deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY patches ./patches
COPY packages/shared/package.json packages/shared/
COPY apps/whatsapp-gateway/package.json apps/whatsapp-gateway/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter "@crm/whatsapp-gateway..."

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
RUN apk add --no-cache tini wget
WORKDIR /repo
COPY --from=prod-deps --chown=node:node /repo ./
COPY --from=build --chown=node:node /repo/packages/shared/dist packages/shared/dist
COPY --from=build --chown=node:node /repo/apps/whatsapp-gateway/dist apps/whatsapp-gateway/dist
USER node
WORKDIR /repo/apps/whatsapp-gateway
EXPOSE 4100
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD wget -qO- http://127.0.0.1:4100/health >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
