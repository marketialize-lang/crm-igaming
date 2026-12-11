#!/usr/bin/env bash
# Instalador do CRM — roda num servidor Linux com Docker.
#
# Escolha UM modo de acesso (o painel nunca fica em HTTP aberto na internet):
#   ./infra/install.sh --tunnel --host crm.suacasa.com          RECOMENDADO: Cloudflare Tunnel (HTTPS + protecao DDoS,
#                                                              nenhuma porta aberta no servidor)
#   ./infra/install.sh --domain crm.suacasa.com --email voce@suacasa.com
#                                                              HTTPS direto com certificado automatico (abre 80 e 443)
#   ./infra/install.sh --local                                 so testes: HTTP preso em 127.0.0.1 (acesso por tunel SSH)
#
# Outras opcoes:
#   --scale         processador de filas em conteiner separado (API com RUN_WORKERS=0)
#   --lang IDIOMA --admin-email E-MAIL  idioma e e-mail do administrador
#   --demo          SO DEMONSTRACAO: relogio acelerado (DEMO_MODE=1), dados de demonstracao e simulador
#   --whatsapp-qr   liga o plugin OPCIONAL de WhatsApp por QR Code (viola os termos do WhatsApp; leia o NOTICE)
#   --trial         infraestrutura de avaliação hospedada (simulação protegida; ver docs/OPERACAO-TRIAL.md)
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
export -n TUNNEL 2>/dev/null || true
HOST=""
DOMAIN=""
EMAIL=""
ADMIN_EMAIL=""
LANGUAGE=""
SCALE=""
DEMO=""
WAQR=""
TRIAL=""
VENDOR_TENANT=""
SUPPORT_WA=""; SUPPORT_TG=""; SUPPORT_MAIL=""
RESELLER=""
LEGACY_TUNNEL_ARG=""
while [ $# -gt 0 ]; do
  case "$1" in
    --tunnel)
      MODE=tunnel
      # Compatibilidade temporaria: exemplos gravados em tutoriais antigos ainda passam o token como argumento.
      if [ $# -gt 1 ] && [[ "$2" != -* ]]; then TUNNEL="$2"; LEGACY_TUNNEL_ARG=1; shift; fi
      ;;
    --host) HOST="${2:?informe o hostname publico do tunel}"; shift ;;
    --domain) DOMAIN="${2:?informe o dominio}"; MODE=https; shift ;;
    --email) EMAIL="${2:?informe o e-mail}"; shift ;;
    --admin-email) ADMIN_EMAIL="${2:?informe o e-mail do administrador}"; shift ;;
    --lang) LANGUAGE="${2:?informe pt-BR, en, zh-CN ou es}"; shift ;;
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
    *) echo "opcao desconhecida (use --help)"; exit 2 ;;
  esac
  shift
done
if [ -n "${TUNNEL_TOKEN:-}" ]; then
  [ -n "$TUNNEL" ] || TUNNEL="$TUNNEL_TOKEN"
  unset TUNNEL_TOKEN
fi

