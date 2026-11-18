#!/bin/sh
# Roda UMA vez, na primeira subida do Postgres (volume vazio).
# Cria o papel da aplicacao (crm_app), que fica SUJEITO a Row-Level Security.
# O dono das tabelas (crm_owner) e o POSTGRES_USER e so e usado pelas migracoes.
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_app') THEN
    CREATE ROLE crm_app LOGIN PASSWORD '${APP_DB_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
\$\$;
GRANT CONNECT ON DATABASE "$POSTGRES_DB" TO crm_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SQL
