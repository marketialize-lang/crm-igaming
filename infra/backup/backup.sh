#!/bin/sh
# Uso: backup.sh loop   -> roda todo dia na hora BACKUP_HOUR (UTC)
#      backup.sh once   -> faz um backup agora
#      backup.sh restore <arquivo-no-r2>  -> baixa, decifra e restaura (CUIDADO: sobrescreve dados)
#
# O dump sai do servidor JA criptografado (AES-256 com BACKUP_PASSPHRASE). Guarde a frase em local seguro:
# sem ela o backup nao pode ser restaurado.
set -eu

: "${PGHOST:=postgres}" "${PGUSER:=crm_owner}" "${PGDATABASE:=crm}"
: "${R2_BUCKET:?defina R2_BUCKET}" "${BACKUP_PASSPHRASE:?defina BACKUP_PASSPHRASE}"
: "${BACKUP_HOUR:=3}" "${BACKUP_RETENTION_DAYS:=30}" "${BACKUP_PREFIX:=crm}"
export PGHOST PGUSER PGDATABASE

# rclone configurado so por variaveis de ambiente (remoto "r2")
export RCLONE_CONFIG_R2_TYPE=s3
export RCLONE_CONFIG_R2_PROVIDER="${R2_PROVIDER:-Cloudflare}"
export RCLONE_CONFIG_R2_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID:?defina R2_ACCESS_KEY_ID}"
export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY:?defina R2_SECRET_ACCESS_KEY}"
export RCLONE_CONFIG_R2_ENDPOINT="${R2_ENDPOINT:?defina R2_ENDPOINT (https://<conta>.r2.cloudflarestorage.com)}"
export RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true

do_backup() {
  name="${BACKUP_PREFIX}/$(date -u +%Y-%m-%dT%H%M%SZ).dump.enc"
  echo "[backup] $(date -u) iniciando -> r2:${R2_BUCKET}/${name}"
  pg_dump --format=custom --no-owner \
    | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE \
    | rclone rcat "r2:${R2_BUCKET}/${name}"
  echo "[backup] concluido. Apagando backups com mais de ${BACKUP_RETENTION_DAYS} dias"
  rclone delete --min-age "${BACKUP_RETENTION_DAYS}d" "r2:${R2_BUCKET}/${BACKUP_PREFIX}/" || true
}

case "${1:-loop}" in
  once) do_backup ;;
  restore)
    obj="${2:?informe o arquivo, ex.: crm/2026-11-18T030000Z.dump.enc}"
    echo "[restore] restaurando ${obj} em ${PGDATABASE} (dados atuais serao substituidos)"
    rclone cat "r2:${R2_BUCKET}/${obj}" \
      | openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE \
      | pg_restore --clean --if-exists --no-owner -d "${PGDATABASE}"
    ;;
  loop)
    while true; do
      now=$(date -u +%s)
      target=$(date -u -d "@$(( now - now % 86400 + BACKUP_HOUR * 3600 ))" +%s 2>/dev/null || echo $(( now - now % 86400 + BACKUP_HOUR * 3600 )))
      [ "$target" -le "$now" ] && target=$(( target + 86400 ))
      echo "[backup] proximo backup em $(( (target - now) / 60 )) min"
      sleep $(( target - now ))
      do_backup || echo "[backup] FALHOU — verifique credenciais do R2 e a senha do banco"
    done
    ;;
  *) echo "uso: backup.sh loop|once|restore <arquivo>"; exit 2 ;;
esac