say() { printf '\033[1;33m▶ %s\033[0m\n' "$*"; }
ok()  { printf '\033[1;32m✔ %s\033[0m\n' "$*"; }
warn() { printf '\033[1;31m! %s\033[0m\n' "$*"; }
die() { printf '\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }

rand() { openssl rand -base64 "$1" | tr -d '\n'; }
randpw() { openssl rand -hex "$1"; }
getenv() { grep "^$1=" "$ENV_FILE" 2>/dev/null | head -n1 | cut -d= -f2- || true; }
setenv() { # setenv CHAVE VALOR  (cria ou substitui no .env)
  local key="$1" value_file tmp
  value_file="$(mktemp)" || return 1
  tmp="$(mktemp "${ENV_FILE}.tmp.XXXXXX")" || { rm -f "$value_file"; return 1; }
  if ! printf '%s' "$2" > "$value_file"; then rm -f "$value_file" "$tmp"; return 1; fi
  if grep -q "^${key}=" "$ENV_FILE"; then
    if ! awk -F= -v k="$key" -v vf="$value_file" 'BEGIN { getline v < vf } $1==k { $0=k"="v } { print }' "$ENV_FILE" > "$tmp"; then rm -f "$value_file" "$tmp"; return 1; fi
  else
    if ! cat "$ENV_FILE" > "$tmp"; then rm -f "$value_file" "$tmp"; return 1; fi
    if [ -s "$ENV_FILE" ]; then
      last_char="$(tail -c 1 "$ENV_FILE" || true)"
      [ -z "$last_char" ] || printf '\n' >> "$tmp"
    fi
    printf '%s=' "$key" >> "$tmp"
    if ! cat "$value_file" >> "$tmp"; then rm -f "$value_file" "$tmp"; return 1; fi
    printf '\n' >> "$tmp"
  fi
  if ! chmod 600 "$tmp" || ! mv -f "$tmp" "$ENV_FILE"; then rm -f "$value_file" "$tmp"; return 1; fi
  rm -f "$value_file"
}
is_ip_or_local() { [[ "$1" =~ ^[0-9.]+$ || "$1" =~ ^\[?[0-9a-fA-F:]+\]?$ || "$1" == localhost* ]]; }

# Idioma e mensagens de preflight (pt-BR, en, zh-CN, es).
LANGUAGE="${LANGUAGE:-$(getenv INSTALL_LANGUAGE)}"
[ -n "$LANGUAGE" ] || LANGUAGE="${LC_ALL:-${LANG:-pt-BR}}"
case "$LANGUAGE" in en*) LANGUAGE=en ;; zh*) LANGUAGE=zh-CN ;; es*) LANGUAGE=es ;; *) LANGUAGE=pt-BR ;; esac
msg() {
  case "$LANGUAGE:$1" in
    pt-BR:choose_mode) echo "Como você quer acessar o painel? 1) Tunnel (recomendado) 2) HTTPS direto 3) Local (teste)";;
    en:choose_mode) echo "How should the panel be accessed? 1) Tunnel (recommended) 2) Direct HTTPS 3) Local (test)";;
    zh-CN:choose_mode) echo "如何访问面板？1) Tunnel（推荐）2) 直接 HTTPS 3) 本地（测试）";;
    es:choose_mode) echo "¿Cómo desea acceder al panel? 1) Tunnel (recomendado) 2) HTTPS directo 3) Local (prueba)";;
    pt-BR:os) echo "Sistema operacional não reconhecido. O instalador funciona em Ubuntu/Debian/Rocky/Alma/Amazon Linux e aaPanel. macOS/WSL2 são apenas para teste.";;
    en:os) echo "Unrecognized operating system. Supported: Ubuntu/Debian/Rocky/Alma/Amazon Linux and aaPanel. macOS/WSL2 are test only.";;
    zh-CN:os) echo "无法识别的操作系统。支持 Ubuntu/Debian/Rocky/Alma/Amazon Linux 和 aaPanel。macOS/WSL2 仅用于测试。";;
    es:os) echo "Sistema operativo no reconocido. Compatible: Ubuntu/Debian/Rocky/Alma/Amazon Linux y aaPanel. macOS/WSL2 solo para pruebas.";;
    pt-BR:cpu) echo "Falha: são necessários pelo menos 2 vCPU (recomendado: use um servidor maior).";;
    en:cpu) echo "Failed: at least 2 vCPU are required (recommended: use a larger server).";;
    zh-CN:cpu) echo "检查失败：至少需要 2 个 vCPU（建议升级服务器）。";;
    es:cpu) echo "Error: se requieren al menos 2 vCPU (se recomienda un servidor mayor).";;
    pt-BR:ram) echo "Falha: são necessários pelo menos 4 GB de RAM.";;
    en:ram) echo "Failed: at least 4 GB RAM are required.";;
    zh-CN:ram) echo "检查失败：至少需要 4 GB 内存。";;
    es:ram) echo "Error: se requieren al menos 4 GB de RAM.";;
    pt-BR:disk) echo "Falha: são necessários pelo menos 40 GB livres em disco.";;
    en:disk) echo "Failed: at least 40 GB of free disk space are required.";;
    zh-CN:disk) echo "检查失败：磁盘至少需要 40 GB 可用空间。";;
    es:disk) echo "Error: se requieren al menos 40 GB libres en disco.";;
    pt-BR:docker) echo "Falha: Docker e o plugin Compose v2 são necessários. Instale Docker Desktop ou Docker Engine e tente novamente.";;
    en:docker) echo "Failed: Docker and the Compose v2 plugin are required. Install Docker Desktop or Docker Engine and try again.";;
    zh-CN:docker) echo "检查失败：需要 Docker 和 Compose v2 插件。请安装 Docker Desktop 或 Docker Engine 后重试。";;
    es:docker) echo "Error: se requieren Docker y el plugin Compose v2. Instale Docker Desktop o Docker Engine y vuelva a intentarlo.";;
    pt-BR:openssl) echo "Falha: openssl é necessário para gerar os segredos.";;
    en:openssl) echo "Failed: openssl is required to generate secrets.";;
    zh-CN:openssl) echo "检查失败：生成密钥需要 openssl。";;
    es:openssl) echo "Error: se necesita openssl para generar secretos.";;
    pt-BR:r2_incomplete) echo "Configuração R2 incompleta: backup diário não será ativado. Preencha bucket, endpoint, access key, secret key e chave pública age.";;
    en:r2_incomplete) echo "R2 configuration is incomplete: daily backups will stay disabled. Set the bucket, endpoint, access key, secret key, and age public key.";;
    zh-CN:r2_incomplete) echo "R2 配置不完整：每日备份将保持关闭。请填写存储桶、端点、访问密钥、密钥和 age 公钥。";;
    es:r2_incomplete) echo "La configuración de R2 está incompleta: las copias diarias seguirán desactivadas. Complete bucket, endpoint, access key, secret key y clave pública de age.";;
    pt-BR:need_tty) echo "Use --local, --tunnel --host HOST (com TUNNEL_TOKEN no ambiente) ou --domain HOST --email E-MAIL sem terminal.";;
    pt-BR:email) echo "E-mail do administrador inválido. Use --admin-email nome@empresa.com.";;
    en:email) echo "Invalid administrator email. Use --admin-email name@example.com.";;
    zh-CN:email) echo "管理员邮箱无效。请使用 --admin-email name@example.com。";;
    es:email) echo "Correo de administrador no válido. Use --admin-email nombre@example.com.";;
    pt-BR:tunnel_token) echo "Modo Tunnel exige o token de acesso do Cloudflare.";;
    en:tunnel_token) echo "Tunnel mode requires the Cloudflare access token.";;
    zh-CN:tunnel_token) echo "Tunnel 模式需要 Cloudflare 访问 token。";;
    es:tunnel_token) echo "El modo Tunnel requiere el token de acceso de Cloudflare.";;
    pt-BR:tunnel_legacy) echo "Passar o token como argumento está obsoleto e pode expô-lo na lista de processos. Use o prompt oculto do instalador.";;
    en:tunnel_legacy) echo "Passing the token as an argument is deprecated and may expose it in the process list. Use the installer's hidden prompt.";;
    zh-CN:tunnel_legacy) echo "将令牌作为参数传递已弃用，可能会在进程列表中暴露。请使用安装程序的隐藏输入提示。";;
    es:tunnel_legacy) echo "Pasar el token como argumento está obsoleto y puede exponerlo en la lista de procesos. Use el aviso de entrada oculta del instalador.";;
    pt-BR:tunnel_host) echo "Informe o hostname público do Tunnel, por exemplo crm.empresa.com.";;
    en:tunnel_host) echo "Enter the public Tunnel hostname, for example crm.example.com.";;
    zh-CN:tunnel_host) echo "请输入 Tunnel 公共主机名，例如 crm.example.com。";;
    es:tunnel_host) echo "Indique el hostname público del Tunnel, por ejemplo crm.example.com.";;
    pt-BR:https_domain) echo "Modo HTTPS exige --domain nome.empresa.com.";;
    en:https_domain) echo "HTTPS mode requires --domain name.example.com.";;
    zh-CN:https_domain) echo "HTTPS 模式需要 --domain name.example.com。";;
    es:https_domain) echo "El modo HTTPS requiere --domain nombre.example.com.";;
    pt-BR:https_ip) echo "Use um domínio, não um IP: o certificado HTTPS exige nome DNS.";;
    en:https_ip) echo "Use a domain, not an IP address: HTTPS certificates require a DNS name.";;
    zh-CN:https_ip) echo "请使用域名而不是 IP 地址：HTTPS 证书需要 DNS 名称。";;
    es:https_ip) echo "Use un dominio, no una IP: los certificados HTTPS requieren un nombre DNS.";;
    pt-BR:https_email) echo "Modo HTTPS exige --email para avisos do certificado.";;
    en:https_email) echo "HTTPS mode requires --email for certificate notices.";;
    zh-CN:https_email) echo "HTTPS 模式需要 --email 接收证书通知。";;
    es:https_email) echo "El modo HTTPS requiere --email para avisos del certificado.";;
    pt-BR:port) echo "A porta $2 já está em uso. Libere-a ou escolha Tunnel/local; no aaPanel, use Tunnel para manter o Nginx ativo.";;
    en:port) echo "Port $2 is already in use. Free it or choose Tunnel/local; on aaPanel use Tunnel to keep Nginx running.";;
    zh-CN:port) echo "端口 $2 已被占用。请释放端口或选择 Tunnel/local；aaPanel 建议使用 Tunnel 并保留 Nginx。";;
    es:port) echo "El puerto $2 ya está ocupado. Libérelo o elija Tunnel/local; en aaPanel use Tunnel para mantener Nginx activo.";;
    en:need_tty) echo "Use --local, --tunnel --host HOST (with TUNNEL_TOKEN in the environment) or --domain HOST --email EMAIL without a terminal.";;
    zh-CN:need_tty) echo "无交互终端时请使用 --local、--tunnel --host HOST（并在环境变量 TUNNEL_TOKEN 中提供令牌）或 --domain HOST --email EMAIL。";;
    es:need_tty) echo "Sin terminal interactivo, use --local, --tunnel --host HOST (con TUNNEL_TOKEN en el entorno) o --domain HOST --email EMAIL.";;
    *) echo "$1";;
  esac
}
[ -z "$LEGACY_TUNNEL_ARG" ] || warn "$(msg tunnel_legacy)"
preflight() {
  local os=unknown cpu=1 ram=0 disk=0
  if [ -r /etc/os-release ]; then . /etc/os-release; os="${ID:-unknown} ${VERSION_ID:-}"; fi
  case "${ID:-}" in ubuntu|debian|rocky|almalinux|amzn) ok "Sistema detectado: $os";; *)
    if [ "$(uname -s)" = Darwin ]; then warn "macOS: modo de teste; Docker Desktop deve estar ativo";
    elif grep -qi microsoft /proc/version 2>/dev/null; then warn "WSL2 detectado: use Docker Desktop com integração WSL ativada";
    elif [ -f /www/server/panel/BT-Panel ]; then ok "aaPanel detectado";
    else warn "$(msg os)"; fi;;
  esac
  cpu="$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 1)"
  if [ -r /proc/meminfo ]; then ram="$(awk '/MemTotal:/ {printf "%d", $2/1024/1024}' /proc/meminfo)"; elif [ "$(uname -s)" = Darwin ]; then ram="$(sysctl -n hw.memsize | awk '{printf "%d", $1/1024/1024/1024}')"; else ram=0; fi
  disk="$(df -Pk "$ROOT" 2>/dev/null | awk 'NR==2 {printf "%d", $4/1024/1024}')"; disk="${disk:-0}"
  say "Preflight: ${cpu} vCPU · ${ram} GB RAM · ${disk} GB livres"
  [ "$cpu" -ge 2 ] || die "$(msg cpu)"
  [ "$ram" -ge 4 ] || die "$(msg ram)"
  [ "$disk" -ge 40 ] || die "$(msg disk)"
  command -v docker >/dev/null || die "$(msg docker)"
  docker compose version >/dev/null 2>&1 || die "$(msg docker)"
  command -v openssl >/dev/null || die "$(msg openssl)"
  ok "Docker, Compose v2 e OpenSSL encontrados"
}

