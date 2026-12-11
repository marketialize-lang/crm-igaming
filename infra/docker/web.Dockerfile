# syntax=docker/dockerfile:1.7
# Painel (Next.js, output "standalone") — imagem multi-stage, final enxuta e sem root.
# Build a partir da RAIZ do repositorio:  docker build -f infra/docker/web.Dockerfile .

ARG NODE_IMAGE=node:22-alpine

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1 NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY patches ./patches
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@crm/web..."

FROM deps AS build
# O proxy (Caddy) ja manda /api e /ws direto para a API; este valor so vale para as rewrites do Next.
ARG API_INTERNAL_URL=http://api:4000
ENV API_INTERNAL_URL=${API_INTERNAL_URL}
# Estes valores sao publicos e precisam estar disponiveis no build estatico do Next.js.
ARG NEXT_PUBLIC_SALES_WHATSAPP
ARG NEXT_PUBLIC_SALES_EMAIL
ARG NEXT_PUBLIC_SALES_URL
ENV NEXT_PUBLIC_SALES_WHATSAPP=${NEXT_PUBLIC_SALES_WHATSAPP}
ENV NEXT_PUBLIC_SALES_EMAIL=${NEXT_PUBLIC_SALES_EMAIL}
ENV NEXT_PUBLIC_SALES_URL=${NEXT_PUBLIC_SALES_URL}
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @crm/shared build && pnpm --filter @crm/web build
# Normaliza a saida "standalone": em monorepo o server.js pode ficar em apps/web/ ou na raiz do standalone.
RUN set -e; S=apps/web/.next/standalone; \
    if [ -f "$S/apps/web/server.js" ]; then APP="$S/apps/web"; REL=apps/web; else APP="$S"; REL=.; fi; \
    mkdir -p "$APP/.next"; cp -r apps/web/.next/static "$APP/.next/static"; \
    if [ -d apps/web/public ]; then cp -r apps/web/public "$APP/public"; fi; \
    printf '#!/bin/sh\nexec node %s/server.js\n' "$REL" > "$S/start.sh"; chmod +x "$S/start.sh"; \
    mv "$S" /out

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
RUN apk add --no-cache tini wget
WORKDIR /app
# standalone ja traz o server.js e so as dependencias usadas
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD wget -qO- http://127.0.0.1:3000/ >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["/app/start.sh"]
