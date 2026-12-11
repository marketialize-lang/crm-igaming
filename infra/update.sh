#!/usr/bin/env bash
# Atualizador do CRM / CRM updater / CRM 更新脚本 — roda no servidor onde o sistema esta instalado.
# Feito para funcionar SEM suporte: faz backup, aplica, migra, reinicia, confere a saude e DESFAZ sozinho se algo falhar.
#
#   ./infra/update.sh crm-1.2.0.tar.gz            atualiza a partir de um pacote .tar.gz recebido do fornecedor
#   ./infra/update.sh crm-1.2.0.tar.gz --sha256 <hash>   confere o hash do pacote antes de aplicar
#   ./infra/update.sh --git [REF]                 atualiza a partir do repositorio git (REF = tag/branch; padrao: git pull --ff-only)
#   ./infra/update.sh PACOTE --dry-run            so confere o pacote e mostra o que faria (nada e alterado)
#   ./infra/update.sh --rollback                  volta a ultima atualizacao (restaura o ultimo backup + codigo anterior)
# Outras opcoes:  --yes (nao pergunta)  --keep N (quantos backups manter; padrao 5)  --no-backup (NAO recomendado)
#
# Passos: 1) confere pacote  2) backup do banco + copia do codigo atual (pasta backups/)  3) aplica o codigo novo
#         4) constroi e migra (o migrate valida o checksum das migracoes ja aplicadas)  5) reinicia  6) verifica /health
#         7) se qualquer passo falhar: restaura banco e codigo do passo 2 e sobe a versao anterior.
# Saida: 0 = atualizado · 1 = falhou e voltou a versao anterior · 2 = uso incorreto · 3 = falhou e a volta tambem falhou (veja a mensagem).
set -Eeuo pipefail

ROOT="${CRM_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
cd "$ROOT"
ENV_FILE="${CRM_ENV_FILE:-$ROOT/.env}"
BACKUPS="$ROOT/backups"
COMPOSE=(docker compose -f "$ROOT/infra/docker-compose.yml" --env-file "$ENV_FILE")
HEALTH_TRIES="${UPDATE_HEALTH_TRIES:-36}"
HEALTH_SLEEP="${UPDATE_HEALTH_SLEEP:-5}"

PKG=""; GIT=""; GIT_REF=""; SHA=""; YES=""; DRY=""; KEEP=5; NOBACKUP=""; DO_ROLLBACK=""
while [ $# -gt 0 ]; do
  case "$1" in
    --git) GIT=1; if [ $# -gt 1 ] && [ "${2#-}" = "$2" ]; then GIT_REF="$2"; shift; fi ;;
    --sha256) SHA="${2:?informe o hash}"; shift ;;
    --yes|-y) YES=1 ;;
    --dry-run) DRY=1 ;;
    --keep) KEEP="${2:?informe o numero}"; shift ;;
    --no-backup) NOBACKUP=1 ;;
    --rollback) DO_ROLLBACK=1 ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    -*) echo "opcao desconhecida / unknown option / 未知选项: $1 (--help)"; exit 2 ;;
    *) [ -z "$PKG" ] && PKG="$1" || { echo "so um pacote / one package only / 只能指定一个包"; exit 2; } ;;
  esac
  shift
done

# --- mensagens em 3 idiomas (LANG do servidor; padrao: ingles) ---
case "${UPDATE_LANG:-${LANG:-en}}" in pt*) L=0 ;; zh*) L=2 ;; *) L=1 ;; esac
m() { local t=("$1" "$2" "$3"); printf '%s' "${t[$L]}"; }
say()  { printf '\033[1;33m▶ %s\033[0m\n' "$(m "$@")"; }
ok()   { printf '\033[1;32m✔ %s\033[0m\n' "$(m "$@")"; }
warn() { printf '\033[1;31m! %s\033[0m\n' "$(m "$@")"; }
die()  { printf '\033[1;31m✖ %s\033[0m\n' "$(m "$@")" >&2; exit "${DIE_CODE:-2}"; }