if [ -z "${INSTALL_LANGUAGE_ARG:-}" ] && [ -z "$(getenv INSTALL_LANGUAGE)" ] && [ -t 0 ]; then
  read -r -p "Idioma / Language / 语言 / Idioma [pt-BR, en, zh-CN, es]: " selected_language || true
  [ -z "${selected_language:-}" ] || LANGUAGE="$selected_language"
  case "$LANGUAGE" in en*) LANGUAGE=en ;; zh*) LANGUAGE=zh-CN ;; es*) LANGUAGE=es ;; *) LANGUAGE=pt-BR ;; esac
fi
preflight

# ---------------------------------------------------------------- segredos (uma unica vez)
FIRST_INSTALL=0
if [ ! -f "$ENV_FILE" ]; then
  FIRST_INSTALL=1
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
BOOTSTRAP_ADMIN_PASSWORD=$(randpw 20)
BOOTSTRAP_ADMIN_EMAIL=
INSTALL_LANGUAGE=pt-BR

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
BACKUP_DB_PASSWORD=
BACKUP_HOUR=3
BACKUP_PRUNE=0
BACKUP_RETENTION_DAYS=30

RUN_WORKERS=1
SCALE=0
# SO DEMONSTRACAO: relogio acelerado (1440 = 1 dia simulado por minuto real). Nunca com dados reais.
DEMO_MODE=0
DEMO_CLOCK_SPEED=1440

