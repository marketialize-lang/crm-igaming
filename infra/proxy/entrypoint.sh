#!/bin/sh
# Entrada do conteiner "proxy" (Caddy). Gera a parte da configuracao que depende do .env e inicia o Caddy.
#
#   CRM_PROXY_MODE        tunnel | https | local (escolhe infra/proxy/sites/<modo>.caddy)
#   LINK_ALLOWED_DOMAINS  hosts permitidos como DESTINO dos links rastreados /r/* (separados por virgula).
#                         Nome exato (casa.com e www.casa.com sao dois itens), sempre https.
#   DEPLOYMENT_MODE       hosted_trial = instancia de teste gratis do vendedor: lista vazia bloqueia TODO destino.
#
# Os links /r/* sao conferidos pela API (dominios da casa + esta lista). O proxy e a ultima barreira:
# um redirecionamento (3xx) de /r/* para fora da lista vira 403, mesmo que a API deixe passar.
set -eu

OUT=/tmp/crm-proxy
mkdir -p "$OUT"
MODE="${CRM_PROXY_MODE:-local}"
# O Caddy so usa o padrao de {$ACME_EMAIL:...} quando a variavel NAO existe; vazia (modos local e tunnel) quebra a config.
[ -n "${ACME_EMAIL:-}" ] || export ACME_EMAIL="admin@localhost"
case "$MODE" in
  tunnel|https|local) ;;
  *) echo "[proxy] CRM_PROXY_MODE invalido: '$MODE' (use tunnel, https ou local)" >&2; exit 1 ;;
esac

# Subdomínio dedicado opcional da central do proprietário.
OWNER_HOST="$(printf '%s' "${OWNER_CONSOLE_HOST:-}" | tr 'A-Z' 'a-z')"
if [ -n "$OWNER_HOST" ]; then
  case "$OWNER_HOST" in
    *[!a-z0-9.-]* | .* | *. | *..* | -* | *-)
      echo "[proxy] OWNER_CONSOLE_HOST invalido: use somente um hostname completo" >&2
      exit 1 ;;
    *.*) ;;
    *) echo "[proxy] OWNER_CONSOLE_HOST precisa ser um dominio completo (ex.: owner.example.com)" >&2; exit 1 ;;
  esac
fi

# X-Forwarded-For so e aceito de quem esta na frente do Caddy: o cloudflared (rede interna) no modo tunnel.
# Nos modos https e local o cliente fala direto com o Caddy, entao nenhum cabecalho de encaminhamento vale.
if [ "$MODE" = tunnel ]; then CRM_TRUSTED_PROXIES=private_ranges; else CRM_TRUSTED_PROXIES=127.0.0.1/32; fi
export CRM_TRUSTED_PROXIES

# ---------------------------------------------------------------- destinos permitidos dos links /r/*
LIST="$(printf '%s' "${LINK_ALLOWED_DOMAINS:-}" | tr 'A-Z' 'a-z' | tr ',;' '  ')"
for d in $LIST; do
  case "$d" in
    *[!a-z0-9.-]* | .* | *. | *..* | -* | *-)
      echo "[proxy] LINK_ALLOWED_DOMAINS: '$d' nao e um nome de host valido (sem https://, sem caminho, sem *)" >&2
      exit 1 ;;
  esac
  case "$d" in *.*) ;; *) echo "[proxy] LINK_ALLOWED_DOMAINS: '$d' precisa de dominio completo (ex.: casa.com)" >&2; exit 1 ;; esac
done

F="$OUT/links.caddy"
{
  echo "# Gerado por infra/proxy/entrypoint.sh a partir de LINK_ALLOWED_DOMAINS. Nao edite."
  if [ -n "$LIST" ]; then
    echo "@crm_link_ok {"
    echo "	status 3xx"
    for d in $LIST; do echo "	header Location https://$d/*"; done
    echo "}"
    echo "handle_response @crm_link_ok {"
    echo "	copy_response"
    echo "}"
  fi
  if [ -n "$LIST" ] || [ "${DEPLOYMENT_MODE:-self_hosted}" = hosted_trial ]; then
    cat <<'CADDY'
@crm_link_offsite status 3xx
handle_response @crm_link_offsite {
	header Content-Type "text/plain; charset=utf-8"
	header Cache-Control no-store
	respond "Link bloqueado: o destino nao esta na lista de dominios permitidos desta instalacao.
Link blocked: the destination is not an allowed domain for this installation.
链接已拦截：目标域名不在本系统允许的列表中。
" 403
}
CADDY
  fi
} > "$F"

# O modo Tunnel já aceita o hostname por HTTP interno. No modo HTTPS direto, adicione o
# segundo hostname ao Caddy e emita o certificado sem alterar o domínio do CRM do cliente.
OWNER_SITE="$OUT/owner-site.caddy"
: > "$OWNER_SITE"
if [ "$MODE" = https ] && [ -n "$OWNER_HOST" ]; then
  printf '%s {\n\trequest_header -CF-IPCountry\n\trequest_header -CF-Connecting-IP\n\timport hsts\n\timport crm_routes\n}\n' "$OWNER_HOST" > "$OWNER_SITE"
fi

if [ -n "$LIST" ]; then
  echo "[proxy] links /r/*: destinos permitidos = $(echo $LIST | tr ' ' ',')"
elif [ "${DEPLOYMENT_MODE:-self_hosted}" = hosted_trial ]; then
  echo "[proxy] links /r/*: teste gratis sem LINK_ALLOWED_DOMAINS -> todo redirecionamento bloqueado"
else
  echo "[proxy] links /r/*: sem lista da instalacao (vale so a regra da API por casa)"
fi

exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
