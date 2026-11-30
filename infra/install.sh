#!/usr/bin/env bash
# Instalador do CRM — roda num servidor Linux com Docker.
#
# Escolha UM modo de acesso (o painel nunca fica em HTTP aberto na internet):
#   ./infra/install.sh --tunnel TOKEN --host crm.suacasa.com   RECOMENDADO: Cloudflare Tunnel (HTTPS + protecao DDoS,
#                                                              nenhuma porta aberta no servidor)
#   ./infra/install.sh --domain crm.suacasa.com --email voce@suacasa.com
#                                                              HTTPS direto com certificado automatico (abre 80 e 443)
#   ./infra/install.sh --local                                 so testes: HTTP preso em 127.0.0.1 (acesso por tunel SSH)
#
# Outras opcoes:
#   --scale         processador de filas em conteiner separado (API com RUN_WORKERS=0)
#   --demo          SO DEMONSTRACAO: relogio acelerado (DEMO_MODE=1), dados de demonstracao e simulador
#   --whatsapp-qr   liga o plugin OPCIONAL de WhatsApp por QR Code (viola os termos do WhatsApp; leia o NOTICE)
#   --trial         instancia de TESTE GRATIS do vendedor (perfil saas-trial; ver docs/OPERACAO-TRIAL.md)
#   --revenda       modo revenda (carteira de creditos): exige --vendor-tenant UUID e grava WALLET_VENDOR_TENANT_ID; sem --revenda a carteira fica DESLIGADA
#   --support-whatsapp N / --support-telegram @u / --support-email E   contato de suporte do vendedor (botao "Falar com o suporte")
#   --vendor-tenant UUID   com --trial/--revenda: tenant do vendedor (grava TRIAL_VENDOR_TENANT_ID; sem ele o painel do vendedor fica desligado)
#
# Seguro para rodar de novo: nao sobrescreve segredos do .env (sao gerados uma unica vez).
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"
ENV_FILE="$ROOT/.env"
COMPOSE=(docker compose -f "$ROOT/infra/docker-compose.yml" --env-file "$ENV_FILE")

MODE=""
TUNNEL=""
HOST=""
DOMAIN=""
EMAIL=""
SCALE=""
DEMO=""
WAQR=""
TRIAL=""
VENDOR_TENANT=""
SUPPORT_WA=""; SUPPORT_TG=""; SUPPORT_MAIL=""
RESELLER=""
while [ $# -gt 0 ]; do
  case "$1" in
    --tunnel) TUNNEL="${2:?informe o token}"; MODE=tunnel; shift ;;
    --host) HOST="${2:?informe o hostname publico do tunel}"; shift ;;
    --domain) DOMAIN="${2:?informe o dominio}"; MODE=https; shift ;;
    --email) EMAIL="${2:?informe o e-mail}"; shift ;;
    --local) MODE=local ;;
    --scale) SCALE=1 ;;
    --demo) DEMO=1 ;;
    --whatsapp-qr) WAQR=1 ;;
    --trial) TRIAL=1 ;;
    --revenda) RESELLER=1 ;;
    --support-whatsapp) SUPPORT_WA="${2:?informe o numero}"; shift ;;
    --support-telegram) SUPPORT_TG="${2:?informe o usuario}"; shift ;;
    --support-email) SUPPORT_MAIL="${2:?informe o email}"; shift ;;
    --vendor-tenant) VENDOR_TENANT="${2:?informe o UUID do tenant do vendedor}"; shift ;;
    --seed-demo) DEMO=1 ;; # compatibilidade: dados de demonstracao so existem no modo demonstracao
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "opcao desconhecida: $1 (use --help)"; exit 2 ;;
  esac
  shift
done