# WhatsApp: app ID publico (opcional) e segredo/token de verificacao do app da Meta
META_APP_ID=
META_APP_SECRET=
WA_PLUGINS=
PLUGIN_ENABLED=0

# Teste gratis (so na instancia do vendedor: install.sh --trial) e e-mail
DEPLOYMENT_MODE=self_hosted
TRIAL_MODE=0
TRIAL_VENDOR_TENANT_ID=
TRIAL_RETENTION_DAYS=7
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
chmod 600 "$ENV_FILE"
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
[ -n "$ADMIN_EMAIL" ] || ADMIN_EMAIL="$(getenv BOOTSTRAP_ADMIN_EMAIL)"
if [ -z "$ADMIN_EMAIL" ] && [ -t 0 ]; then
  read -r -p "$(case "$LANGUAGE" in en) echo Administrator email ;; zh-CN) echo 管理员邮箱 ;; es) echo Correo del administrador ;; *) echo E-mail do administrador ;; esac): " ADMIN_EMAIL
fi
[[ "$ADMIN_EMAIL" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]] || die "$(msg email)"
setenv BOOTSTRAP_ADMIN_EMAIL "$ADMIN_EMAIL"
setenv INSTALL_LANGUAGE "$LANGUAGE"

[ -n "$MODE" ] || MODE="$(getenv CRM_PROXY_MODE)"
if [ -z "$MODE" ] && { [ -n "$TUNNEL" ] || [ -n "$(getenv TUNNEL_TOKEN)" ]; }; then MODE=tunnel; fi
if [ -z "$MODE" ]; then
  if [ -t 0 ]; then
    echo "$(msg choose_mode)"
    read -r -p "Escolha [1]: " opt || true
    case "${opt:-1}" in
      1) MODE=tunnel; read -r -p "Public hostname configured in the Tunnel (e.g. crm.example.com): " HOST ;;
      2) MODE=https; read -r -p "Domain (e.g. crm.example.com): " DOMAIN; read -r -p "Email for certificate notices: " EMAIL ;;
      3) MODE=local ;;
      *) die "opcao invalida" ;;
    esac
  else
    die "$(msg need_tty)"
  fi
