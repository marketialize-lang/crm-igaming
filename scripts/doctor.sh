#!/usr/bin/env bash
# Relatório pós-instalação. Não imprime variáveis de ambiente nem credenciais.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="$ROOT/.env"
COMPOSE=(docker compose -f "$ROOT/infra/docker-compose.yml" --env-file "$ENV_FILE")
REPORT="${TMPDIR:-/tmp}/crm-doctor-$(date -u +%Y%m%dT%H%M%SZ)-$$.txt"
COOKIE="$(mktemp)"
umask 077
: > "$REPORT"
chmod 600 "$REPORT" "$COOKIE"
trap 'rm -f "$COOKIE"' EXIT
PASS=0; WARN=0; FAIL=0
ok() { printf 'PASS  %s\n' "$1" | tee -a "$REPORT"; PASS=$((PASS+1)); }
warn() { printf 'AVISO %s\n' "$1" | tee -a "$REPORT"; WARN=$((WARN+1)); }
fail() { printf 'FALHA %s\n' "$1" | tee -a "$REPORT"; FAIL=$((FAIL+1)); }
value() { sed -n "s/^$1=//p" "$ENV_FILE" | head -n 1; }

printf 'CRM iGaming — diagnóstico seguro\nData: %s\n\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" | tee "$REPORT"
if [ ! -f "$ENV_FILE" ]; then fail '.env não encontrado; execute ./infra/install.sh'; printf '\nResumo: %s PASS, %s AVISO, %s FALHA\n' "$PASS" "$WARN" "$FAIL"; exit 1; fi
if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then fail 'Docker Compose v2 indisponível'; printf '\nResumo: %s PASS, %s AVISO, %s FALHA\n' "$PASS" "$WARN" "$FAIL"; exit 1; fi

if "${COMPOSE[@]}" exec -T postgres pg_isready -U postgres -d crm >/dev/null 2>&1; then ok 'PostgreSQL aceita conexões'; else fail 'PostgreSQL não está pronto'; fi
if "${COMPOSE[@]}" exec -T redis sh -c 'redis-cli --no-auth-warning -a "$REDIS_PASSWORD" ping 2>/dev/null | grep -q PONG' >/dev/null 2>&1; then ok 'Redis responde PONG'; else fail 'Redis não responde com a senha configurada'; fi
queue_keys="$("${COMPOSE[@]}" exec -T redis sh -c 'redis-cli --no-auth-warning -a "$REDIS_PASSWORD" --scan --pattern "bull:*" 2>/dev/null | wc -l' 2>/dev/null | tr -d '[:space:]')"
if [ -n "$queue_keys" ]; then ok "Redis/Fila disponível ($queue_keys chaves BullMQ; zero é normal sem trabalho pendente)"; else fail 'Não foi possível consultar as filas BullMQ'; fi
if "${COMPOSE[@]}" exec -T proxy wget -qO- http://127.0.0.1:8081/api/v1/health >/dev/null 2>&1; then ok 'API e proxy respondem ao health check'; else fail 'Health check da API/proxy falhou'; fi

base="$(value PUBLIC_BASE_URL)"; base="${base%/}"
if [ -n "$base" ]; then
  code="$(curl -k -sS -o /dev/null -w '%{http_code}' --max-time 12 "$base/api/v1/health" 2>/dev/null || true)"
  if [ "$code" = 200 ]; then ok "URL do painel responde (HTTP $code)"; else fail "URL do painel não respondeu com HTTP 200 (resultado: ${code:-sem conexão})"; fi
  event_code="$(curl -k -sS -o /dev/null -w '%{http_code}' --max-time 12 -X POST -H 'content-type: application/json' --data '{}' "$base/api/v1/events" 2>/dev/null || true)"
  if [ "$event_code" = 401 ] || [ "$event_code" = 403 ] || [ "$event_code" = 400 ]; then ok "Endpoint de eventos recebeu o probe de teste e validou a requisição (HTTP $event_code; assinatura inválida esperada)"; else fail "Endpoint de eventos não confirmou recebimento do probe (HTTP ${event_code:-sem conexão})"; fi
  if [[ "$base" == https://* ]]; then
    tls="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 12 "$base/api/v1/health" 2>/dev/null || true)"
    if [ "$tls" = 200 ]; then ok 'HTTPS válido e serviço público acessível'; else fail "HTTPS/certificado falhou (resultado: ${tls:-sem conexão})"; fi
  else warn 'HTTPS não configurado: a URL atual é HTTP; use modo Tunnel ou HTTPS para produção'; fi
else fail 'PUBLIC_BASE_URL não configurada'; fi

admin="$(value BOOTSTRAP_ADMIN_EMAIL)"; password="$(value BOOTSTRAP_ADMIN_PASSWORD)"
if [ -n "$admin" ] && [ -n "$base" ]; then
  if [ -t 0 ]; then read -r -s -p "Senha do administrador para validar a licença: " entered; echo; password="$entered"; fi
  if [ -z "$password" ]; then warn 'Licença não verificada: informe a senha admin em modo interativo para validar'; else
  export CHECK_ADMIN_EMAIL="$admin" CHECK_ADMIN_PASSWORD="$password"
  payload="$(python3 -c 'import json,os; print(json.dumps({"email":os.environ["CHECK_ADMIN_EMAIL"],"password":os.environ["CHECK_ADMIN_PASSWORD"]}))')"
  status="$(printf '%s' "$payload" | curl -k -sS -c "$COOKIE" -o /dev/null -w '%{http_code}' --max-time 12 -H 'content-type: application/json' --data-binary @- "$base/api/v1/auth/login" 2>/dev/null || true)"
  unset CHECK_ADMIN_EMAIL CHECK_ADMIN_PASSWORD payload password
  if [ "$status" = 200 ]; then
    license_json="$(curl -k -sS -b "$COOKIE" --max-time 12 "$base/api/v1/plan/status" 2>/dev/null || true)"
    if printf '%s' "$license_json" | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if d.get("licensed") is True else 1)' 2>/dev/null; then ok 'Licença validada pelo painel (licenciada)'; else warn 'A conta autenticou, mas não há licença ativa; carregue-a em Configurações → Licença'; fi
  else warn "Licença não verificada: login admin indisponível (HTTP ${status:-sem conexão}); confirme e informe a senha atual"; fi
  fi
else warn 'Licença não verificada: e-mail admin ou URL ausentes'; fi

printf '\nResumo: %s PASS, %s AVISO, %s FALHA\n' "$PASS" "$WARN" "$FAIL" | tee -a "$REPORT"
printf 'Relatório sem segredos: %s\n' "$REPORT"
printf 'Anexe somente o texto acima ao chamado de suporte; nenhum token, senha ou chave foi incluído.\n'
[ "$FAIL" -eq 0 ]