say() { printf '\033[1;33m▶ %s\033[0m\n' "$*"; }
ok()  { printf '\033[1;32m✔ %s\033[0m\n' "$*"; }
warn() { printf '\033[1;31m! %s\033[0m\n' "$*"; }
die() { printf '\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }

command -v docker >/dev/null || die "Docker nao encontrado. Instale com: curl -fsSL https://get.docker.com | sh"
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 nao encontrado (docker compose)."
command -v openssl >/dev/null || die "openssl nao encontrado (apt install openssl)."

rand() { openssl rand -base64 "$1" | tr -d '\n'; }
randpw() { openssl rand -hex "$1"; }
getenv() { grep "^$1=" "$ENV_FILE" 2>/dev/null | head -n1 | cut -d= -f2- || true; }
setenv() { # setenv CHAVE VALOR  (cria ou substitui no .env)
  if grep -q "^$1=" "$ENV_FILE"; then
    local tmp; tmp="$(mktemp)"; awk -v k="$1" -v v="$2" 'BEGIN{FS=OFS="="} $1==k{$0=k"="v} {print}' "$ENV_FILE" > "$tmp" && cat "$tmp" > "$ENV_FILE" && rm -f "$tmp"
  else
    echo "$1=$2" >> "$ENV_FILE"
  fi
}
is_ip_or_local() { [[ "$1" =~ ^[0-9.]+$ || "$1" =~ ^\[?[0-9a-fA-F:]+\]?$ || "$1" == localhost* ]]; }

# ---------------------------------------------------------------- segredos (uma unica vez)
if [ ! -f "$ENV_FILE" ]; then
  say "Gerando .env com segredos aleatorios (guarde uma copia em local seguro)"
  umask 077
  cat > "$ENV_FILE" <<ENV
# Gerado por infra/install.sh em $(date -u +%Y-%m-%dT%H:%M:%SZ). NAO compartilhe este arquivo.
BASE_CURRENCY=USD

POSTGRES_SUPERUSER_PASSWORD=$(randpw 24)
OWNER_DB_PASSWORD=$(randpw 24)
APP_DB_PASSWORD=$(randpw 24)
REDIS_PASSWORD=$(randpw 24)
APP_ENCRYPTION_KEY=$(rand 32)
SESSION_SECRET=$(rand 64)

# Acesso (install.sh grava conforme o modo escolhido)
CRM_PROXY_MODE=
CRM_DOMAIN=
ACME_EMAIL=
PUBLIC_BASE_URL=
HTTP_BIND=127.0.0.1
HTTP_PORT=8080
HTTPS_BIND=127.0.0.1
HTTPS_PORT=8443
TUNNEL_TOKEN=

# Backup no Cloudflare R2 (opcional). Chave publica do age: docker compose ... run --rm backup keygen
R2_BUCKET=
R2_ENDPOINT=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
BACKUP_AGE_RECIPIENT=
BACKUP_HOUR=3
BACKUP_PRUNE=0
BACKUP_RETENTION_DAYS=30

RUN_WORKERS=1
SCALE=0
# SO DEMONSTRACAO: relogio acelerado (1440 = 1 dia simulado por minuto real). Nunca com dados reais.
DEMO_MODE=0
DEMO_CLOCK_SPEED=1440

# WhatsApp: segredo do app da Meta (copie do painel de desenvolvedor da Meta) e token de verificacao do webhook
META_APP_SECRET=
WA_PLUGINS=
PLUGIN_ENABLED=0

# Teste gratis (so na instancia do vendedor: install.sh --trial) e e-mail
DEPLOYMENT_MODE=self_hosted
TRIAL_MODE=0
TRIAL_VENDOR_TENANT_ID=
TRIAL_DAYS=2
TRIAL_RETENTION_DAYS=7
TRIAL_MAX_SIGNUPS_PER_DAY=50
# smtp://usuario:senha@host:587?requireTLS=true  ou  smtps://usuario:senha@host:465  (vazio = sem e-mail)
SMTP_URL=
MAIL_FROM=
ENV
  ok ".env criado"
else
  ok ".env existente mantido"
  # Instalacoes antigas: superusuario separado
  [ -n "$(getenv POSTGRES_SUPERUSER_PASSWORD)" ] || { setenv POSTGRES_SUPERUSER_PASSWORD "$(getenv OWNER_DB_PASSWORD)"; warn "Instalacao antiga: o banco ja existente mantem crm_owner como superusuario. Para separar, veja docs/INSTALACAO.md (secao Seguranca)."; }
fi
# Contato de suporte do vendedor (opcional; o dono pode editar depois no painel)
[ -z "$SUPPORT_WA" ] || setenv SUPPORT_WHATSAPP "$SUPPORT_WA"
[ -z "$SUPPORT_TG" ] || setenv SUPPORT_TELEGRAM "$SUPPORT_TG"
[ -z "$SUPPORT_MAIL" ] || setenv SUPPORT_EMAIL "$SUPPORT_MAIL"
# Segredos que versoes novas precisam (gerados uma unica vez, tambem em instalacoes antigas)
ensure_secret() { [ -n "$(getenv "$1")" ] || setenv "$1" "$2"; }
ensure_secret META_VERIFY_TOKEN "$(randpw 24)"
ensure_secret GATEWAY_INTERNAL_TOKEN "$(randpw 32)"
ensure_secret CAPI_INTERNAL_TOKEN "$(randpw 32)"
ensure_secret WA_PLUGIN_QR_SECRET "$(randpw 32)"
ensure_secret PLUGIN_SESSION_KEY "$(rand 32)"
ensure_secret TRIAL_FEEDER_TOKEN "$(randpw 32)"

# ---------------------------------------------------------------- modo de acesso
[ -n "$MODE" ] || MODE="$(getenv CRM_PROXY_MODE)"
if [ -z "$MODE" ] && [ -n "$(getenv TUNNEL_TOKEN)" ]; then MODE=tunnel; fi
if [ -z "$MODE" ]; then
  if [ -t 0 ]; then
    echo "Como o painel sera acessado?"
    echo "  1) Cloudflare Tunnel (recomendado)  2) HTTPS direto no meu dominio  3) Local, so para testes"
    read -r -p "Escolha [1]: " opt || true
    case "${opt:-1}" in
      1) MODE=tunnel; read -r -p "Token do Cloudflare Tunnel: " TUNNEL; read -r -p "Hostname publico configurado no tunel (ex.: crm.suacasa.com): " HOST ;;
      2) MODE=https; read -r -p "Dominio (ex.: crm.suacasa.com): " DOMAIN; read -r -p "E-mail para o certificado: " EMAIL ;;
      3) MODE=local ;;
      *) die "opcao invalida" ;;
    esac
  else
    die "Escolha o modo de acesso: --tunnel TOKEN --host HOST, --domain DOMINIO --email EMAIL, ou --local (veja --help)"
  fi