fi

case "$MODE" in
  tunnel)
    TUNNEL="${TUNNEL:-$(getenv TUNNEL_TOKEN)}"
    if [ -z "$TUNNEL" ] && [ -t 0 ]; then
      read -r -s -p "Cloudflare Tunnel token: " TUNNEL
      printf '\n'
    fi
    [ -n "$TUNNEL" ] || die "$(msg tunnel_token)"
    setenv TUNNEL_TOKEN "$TUNNEL"
    unset TUNNEL
    [ -n "$HOST" ] && setenv PUBLIC_BASE_URL "https://${HOST#https://}"
    [ -n "$(getenv PUBLIC_BASE_URL)" ] || die "$(msg tunnel_host)"
    # So o tunel entra: nada publicado na internet.
    setenv HTTP_BIND 127.0.0.1; setenv HTTPS_BIND 127.0.0.1; setenv HTTP_PORT 8080; setenv HTTPS_PORT 8443
    ;;
  https)
    [ -n "$DOMAIN" ] || DOMAIN="$(getenv CRM_DOMAIN)"
    [ -n "$EMAIL" ] || EMAIL="$(getenv ACME_EMAIL)"
    DOMAIN="${DOMAIN#https://}"; DOMAIN="${DOMAIN%%/*}"
    [ -n "$DOMAIN" ] || die "$(msg https_domain)"
    is_ip_or_local "$DOMAIN" && die "$(msg https_ip)"
    [ -n "$EMAIL" ] || die "$(msg https_email)"
    setenv CRM_DOMAIN "$DOMAIN"; setenv ACME_EMAIL "$EMAIL"; setenv PUBLIC_BASE_URL "https://$DOMAIN"
    setenv HTTP_BIND 0.0.0.0; setenv HTTP_PORT 80; setenv HTTPS_BIND 0.0.0.0; setenv HTTPS_PORT 443
    # A previously configured Tunnel must not keep running after switching modes.
    setenv TUNNEL_TOKEN ""
    "${COMPOSE[@]}" --profile tunnel stop cloudflared >/dev/null 2>&1 || true
    ;;
  local)
    setenv HTTP_BIND 127.0.0.1; setenv HTTPS_BIND 127.0.0.1; setenv HTTP_PORT 8080; setenv HTTPS_PORT 8443
    setenv PUBLIC_BASE_URL "http://localhost:8080"
    # Keep a stale token from re-enabling public ingress on a later update.
    setenv TUNNEL_TOKEN ""
    "${COMPOSE[@]}" --profile tunnel stop cloudflared >/dev/null 2>&1 || true
    warn "Modo LOCAL: so para testes. O painel fica em 127.0.0.1:8080 (acesse por tunel SSH). Nao use com dados reais."
    ;;
  *) die "modo desconhecido: $MODE" ;;
