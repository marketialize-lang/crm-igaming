# Conteiner PROPRIO do plugin (licenca GPL-3.0-or-later, separado do nucleo do CRM).
FROM node:22-alpine AS deps
RUN apk add --no-cache git
WORKDIR /plugin
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /plugin
COPY --from=deps /plugin/node_modules ./node_modules
COPY package.json LICENSE NOTICE.md README.md ./
COPY src ./src
RUN mkdir -p /data/sessions && chown -R node:node /data
USER node
VOLUME ["/data/sessions"]
EXPOSE 4200
CMD ["node", "src/main.mjs"]
