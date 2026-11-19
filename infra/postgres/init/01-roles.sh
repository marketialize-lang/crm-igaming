#!/bin/sh
# Roda UMA vez, na primeira subida do Postgres (volume vazio), como o superusuario "postgres".
#   crm_owner -> dono do banco e das tabelas (migracoes). NAO e superusuario e NAO ignora RLS.
#   crm_app   -> usado pela API e pelo worker em tempo de execucao, SUJEITO a Row-Level Security.
# A senha do superusuario fica so no .env (POSTGRES_SUPERUSER_PASSWORD) e nenhum servico da aplicacao a recebe.
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_owner') THEN
    CREATE ROLE crm_owner LOGIN PASSWORD '${OWNER_DB_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_app') THEN
    CREATE ROLE crm_app LOGIN PASSWORD '${APP_DB_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION;
  END IF;
END
\$\$;
ALTER DATABASE "$POSTGRES_DB" OWNER TO crm_owner;
ALTER SCHEMA public OWNER TO crm_owner;
REVOKE ALL ON DATABASE "$POSTGRES_DB" FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE "$POSTGRES_DB" TO crm_owner;
GRANT CONNECT ON DATABASE "$POSTGRES_DB" TO crm_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SQL