getenv() { grep "^$1=" "$ENV_FILE" 2>/dev/null | head -n1 | cut -d= -f2- || true; }
setenv() {
  local key="$1" value_file tmp
  value_file="$(mktemp)" || return 1
  tmp="$(mktemp "${ENV_FILE}.tmp.XXXXXX")" || { rm -f "$value_file"; return 1; }
  if ! printf '%s' "$2" > "$value_file"; then rm -f "$value_file" "$tmp"; return 1; fi
  if grep -q "^${key}=" "$ENV_FILE" 2>/dev/null; then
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
version_of() { sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$1/apps/api/package.json" 2>/dev/null | head -n1; }
TS="$(date -u +%Y%m%d-%H%M%S)"
CHANGED=""          # 1 depois que o codigo/banco comecaram a ser alterados (a partir daqui, falha = desfazer)
OLD_VERSION=""; NEW_VERSION=""; DUMP=""; SNAP=""; OLD_SHA=""; OLD_REF=""; STAGE=""

[ -f "$ENV_FILE" ] || die "Arquivo .env nao encontrado: rode primeiro ./infra/install.sh" "No .env file: run ./infra/install.sh first" "未找到 .env:请先运行 ./infra/install.sh"
backup_config_complete() {
  [ -n "$(getenv R2_BUCKET)" ] && [ -n "$(getenv R2_ENDPOINT)" ] && \
    [ -n "$(getenv R2_ACCESS_KEY_ID)" ] && [ -n "$(getenv R2_SECRET_ACCESS_KEY)" ] && \
    [ -n "$(getenv BACKUP_AGE_RECIPIENT)" ]
}
if backup_config_complete && [ -z "$(getenv BACKUP_DB_PASSWORD)" ]; then
  command -v openssl >/dev/null || die "openssl nao encontrado para gerar senha do backup." "openssl is required to generate the backup password." "生成备份密码需要 openssl。"
  setenv BACKUP_DB_PASSWORD "$(openssl rand -hex 32)"
fi
chmod 600 "$ENV_FILE"
command -v docker >/dev/null || die "Docker nao encontrado." "Docker not found." "未找到 Docker。"
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 nao encontrado." "Docker Compose v2 not found." "未找到 Docker Compose v2。"
command -v tar >/dev/null || die "tar nao encontrado." "tar not found." "未找到 tar。"

# mesmos perfis do install.sh
PROFILES=()
TUNNEL_MODE="$(getenv CRM_PROXY_MODE)"
if { [ "$TUNNEL_MODE" = tunnel ] || [ -z "$TUNNEL_MODE" ]; } && [ -n "$(getenv TUNNEL_TOKEN)" ]; then
  PROFILES+=(--profile tunnel)
else
  # `compose up` without a profile does not stop an already-running service.
  # Explicitly stop the old Tunnel when this installation is local/HTTPS.
  docker compose -f "$ROOT/infra/docker-compose.yml" --env-file "$ENV_FILE" --profile tunnel stop cloudflared >/dev/null 2>&1 || true
fi
[ "$(getenv WA_PLUGINS)" = qr ] && [ "$(getenv PLUGIN_ENABLED)" = 1 ] && PROFILES+=(--profile whatsapp-qr)
[ "$(getenv TRIAL_MODE)" = 1 ] && PROFILES+=(--profile saas-trial)
[ "$(getenv SCALE)" = 1 ] && PROFILES+=(--profile scale)
[ "$(getenv DEMO_MODE)" = 1 ] && PROFILES+=(--profile demo)
BACKUP_PROFILE_ENABLED=0
if backup_config_complete; then
  PROFILES+=(--profile backup)
  BACKUP_PROFILE_ENABLED=1
elif [ -n "$(getenv R2_BUCKET)$(getenv R2_ENDPOINT)$(getenv R2_ACCESS_KEY_ID)$(getenv R2_SECRET_ACCESS_KEY)$(getenv BACKUP_AGE_RECIPIENT)" ]; then
  warn "Configuracao R2 incompleta; backup diario desativado nesta atualizacao." "R2 configuration is incomplete; daily backup disabled for this update." "R2 配置不完整；本次更新将停用每日备份。"
  docker compose -f "$ROOT/infra/docker-compose.yml" --env-file "$ENV_FILE" --profile backup stop backup >/dev/null 2>&1 || true
fi

compose() { "${COMPOSE[@]}" ${PROFILES[@]+"${PROFILES[@]}"} "$@"; }

health_ok() { compose exec -T proxy wget -qO- http://127.0.0.1:8081/api/v1/health 2>/dev/null | grep -q '"ok":true'; }
wait_health() {
  local i
  for i in $(seq 1 "$HEALTH_TRIES"); do
    health_ok && return 0
    sleep "$HEALTH_SLEEP"
  done
  return 1
}

pg_exec() { compose exec -T -e PGPASSWORD="$(getenv OWNER_DB_PASSWORD)" postgres "$@"; }
# O dump/restore precisa enxergar todas as linhas mesmo nas tabelas com FORCE RLS.
# A senha do superusuario permanece somente no ambiente do container Postgres.
pg_admin_exec() { compose exec -T postgres sh -c 'export PGPASSWORD="$POSTGRES_PASSWORD"; exec "$@"' sh "$@"; }

# ---------------------------------------------------------------- desfazer
restore_code() {
  if [ -n "$OLD_SHA" ]; then
    if [ -n "$OLD_REF" ]; then git checkout -q -f "$OLD_REF" && git reset -q --hard "$OLD_SHA"
    else git checkout -q -f --detach "$OLD_SHA"; fi
  elif [ -n "$SNAP" ] && [ -f "$SNAP" ]; then
    # Pacotes podem introduzir migrações que não existiam no snapshot. Remova
    # esses arquivos antes de restaurar; o migrador executa todo SQL presente
    # que não esteja registrado no banco restaurado.
    local f rel
    while IFS= read -r -d '' f; do
      rel="${f#"$ROOT"/}"
      if ! tar -tzf "$SNAP" | grep -Fqx "./$rel"; then rm -f -- "$f"; fi
    done < <(find "$ROOT/apps/api/drizzle" -maxdepth 1 -type f -name '*.sql' -print0 2>/dev/null)
    local d; for d in apps/*/src packages/*/src plugins/*/src; do [ -d "$d" ] && rm -rf "$d"; done
    tar -xzf "$SNAP" -C "$ROOT"
  fi
}

rollback() { # rollback [codigo de saida em caso de sucesso: 1 = atualizacao falhou, 0 = volta pedida pelo usuario]
  local okcode="${1:-1}"
  trap - ERR; set +e
  warn "FALHOU. Desfazendo: restaurando banco e codigo anteriores (v${OLD_VERSION:-?})..." \
       "FAILED. Rolling back: restoring the previous database and code (v${OLD_VERSION:-?})..." \
       "更新失败。正在回滚:恢复之前的数据库和代码 (v${OLD_VERSION:-?})..."
  local rc=0
  restore_code || rc=1
  if [ -n "$DUMP" ] && [ -s "$DUMP" ]; then
    compose down --remove-orphans >/dev/null 2>&1 || rc=1
    compose up -d --wait postgres redis >/dev/null 2>&1 || rc=1
    pg_admin_exec psql -h 127.0.0.1 -U postgres -d crm -v ON_ERROR_STOP=1 -c "drop schema public cascade; create schema public authorization crm_owner;" >/dev/null || rc=1
    pg_admin_exec pg_restore -h 127.0.0.1 -U postgres -d crm --exit-on-error < "$DUMP" >/dev/null || rc=1
  else
    warn "Sem backup do banco para restaurar (--no-backup?). O codigo pode voltar, mas o schema e os dados podem continuar no estado novo." "No database backup to restore (--no-backup?). Code may be restored, but the schema and data may remain in the new state." "没有可恢复的数据库备份(是否使用了 --no-backup?)。代码可以恢复,但 schema 和数据可能仍处于新版本状态。"
  fi
  compose up -d --build >/dev/null 2>&1 || rc=1
  if [ -z "$DUMP" ] || [ ! -s "$DUMP" ]; then
    if [ "$rc" = 0 ] && wait_health; then
      DIE_CODE=3 die "O codigo anterior foi restaurado e o serviço responde, mas nenhum backup do banco existia. O schema/dados podem permanecer no estado novo; verifique ou restaure o banco manualmente." "Previous code was restored and the service responds, but no database backup existed. The schema/data may remain in the new state; verify or restore the database manually." "已恢复旧代码且服务有响应,但没有数据库备份。schema/数据可能仍处于新版本状态;请手动检查或恢复数据库。"
    fi
    DIE_CODE=3 die "O codigo anterior foi restaurado, mas nenhum backup do banco existia e a saude nao foi confirmada. O schema/dados podem permanecer no estado novo; verifique ou restaure o banco manualmente." "Previous code was restored, but no database backup existed and health was not confirmed. The schema/data may remain in the new state; verify or restore the database manually." "已恢复旧代码,但没有数据库备份且未确认服务健康。schema/数据可能仍处于新版本状态;请手动检查或恢复数据库。"
  fi
  if [ "$rc" = 0 ] && wait_health; then
    ok "Voltamos para a versao anterior (v${OLD_VERSION:-?}) e o sistema esta no ar. Seus dados estao como no backup." \
       "Rolled back to the previous version (v${OLD_VERSION:-?}); the system is up. Your data is as in the backup." \
       "已回滚到之前的版本 (v${OLD_VERSION:-?}),系统运行正常,数据与备份时一致。"
    exit "$okcode"
  fi
  DIE_CODE=3 die "A volta automatica falhou. Seus backups estao em ${BACKUPS}/ (banco: ${DUMP:-nenhum}, codigo: ${SNAP:-nenhum}). Veja docs/ATUALIZACAO.md, secao 'Restaurar manualmente'." \
                 "Automatic rollback failed. Your backups are in ${BACKUPS}/ (database: ${DUMP:-none}, code: ${SNAP:-none}). See docs/en/UPDATING.md, section 'Manual restore'." \
                 "自动回滚失败。备份位于 ${BACKUPS}/(数据库:${DUMP:-无},代码:${SNAP:-无})。请参阅 docs/zh/UPDATING.md「手动恢复」一节。"
}
on_error() { local rc=$?; trap - ERR; if [ -n "$CHANGED" ]; then rollback; fi; exit "$rc"; }
trap on_error ERR
fail() { # fail "pt" "en" "zh"
  trap - ERR
  warn "$@"
  if [ -n "$CHANGED" ]; then rollback; fi
  exit 1
}

mkdir -p "$BACKUPS"; chmod 700 "$BACKUPS"
mkdir "$BACKUPS/.update.lock" 2>/dev/null || die "Ja existe uma atualizacao em andamento (apague $BACKUPS/.update.lock se tiver certeza que nao)." "Another update is running (delete $BACKUPS/.update.lock if you are sure it is not)." "已有更新正在进行(如确认没有,请删除 $BACKUPS/.update.lock)。"
cleanup() { rmdir "$BACKUPS/.update.lock" 2>/dev/null || true; if [ -n "$STAGE" ]; then rm -rf "$STAGE"; fi; return 0; }
trap cleanup EXIT

OLD_VERSION="$(version_of "$ROOT")"

# ---------------------------------------------------------------- --rollback manual
if [ -n "$DO_ROLLBACK" ]; then
  DUMP="$(ls -1t "$BACKUPS"/db-*.dump 2>/dev/null | head -n1 || true)"
  SNAP="$(ls -1t "$BACKUPS"/code-*.tar.gz 2>/dev/null | head -n1 || true)"
  [ -n "$DUMP" ] && [ -n "$SNAP" ] || die "Nao ha backup anterior em $BACKUPS." "No previous backup in $BACKUPS." "$BACKUPS 中没有可用的备份。"
  if [ -z "$YES" ]; then
    read -r -p "$(m "Restaurar $DUMP e $SNAP? Os dados criados depois dele serao PERDIDOS. [s/N] " "Restore $DUMP and $SNAP? Data created after it will be LOST. [y/N] " "恢复 $DUMP 和 $SNAP?之后产生的数据将丢失。[y/N] ")" a
    case "$a" in s|S|y|Y) ;; *) exit 2 ;; esac
  fi
  CHANGED=1; OLD_VERSION="$(basename "$DUMP" | sed -n 's/.*-v\(.*\)\.dump/\1/p')"
  rollback 0
fi

# ---------------------------------------------------------------- 1) conferir a origem
if [ -n "$GIT" ]; then
  command -v git >/dev/null && [ -d .git ] || die "Esta pasta nao e um repositorio git." "This folder is not a git repository." "此目录不是 git 仓库。"
  [ -z "$(git status --porcelain)" ] || die "Ha alteracoes locais nao salvas no git (git status). Salve ou descarte antes de atualizar." "Uncommitted local changes (git status). Commit or discard them first." "存在未提交的本地修改(git status),请先提交或丢弃。"
elif [ -z "$PKG" ]; then
  die "Informe o pacote (.tar.gz) ou use --git. Veja --help." "Give the .tar.gz package or use --git. See --help." "请指定 .tar.gz 包或使用 --git。见 --help。"
else
  [ -f "$PKG" ] || die "Pacote nao encontrado: $PKG" "Package not found: $PKG" "未找到更新包:$PKG"
  if [ -n "$SHA" ]; then
    got="$(sha256sum "$PKG" | cut -d' ' -f1)"
    [ "$got" = "$SHA" ] || die "O hash do pacote nao confere (esperado $SHA, obtido $got). Baixe de novo." "Package hash mismatch (expected $SHA, got $got). Download again." "更新包哈希不匹配(期望 $SHA,实际 $got)。请重新下载。"
  elif [ -f "$PKG.sha256" ]; then
    (cd "$(dirname "$PKG")" && sha256sum -c "$(basename "$PKG").sha256" >/dev/null) || die "O hash do pacote nao confere com $PKG.sha256." "Package hash does not match $PKG.sha256." "更新包哈希与 $PKG.sha256 不符。"
  else
    warn "Sem hash para conferir o pacote (use --sha256 ou um arquivo .sha256 ao lado)." "No hash to verify the package (use --sha256 or a .sha256 file next to it)." "没有可校验更新包的哈希(请使用 --sha256 或同目录 .sha256 文件)。"
  fi
  tar -tzf "$PKG" >/dev/null 2>&1 || die "O arquivo nao e um .tar.gz valido." "The file is not a valid .tar.gz." "该文件不是有效的 .tar.gz。"
  # nada de caminho absoluto, ".." ou links: o pacote so pode escrever dentro da pasta de instalacao
  if tar -tzf "$PKG" | grep -Eq '(^/|(^|/)\.\.(/|$))'; then die "Pacote recusado: contem caminhos inseguros." "Package rejected: unsafe paths." "更新包被拒绝:包含不安全路径。"; fi
  STAGE="$(mktemp -d "$BACKUPS/stage.XXXXXX")"
  tar -xzf "$PKG" -C "$STAGE" --no-same-owner
  if [ -n "$(find "$STAGE" -type l -print -quit)" ]; then die "Pacote recusado: contem links simbolicos." "Package rejected: contains symlinks." "更新包被拒绝:包含符号链接。"; fi
  SRC="$STAGE"
  if [ ! -f "$SRC/apps/api/package.json" ] && [ "$(ls -A "$STAGE" | wc -l)" = 1 ] && [ -d "$STAGE/$(ls -A "$STAGE")" ]; then SRC="$STAGE/$(ls -A "$STAGE")"; fi
  for f in apps/api/package.json apps/api/drizzle infra/docker-compose.yml; do
    [ -e "$SRC/$f" ] || die "Pacote invalido: falta $f." "Invalid package: $f is missing." "无效的更新包:缺少 $f。"
  done
  NEW_VERSION="$(version_of "$SRC")"
fi

# migracoes do banco que o pacote nao conhece = pacote mais antigo que o banco (downgrade): recusa
check_not_older() { # check_not_older <pasta com apps/api/drizzle>
  local applied n
  applied="$(pg_exec psql -U crm_owner -d crm -Atc "select name from _migrations where name like '%.sql' order by name" 2>/dev/null)" || return 2
  while IFS= read -r n; do
    [ -z "$n" ] && continue
    [ -f "$1/apps/api/drizzle/$n" ] || return 1
  done <<< "$applied"
  return 0
}

say "Versao instalada: v${OLD_VERSION:-?}${NEW_VERSION:+  ->  pacote: v$NEW_VERSION}" "Installed version: v${OLD_VERSION:-?}${NEW_VERSION:+  ->  package: v$NEW_VERSION}" "当前版本:v${OLD_VERSION:-?}${NEW_VERSION:+  ->  更新包:v$NEW_VERSION}"
if [ -z "$GIT" ]; then
  if check_not_older "$SRC"; then :; else
    check_rc=$?
    [ "$check_rc" -eq 2 ] && die "Nao foi possivel consultar as migracoes aplicadas; atualizacao interrompida sem alterar dados." "Could not read applied migrations; update stopped without changing data." "无法读取已应用的迁移；更新已停止，未更改数据。"
    die "O pacote e mais antigo que o banco instalado (faltam migracoes). Recusado." "The package is older than the installed database (missing migrations). Refused." "更新包比已安装的数据库旧(缺少迁移),已拒绝。"
  fi
fi
if [ -n "$DRY" ]; then ok "Simulacao concluida: nada foi alterado." "Dry run finished: nothing was changed." "试运行完成:未做任何更改。"; exit 0; fi
if [ -z "$YES" ]; then
  read -r -p "$(m "Atualizar agora? O sistema fica fora do ar por alguns minutos. [s/N] " "Update now? The system will be offline for a few minutes. [y/N] " "现在更新?系统将中断几分钟。[y/N] ")" a
  case "$a" in s|S|y|Y) ;; *) exit 2 ;; esac
fi

# ---------------------------------------------------------------- 2) backup
if [ -z "$NOBACKUP" ]; then
  say "Backup do banco e copia do codigo atual" "Backing up the database and the current code" "正在备份数据库和当前代码"
  DUMP="$BACKUPS/db-$TS-v${OLD_VERSION:-0}.dump"
  pg_admin_exec pg_dump -h 127.0.0.1 -U postgres -d crm --format=custom > "$DUMP" || { rm -f "$DUMP"; DIE_CODE=1 die "Falhou o backup do banco; nada foi alterado." "Database backup failed; nothing was changed." "数据库备份失败;未做任何更改。"; }
  [ -s "$DUMP" ] && pg_exec pg_restore --list < "$DUMP" >/dev/null || { rm -f "$DUMP"; DIE_CODE=1 die "O backup do banco saiu vazio ou corrompido; nada foi alterado." "The database backup is empty or corrupt; nothing was changed." "数据库备份为空或已损坏;未做任何更改。"; }
  chmod 600 "$DUMP"
fi
SNAP="$BACKUPS/code-$TS-v${OLD_VERSION:-0}.tar.gz"
tar -czf "$SNAP" -C "$ROOT" --exclude=./backups --exclude=./.git --exclude=./.env --exclude='./.env.*' --exclude=node_modules --exclude=dist --exclude=.next --exclude=./infra/backup/keys .
chmod 600 "$SNAP"
ok "Backups em $BACKUPS" "Backups saved in $BACKUPS" "备份已保存到 $BACKUPS"

# ---------------------------------------------------------------- 3) aplicar
CHANGED=1
say "Aplicando a nova versao" "Applying the new version" "正在应用新版本"
if [ -n "$GIT" ]; then
  OLD_SHA="$(git rev-parse HEAD)"; OLD_REF="$(git symbolic-ref -q --short HEAD || true)"
  git fetch --tags origin >/dev/null
  if [ -n "$GIT_REF" ]; then
    if git show-ref --verify --quiet "refs/tags/$GIT_REF"; then
      git checkout -q "$GIT_REF"
    elif git show-ref --verify --quiet "refs/remotes/origin/$GIT_REF"; then
      # Advance an existing local branch safely to the freshly fetched remote branch.
      if git show-ref --verify --quiet "refs/heads/$GIT_REF"; then
        git checkout -q "$GIT_REF"
        git merge --ff-only -q "refs/remotes/origin/$GIT_REF"
      else
        git checkout -q --track -b "$GIT_REF" "refs/remotes/origin/$GIT_REF"
      fi
    else
      git checkout -q "$GIT_REF"
    fi
  else
    git pull --ff-only -q
  fi
  NEW_VERSION="$(version_of "$ROOT")"
  if check_not_older "$ROOT"; then :; else
    check_rc=$?
    [ "$check_rc" -eq 2 ] && fail "Nao foi possivel consultar as migracoes aplicadas; atualizacao interrompida." "Could not read applied migrations; update stopped." "无法读取已应用的迁移；更新已停止。"
    fail "A versao escolhida e mais antiga que o banco (faltam migracoes)." "The chosen version is older than the database (missing migrations)." "所选版本比数据库旧(缺少迁移)。"
  fi
else
  for d in apps/*/src packages/*/src plugins/*/src; do
    [ -d "$d" ] && [ -d "$SRC/$d" ] && rm -rf "$d"
  done
  tar -C "$SRC" --exclude=./.env --exclude='./.env.*' --exclude=./backups --exclude=./infra/backup/keys -cf - . | tar -C "$ROOT" --no-same-owner -xf -
  chmod +x "$ROOT/infra/"*.sh 2>/dev/null || true
fi

# ---------------------------------------------------------------- 4) construir e migrar
say "Construindo (alguns minutos)" "Building (a few minutes)" "正在构建(需要几分钟)"
compose build || fail "A construcao falhou." "The build failed." "构建失败。"
say "Migrando o banco (valida o checksum das migracoes ja aplicadas)" "Migrating the database (validates checksums of applied migrations)" "正在迁移数据库(校验已应用迁移的校验和)"
compose run --rm migrate || fail "A migracao falhou." "The migration failed." "迁移失败。"

if [ -n "$(getenv BACKUP_DB_PASSWORD)" ]; then
  say "Preparando o papel de backup (somente leitura, bypass RLS)" "Preparing the backup role (read-only, RLS bypass)" "正在准备备份角色(只读,绕过 RLS)"
  compose up -d --wait postgres || fail "Nao foi possivel atualizar o servico Postgres." "Could not update the Postgres service." "无法更新 Postgres 服务。"
  compose exec -T postgres sh /docker-entrypoint-initdb.d/02-backup-role.sh || fail "Nao foi possivel preparar o papel de backup." "Could not prepare the backup role." "无法准备备份角色。"
fi

# ---------------------------------------------------------------- 5) reiniciar e 6) saude
say "Reiniciando" "Restarting" "正在重启"
compose up -d --remove-orphans || fail "Nao foi possivel reiniciar os servicos." "Could not restart the services." "无法重启服务。"
say "Verificando a saude do sistema" "Checking system health" "正在检查系统健康状态"
wait_health || fail "O sistema nao ficou saudavel a tempo." "The system did not become healthy in time." "系统未能在限定时间内恢复正常。"

# ---------------------------------------------------------------- 7) fim
trap - ERR
ls -1t "$BACKUPS"/db-*.dump 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f
ls -1t "$BACKUPS"/code-*.tar.gz 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f
echo
ok "Atualizado: v${OLD_VERSION:-?} -> v${NEW_VERSION:-?}. Para desfazer: ./infra/update.sh --rollback" \
   "Updated: v${OLD_VERSION:-?} -> v${NEW_VERSION:-?}. To undo: ./infra/update.sh --rollback" \
   "更新完成:v${OLD_VERSION:-?} -> v${NEW_VERSION:-?}。如需撤销:./infra/update.sh --rollback"
