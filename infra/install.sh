#!/usr/bin/env bash
# Instalador do CRM — roda num servidor Linux com Docker.
#   ./infra/install.sh                 instala (ou atualiza) e sobe tudo
#   ./infra/install.sh --seed-demo     tambem cria a conta e casas de demonstracao
#   ./infra/install.sh --tunnel TOKEN  liga o Cloudflare Tunnel com o token informado
#
# Seguro para rodar de novo: nao sobrescreve o .env existente (os segredos sao gerados uma unica vez).
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"
ENV_FILE="$ROOT/.env"
COMPOSE=(docker compose -f "$ROOT/infra/docker-compose.yml" --env-file "$ENV_FILE")

SEED_DEMO=0
TUNNEL=""
while [ $# -gt 0 ]; do
  case "$1" in
    --seed-demo) SEED_DEMO=1 ;;
    --tunnel) TUNNEL="${2:?informe o token}"; shift ;;
    -h|--help) sed -n '2,7p' "$0"; exit 0 ;;
    *) echo "opcao desconhecida: $1"; exit 2 ;;
  esac
  shift
done

say() { printf '\033[1;33m▶ %s\033[0m\n' "$*"; }
ok()  { printf '\033[1;32m✔ %s\033[0m\n' "$*"; }
die() { printf '\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }

command -v docker >/dev/null || die "Docker nao encontrado. Instale com: curl -fsSL https://get.docker.com | sh"
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 nao encontrado (docker compose)."
command -v openssl >/dev/null || die "openssl nao encontrado (apt install openssl)."

rand() { openssl rand -base64 "$1" | tr -d '\n'; }
randpw() { openssl rand -hex "$1"; }

if [ ! -f "$ENV_FILE" ]; then
  say "Gerando .env com segredos aleatorios (guarde uma copia em local seguro)"
  read -r -p "Endereco publico do painel (ex.: https://crm.suacasa.com) [http://localhost:8080]: " PUBLIC_URL || true
  PUBLIC_URL="${PUBLIC_URL:-http://localhost:8080}"
  read -r -p "Moeda base do painel consolidado [USD]: " BASE_CUR || true
  BASE_CUR="${BASE_CUR:-USD}"
  umask 077
  cat > "$ENV_FILE" <<ENV
# Gerado por infra/install.sh em $(date -u +%Y-%m-%dT%H:%M:%SZ). NAO compartilhe este arquivo.
PUBLIC_BASE_URL=$PUBLIC_URL
BASE_CURRENCY=$BASE_CUR
HTTP_PORT=8080
HTTP_BIND=0.0.0.0

OWNER_DB_PASSWORD=$(randpw 24)
APP_DB_PASSWORD=$(randpw 24)
REDIS_PASSWORD=$(randpw 24)
APP_ENCRYPTION_KEY=$(rand 32)
SESSION_SECRET=$(rand 64)

# Cloudflare Tunnel (opcional): cole o token e suba com --profile tunnel
TUNNEL_TOKEN=

# Backup no Cloudflare R2 (opcional, --profile backup)
R2_BUCKET=
R2_ENDPOINT=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
BACKUP_PASSPHRASE=$(rand 32)
BACKUP_HOUR=3
BACKUP_RETENTION_DAYS=30

RUN_WORKERS=1
ENV
  ok ".env criado"
else
  ok ".env existente mantido"
fi

if [ -n "$TUNNEL" ]; then
  sed -i.bak "s|^TUNNEL_TOKEN=.*|TUNNEL_TOKEN=$TUNNEL|" "$ENV_FILE" && rm -f "$ENV_FILE.bak"
  ok "Token do Cloudflare Tunnel gravado"
fi

PROFILES=()
grep -q '^TUNNEL_TOKEN=.\+' "$ENV_FILE" && PROFILES+=(--profile tunnel)
grep -q '^R2_BUCKET=.\+' "$ENV_FILE" && PROFILES+=(--profile backup)

say "Construindo e subindo (a primeira vez demora alguns minutos)"
"${COMPOSE[@]}" "${PROFILES[@]}" up -d --build

say "Aguardando o sistema ficar saudavel"
for i in $(seq 1 60); do
  if "${COMPOSE[@]}" exec -T proxy wget -qO- http://127.0.0.1/api/v1/health >/dev/null 2>&1; then
    ok "Sistema no ar"
    break
  fi
  [ "$i" = 60 ] && die "O sistema nao respondeu. Veja os logs: docker compose -f infra/docker-compose.yml logs api"
  sleep 5
done

if [ "$SEED_DEMO" = 1 ]; then
  say "Criando dados de demonstracao"
  "${COMPOSE[@]}" run --rm --no-deps migrate node dist/src/scripts/seed.js
fi

PUBLIC_URL=$(grep '^PUBLIC_BASE_URL=' "$ENV_FILE" | cut -d= -f2-)
PORT=$(grep '^HTTP_PORT=' "$ENV_FILE" | cut -d= -f2-)
echo
ok "Pronto!"
echo "   Painel:          $PUBLIC_URL"
echo "   Acesso direto:   http://<ip-do-servidor>:${PORT:-8080}"
echo "   Webhook da casa: $PUBLIC_URL/api/v1/events"
echo "   Logs:            docker compose -f infra/docker-compose.yml logs -f api"