fi

case "$MODE" in
  tunnel)
    [ -n "$TUNNEL" ] && setenv TUNNEL_TOKEN "$TUNNEL"
    [ -n "$(getenv TUNNEL_TOKEN)" ] || die "Modo tunnel exige o token: --tunnel TOKEN"
    [ -n "$HOST" ] && setenv PUBLIC_BASE_URL "https://${HOST#https://}"
    [ -n "$(getenv PUBLIC_BASE_URL)" ] || die "Informe o hostname publico do tunel: --host crm.suacasa.com"
    # So o tunel entra: nada publicado na internet.
    setenv HTTP_BIND 127.0.0.1; setenv HTTPS_BIND 127.0.0.1; setenv HTTP_PORT 8080; setenv HTTPS_PORT 8443
    ;;
  https)
    [ -n "$DOMAIN" ] || DOMAIN="$(getenv CRM_DOMAIN)"
    [ -n "$EMAIL" ] || EMAIL="$(getenv ACME_EMAIL)"
    DOMAIN="${DOMAIN#https://}"; DOMAIN="${DOMAIN%%/*}"
    [ -n "$DOMAIN" ] || die "Modo HTTPS exige --domain"
    is_ip_or_local "$DOMAIN" && die "Use um dominio (ex.: crm.suacasa.com), nao um IP: o certificado HTTPS precisa de dominio."
    [ -n "$EMAIL" ] || die "Modo HTTPS exige --email (avisos do certificado)"
    setenv CRM_DOMAIN "$DOMAIN"; setenv ACME_EMAIL "$EMAIL"; setenv PUBLIC_BASE_URL "https://$DOMAIN"
    setenv HTTP_BIND 0.0.0.0; setenv HTTP_PORT 80; setenv HTTPS_BIND 0.0.0.0; setenv HTTPS_PORT 443
    ;;
  local)
    setenv HTTP_BIND 127.0.0.1; setenv HTTPS_BIND 127.0.0.1; setenv HTTP_PORT 8080; setenv HTTPS_PORT 8443
    setenv PUBLIC_BASE_URL "http://localhost:8080"
    warn "Modo LOCAL: so para testes. O painel fica em 127.0.0.1:8080 (acesse por tunel SSH). Nao use com dados reais."
    ;;
  *) die "modo desconhecido: $MODE" ;;
