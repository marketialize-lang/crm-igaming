#!/usr/bin/env bash
# Teste de ponta a ponta da Fase 1 (local, sem Docker).
#
# Pre-requisitos: Postgres e Redis rodando (service postgresql start; redis-server --daemonize yes),
# API no ar em E2E_API (padrao http://localhost:4000) com migracao e seed feitos, e o usuario admin do seed.
#
#   E2E_EMAIL=admin@demo.local E2E_PASSWORD=... ./scripts/e2e.sh
#
# Opcoes (variaveis): E2E_PLAYERS=300 E2E_DAYS=30 E2E_COUNTRY=BR E2E_CHAOS=1 E2E_SEED=123 E2E_TIMEOUT_S=300
# Para isolar problemas, rode sem caos: E2E_CHAOS=0
set -euo pipefail
cd "$(dirname "$0")/.."

echo "▶ compilando @crm/shared e o simulador"
pnpm --filter @crm/shared build >/dev/null
pnpm --filter @crm/simulator build >/dev/null

API="${E2E_API:-http://localhost:4000}"
if ! curl -fsS -m 5 "$API/api/v1/health" >/dev/null; then
  echo "✖ API fora do ar em $API. Suba com: pnpm --filter @crm/api migrate && pnpm --filter @crm/api seed && pnpm --filter @crm/api start"
  exit 1
fi

node scripts/e2e.mjs