esac
setenv CRM_PROXY_MODE "$MODE"
port_in_use() {
  local port="$1"
  if command -v ss >/dev/null 2>&1; then ss -ltn "sport = :$port" 2>/dev/null | tail -n +2 | grep -q .
  elif command -v lsof >/dev/null 2>&1; then lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1
  else return 1; fi
}
if [ "$MODE" = https ]; then
  for port in 80 443; do port_in_use "$port" && die "$(msg port "$port")"; done
elif [ "$MODE" = local ]; then
  port_in_use 8080 && die "$(msg port 8080)"
fi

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
  ok "Infraestrutura de avaliações hospedadas configurada: WhatsApp simulado; convites e prazos são geridos na Central do Proprietário."
fi

PROFILES=()
BACKUP_PROFILE_ENABLED=0
[ "$MODE" = tunnel ] && PROFILES+=(--profile tunnel)
[ "$(getenv WA_PLUGINS)" = qr ] && [ "$(getenv PLUGIN_ENABLED)" = 1 ] && PROFILES+=(--profile whatsapp-qr)
[ "$(getenv TRIAL_MODE)" = 1 ] && PROFILES+=(--profile saas-trial)
[ "$(getenv SCALE)" = 1 ] && PROFILES+=(--profile scale)
[ "$(getenv DEMO_MODE)" = 1 ] && PROFILES+=(--profile demo)
R2_CONFIGURED="$(getenv R2_BUCKET)$(getenv R2_ENDPOINT)$(getenv R2_ACCESS_KEY_ID)$(getenv R2_SECRET_ACCESS_KEY)$(getenv BACKUP_AGE_RECIPIENT)"
if [ -n "$R2_CONFIGURED" ]; then
  if [ -n "$(getenv R2_BUCKET)" ] && [ -n "$(getenv R2_ENDPOINT)" ] && \
     [ -n "$(getenv R2_ACCESS_KEY_ID)" ] && [ -n "$(getenv R2_SECRET_ACCESS_KEY)" ] && \
     [ -n "$(getenv BACKUP_AGE_RECIPIENT)" ]; then
    ensure_secret BACKUP_DB_PASSWORD "$(randpw 32)"
    PROFILES+=(--profile backup)
    BACKUP_PROFILE_ENABLED=1
  else
    warn "$(msg r2_incomplete)"
    # If an older install left the profile running, stop it rather than leave
    # a restart loop with incomplete R2 credentials.
    "${COMPOSE[@]}" --profile backup stop backup >/dev/null 2>&1 || true
  fi