esac
setenv CRM_PROXY_MODE "$MODE"

[ "$SCALE" = 1 ] && { setenv SCALE 1; setenv RUN_WORKERS 0; ok "Processador de filas separado ligado"; }
if [ "$DEMO" = 1 ]; then
  setenv DEMO_MODE 1
  warn "MODO DEMONSTRACAO: relogio acelerado e dados de exemplo. Nao use com dados reais."
fi

if [ "$WAQR" = 1 ]; then
  warn "PLUGIN DE QR CODE: nao e a API oficial, viola os termos do WhatsApp e o numero pode ser BANIDO. Leia plugins/whatsapp-qr/NOTICE.md."
  if [ -t 0 ]; then read -r -p "Digite ACEITO para ligar mesmo assim: " ans || true; [ "${ans:-}" = "ACEITO" ] || die "plugin de QR nao ligado"; fi
  setenv WA_PLUGINS qr; setenv PLUGIN_ENABLED 1
  ok "Plugin de QR ligado (cada numero ainda exige o aceite de risco no painel)"
fi
if [ "$RESELLER" = 1 ]; then
  UUID_RE='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  [[ "$VENDOR_TENANT" =~ $UUID_RE ]] || die "--revenda exige --vendor-tenant UUID (tenant do vendedor da carteira)"
  setenv WALLET_VENDOR_TENANT_ID "$VENDOR_TENANT"
  ok "Modo revenda: so o dono do tenant $VENDOR_TENANT recarrega/configura carteiras"
else
  setenv WALLET_VENDOR_TENANT_ID ""
fi
if [ "$TRIAL" = 1 ]; then
  setenv TRIAL_MODE 1
  setenv DEPLOYMENT_MODE hosted_trial
  UUID_RE='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  if [ -n "$VENDOR_TENANT" ]; then
    [[ "$VENDOR_TENANT" =~ $UUID_RE ]] || die "--vendor-tenant precisa ser um UUID"
    setenv TRIAL_VENDOR_TENANT_ID "$VENDOR_TENANT"
  elif [[ "$(getenv TRIAL_VENDOR_TENANT_ID)" =~ $UUID_RE ]]; then
    ok "TRIAL_VENDOR_TENANT_ID mantido do .env"
  else
    h="$(randpw 16)"; setenv TRIAL_VENDOR_TENANT_ID "${h:0:8}-${h:8:4}-4${h:13:3}-a${h:17:3}-${h:20:12}"
    warn "TRIAL_VENDOR_TENANT_ID gerado ao acaso (a API exige um UUID para subir): o painel do vendedor continua DESLIGADO ate voce trocar pelo id do seu tenant (--vendor-tenant UUID ou editar o .env)."
  fi
  [ "$(getenv DEMO_MODE)" = 1 ] && { setenv DEMO_MODE 0; warn "Teste gratis usa o relogio REAL: DEMO_MODE desligado."; }
  [ -n "$(getenv SMTP_URL)" ] || warn "Teste gratis sem SMTP: ninguem recebe o codigo de verificacao. Preencha SMTP_URL no .env e rode de novo."
  [ "$(getenv WA_PLUGINS)" = qr ] && { setenv WA_PLUGINS ""; setenv PLUGIN_ENABLED 0; warn "Teste gratis nunca usa o plugin de QR: desligado."; }
  ok "Instancia de TESTE GRATIS: $(getenv TRIAL_DAYS) dias, WhatsApp so simulado (veja docs/OPERACAO-TRIAL.md)"
