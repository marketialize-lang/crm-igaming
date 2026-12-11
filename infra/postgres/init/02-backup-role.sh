#!/bin/sh
# Cria um papel separado para dumps completos: leitura apenas, com bypass de RLS.
# O arquivo roda automaticamente em banco novo e também pode ser executado pelo
# instalador/atualizador em um volume existente. A senha é gerada pelo instalador.
set -eu

[ -n "${BACKUP_DB_PASSWORD:-}" ] || exit 0

psql -v ON_ERROR_STOP=1 \
  --username "${POSTGRES_USER:-postgres}" \
  --dbname "${POSTGRES_DB:-crm}" \
  -v backup_db_password="$BACKUP_DB_PASSWORD" \
  -v database_name="${POSTGRES_DB:-crm}" <<'SQL'
SELECT format(
  'CREATE ROLE crm_backup WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS NOREPLICATION',
  :'backup_db_password'
)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_backup')
\gexec

ALTER ROLE crm_backup WITH LOGIN PASSWORD :'backup_db_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS NOREPLICATION;
SELECT format('GRANT CONNECT ON DATABASE %I TO crm_backup', :'database_name')
\gexec
GRANT USAGE ON SCHEMA public TO crm_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO crm_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO crm_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE crm_owner IN SCHEMA public
  GRANT SELECT ON TABLES TO crm_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE crm_owner IN SCHEMA public
  GRANT SELECT ON SEQUENCES TO crm_backup;
SQL