fi

if [ "$BACKUP_PROFILE_ENABLED" = 1 ] && [ -n "$(getenv BACKUP_DB_PASSWORD)" ]; then
  say "Preparando o usuario de backup isolado (somente leitura, ignora RLS para copiar o banco completo)"
  "${COMPOSE[@]}" up -d --wait postgres
  "${COMPOSE[@]}" exec -T postgres sh /docker-entrypoint-initdb.d/02-backup-role.sh
fi

say "Construindo e subindo (a primeira vez demora alguns minutos)"
"${COMPOSE[@]}" "${PROFILES[@]}" up -d --build

say "Aguardando o sistema ficar saudavel"
for i in $(seq 1 180); do
  if "${COMPOSE[@]}" exec -T proxy wget -qO- http://127.0.0.1:8081/api/v1/health >/dev/null 2>&1; then ok "Sistema no ar"; break; fi
  [ "$i" = 180 ] && die "O sistema nao respondeu. Veja os logs: docker compose -f infra/docker-compose.yml --env-file .env logs api"
  sleep 5
done

bootstrap_result="$("${COMPOSE[@]}" run --rm --no-deps migrate node dist/src/scripts/bootstrap-owner.js)"
initial_admin_password=""
if echo "$bootstrap_result" | grep -q BOOTSTRAP_OWNER_CREATED; then
  initial_admin_password="$(getenv BOOTSTRAP_ADMIN_PASSWORD)"
  setenv BOOTSTRAP_ADMIN_PASSWORD ""
fi
echo "$bootstrap_result"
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
  local)  echo "   Painel (teste):  http://localhost:8080 (ou túnel SSH: ssh -L 8080:127.0.0.1:8080 usuario@servidor)" ;;
esac
[ "$MODE" != local ] && echo "   Webhook da casa: $(getenv PUBLIC_BASE_URL)/api/v1/events"
[ "$MODE" != local ] && echo "   WhatsApp (Meta): URL $(getenv PUBLIC_BASE_URL)/wa/webhooks/meta  ·  token de verificacao no .env (META_VERIFY_TOKEN)"
[ -z "$(getenv META_APP_SECRET)" ] && warn "META_APP_SECRET vazio: o webhook da Meta recusa tudo ate voce preencher (painel de desenvolvedor da Meta > App > Configuracoes basicas)."
[ "$(getenv TRIAL_MODE)" = 1 ] && echo "   Teste gratis:    $(getenv PUBLIC_BASE_URL)/teste-gratis   (operacao: docs/OPERACAO-TRIAL.md)"
if echo "$bootstrap_result" | grep -q BOOTSTRAP_OWNER_CREATED; then
  echo "   Admin:           $(getenv BOOTSTRAP_ADMIN_EMAIL)"
  echo "   Senha inicial:   $initial_admin_password (troque no primeiro acesso)"
fi
unset initial_admin_password
echo "   Próximo passo:   abra a URL, entre e troque a senha; consulte docs/INSTALACAO.md e rode ./scripts/doctor.sh"
echo "   Logs:            docker compose -f infra/docker-compose.yml --env-file .env logs -f api"