fi

PROFILES=()
[ "$MODE" = tunnel ] && PROFILES+=(--profile tunnel)
[ "$(getenv WA_PLUGINS)" = qr ] && [ "$(getenv PLUGIN_ENABLED)" = 1 ] && PROFILES+=(--profile whatsapp-qr)
[ "$(getenv TRIAL_MODE)" = 1 ] && PROFILES+=(--profile saas-trial)
[ "$(getenv SCALE)" = 1 ] && PROFILES+=(--profile scale)
[ "$(getenv DEMO_MODE)" = 1 ] && PROFILES+=(--profile demo)
if [ -n "$(getenv R2_BUCKET)" ]; then
  if [ -n "$(getenv BACKUP_AGE_RECIPIENT)" ]; then PROFILES+=(--profile backup)
  else warn "R2 configurado, mas sem BACKUP_AGE_RECIPIENT: backup NAO ligado. Gere a chave: docker compose -f infra/docker-compose.yml --env-file .env --profile backup run --rm backup keygen"; fi
fi

say "Construindo e subindo (a primeira vez demora alguns minutos)"
"${COMPOSE[@]}" "${PROFILES[@]}" up -d --build

say "Aguardando o sistema ficar saudavel"
for i in $(seq 1 60); do
  if "${COMPOSE[@]}" exec -T proxy wget -qO- http://127.0.0.1:8081/api/v1/health >/dev/null 2>&1; then ok "Sistema no ar"; break; fi
  [ "$i" = 60 ] && die "O sistema nao respondeu. Veja os logs: docker compose -f infra/docker-compose.yml --env-file .env logs api"
  sleep 5
done

if [ "$(getenv DEMO_MODE)" = 1 ]; then
  say "Criando dados de demonstracao"
  "${COMPOSE[@]}" run --rm --no-deps migrate node dist/src/scripts/seed.js
  warn "As senhas de demonstracao apareceram acima e ficam nos logs do Docker. Troque-as e nao use esta instalacao com dados reais."
fi

echo
ok "Pronto!"
case "$MODE" in
  tunnel) echo "   Painel:          $(getenv PUBLIC_BASE_URL)   (pela Cloudflare; nenhuma porta aberta no servidor)" ;;
  https)  echo "   Painel:          $(getenv PUBLIC_BASE_URL)   (HTTPS automatico; HTTP so redireciona)" ;;
  local)  echo "   Painel (teste):  ssh -L 8080:127.0.0.1:8080 usuario@servidor  e abra http://localhost:8080" ;;
esac
[ "$MODE" != local ] && echo "   Webhook da casa: $(getenv PUBLIC_BASE_URL)/api/v1/events"
[ "$MODE" != local ] && echo "   WhatsApp (Meta): URL $(getenv PUBLIC_BASE_URL)/wa/webhooks/meta  ·  token de verificacao no .env (META_VERIFY_TOKEN)"
[ -z "$(getenv META_APP_SECRET)" ] && warn "META_APP_SECRET vazio: o webhook da Meta recusa tudo ate voce preencher (painel de desenvolvedor da Meta > App > Configuracoes basicas)."
[ "$(getenv TRIAL_MODE)" = 1 ] && echo "   Teste gratis:    $(getenv PUBLIC_BASE_URL)/teste-gratis   (operacao: docs/OPERACAO-TRIAL.md)"
echo "   Logs:            docker compose -f infra/docker-compose.yml --env-file .env logs -f api"
