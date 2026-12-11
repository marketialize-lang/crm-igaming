#!/bin/bash
# Backup do Postgres para o Cloudflare R2, criptografado com age (criptografia autenticada).
#
#   backup.sh keygen              gera um par de chaves: a PUBLICA vai no .env (BACKUP_AGE_RECIPIENT),
#                                 a PRIVADA voce guarda FORA do servidor (cofre de senhas, pendrive).
#   backup.sh loop                todo dia na hora BACKUP_HOUR (UTC)
#   backup.sh once                um backup agora
#   backup.sh list                lista os backups no R2
#   backup.sh verify [arquivo]    baixa, decifra e confere o backup (padrao: o mais recente). Exige /keys/age.key
#   backup.sh restore <arquivo>   restaura (SUBSTITUI os dados atuais). Use apenas o perfil backup-restore; exige /keys/age.key
#
# O servidor so tem a chave publica: quem invadir o servidor nao consegue ler backups antigos.
# Recomendado: credencial do R2 SEM permissao de apagar + regra de ciclo de vida no bucket para a retencao
# (assim um invasor nao apaga os backups). Teste a restauracao uma vez por mes com "verify".
set -Eeuo pipefail

cmd="${1:-loop}"

if [ "$cmd" = keygen ]; then
  age-keygen 2>/dev/null
  echo
  echo "1) Copie a linha '# public key: age1...' (sem o '# public key: ') para BACKUP_AGE_RECIPIENT no .env"
  echo "2) Guarde as 3 linhas acima (inclusive AGE-SECRET-KEY-...) FORA do servidor. Sem ela nao ha restauracao."
  exit 0
fi

: "${PGHOST:=postgres}" "${PGUSER:=crm_backup}" "${PGDATABASE:=crm}"
: "${R2_BUCKET:?defina R2_BUCKET}"
: "${BACKUP_HOUR:=3}" "${BACKUP_RETENTION_DAYS:=30}" "${BACKUP_PREFIX:=crm}" "${BACKUP_PRUNE:=0}"
export PGHOST PGUSER PGDATABASE

export RCLONE_CONFIG_R2_TYPE=s3
export RCLONE_CONFIG_R2_PROVIDER="${R2_PROVIDER:-Cloudflare}"
export RCLONE_CONFIG_R2_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID:?defina R2_ACCESS_KEY_ID}"
export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY:?defina R2_SECRET_ACCESS_KEY}"
export RCLONE_CONFIG_R2_ENDPOINT="${R2_ENDPOINT:?defina R2_ENDPOINT (https://<conta>.r2.cloudflarestorage.com)}"
export RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
IDENTITY=/keys/age.key

need_identity() {
  [ -r "$IDENTITY" ] || { echo "coloque a chave PRIVADA em infra/backup/keys/age.key (e apague depois)"; exit 2; }
}

latest() {
  rclone lsf "r2:${R2_BUCKET}/${BACKUP_PREFIX}/" --files-only | sort | tail -n 1
}

do_backup() {
  : "${BACKUP_AGE_RECIPIENT:?defina BACKUP_AGE_RECIPIENT (rode: backup.sh keygen)}"
  name="${BACKUP_PREFIX}/$(date -u +%Y-%m-%dT%H%M%SZ).dump.age"
  echo "[backup] $(date -u) iniciando -> r2:${R2_BUCKET}/${name}"
  # Handle failure explicitly: errexit is disabled inside functions invoked
  # from an `if`/`||` context, so relying on set -e here can print false success.
  if ! pg_dump --format=custom --no-owner | age -r "$BACKUP_AGE_RECIPIENT" | rclone rcat "r2:${R2_BUCKET}/${name}"; then
    echo "[backup] FALHOU — pg_dump, age ou envio ao R2 retornou erro" >&2
    return 1
  fi
  echo "[backup] concluido"
  if [ "$BACKUP_PRUNE" = 1 ]; then
    echo "[backup] apagando backups com mais de ${BACKUP_RETENTION_DAYS} dias"
    rclone delete --min-age "${BACKUP_RETENTION_DAYS}d" "r2:${R2_BUCKET}/${BACKUP_PREFIX}/" || true
  fi
}

case "$cmd" in
  once) do_backup ;;
  list) rclone lsl "r2:${R2_BUCKET}/${BACKUP_PREFIX}/" ;;
  verify)
    need_identity
    obj="${2:-${BACKUP_PREFIX}/$(latest)}"
    echo "[verify] conferindo ${obj}"
    tmp=$(mktemp)
    listing="${tmp}.list"
    trap 'rm -f "$tmp" "$listing"' EXIT
    rclone cat "r2:${R2_BUCKET}/${obj}" | age -d -i "$IDENTITY" > "$tmp"
    pg_restore --list "$tmp" > "$listing"
    n=$(grep -c ';' "$listing" || true)
    [ "$n" -gt 0 ] && echo "[verify] OK: backup legivel, ${n} itens no indice" || { echo "[verify] FALHOU"; exit 1; }
    ;;
  restore)
    need_identity
    obj="${2:?informe o arquivo, ex.: crm/2026-11-18T030000Z.dump.age}"
    echo "[restore] restaurando ${obj} em ${PGDATABASE} (dados atuais serao substituidos)"
    rclone cat "r2:${R2_BUCKET}/${obj}" | age -d -i "$IDENTITY" | pg_restore --exit-on-error --clean --if-exists --no-owner -d "${PGDATABASE}"
    ;;
  loop)
    : "${BACKUP_AGE_RECIPIENT:?defina BACKUP_AGE_RECIPIENT (rode: backup.sh keygen)}"
    while true; do
      now=$(date -u +%s)
      target=$(( now - now % 86400 + BACKUP_HOUR * 3600 ))
      [ "$target" -le "$now" ] && target=$(( target + 86400 ))
      echo "[backup] proximo backup em $(( (target - now) / 60 )) min"
      sleep $(( target - now ))
      do_backup || echo "[backup] FALHOU — verifique credenciais do R2 e a senha do banco"
    done
    ;;
  *) echo "uso: backup.sh keygen|loop|once|list|verify [arquivo]|restore <arquivo>"; exit 2 ;;
esac
