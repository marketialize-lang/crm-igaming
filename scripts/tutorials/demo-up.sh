#!/usr/bin/env bash
# Sobe a demonstracao dos tutoriais DO ZERO (idempotente): banco crm_demo, Redis db 6, API :4000 (DEMO_MODE=1),
# gateway WhatsApp e meta-capi simulados, painel em build de producao :3000, simulador e dados ricos.
# Uso: scripts/tutorials/demo-up.sh   (DEMO_REBUILD_WEB=1 reconstroi o painel; sem isso so constroi se faltar)
# Credenciais finais: scripts/tutorials/demo-credentials.json
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; ROOT="$(cd "$HERE/../.." && pwd)"; cd "$ROOT"
RUN=/tmp/demo; mkdir -p "$RUN"
say() { printf '\n>> %s\n' "$*"; }

say "derrubando o que estiver no ar"
bash "$HERE/demo-down.sh" >/dev/null 2>&1 || true

say "Postgres e Redis"
pg_isready -q -h localhost || service postgresql start >/dev/null 2>&1 || true
for i in $(seq 1 20); do pg_isready -q -h localhost && break; sleep 1; done
redis-cli ping >/dev/null 2>&1 || { redis-server --daemonize yes >/dev/null; sleep 1; }

set -a; source "$HERE/demo.env"; set +a

say "builds (so o que faltar)"
REB="${DEMO_REBUILD_WEB:-0}"
{ [ "$REB" = "1" ] || [ ! -f packages/shared/dist/index.js ]; } && pnpm --filter @crm/shared build
{ [ "$REB" = "1" ] || [ ! -f apps/api/dist/src/main.js ]; } && pnpm --filter @crm/api build
{ [ "$REB" = "1" ] || [ ! -f apps/simulator/dist/cli.js ]; } && pnpm --filter @crm/simulator build
[ -f apps/whatsapp-gateway/dist/main.js ] || pnpm --filter @crm/whatsapp-gateway build
[ -f apps/meta-capi/dist/main.js ] || pnpm --filter @crm/meta-capi build
if [ "${DEMO_REBUILD_WEB:-0}" = "1" ] || [ ! -f apps/web/.next/BUILD_ID ]; then (cd apps/web && npx next build); fi

say "banco novo (crm_demo) e Redis db 6 limpo"
su postgres -c "psql -q -c 'drop database if exists crm_demo with (force)' -c 'create database crm_demo owner crm_owner'"
redis-cli -n 6 flushdb >/dev/null
node apps/api/dist/src/scripts/migrate.js | tail -1
SEED_WRITE_FILE=1 node apps/api/dist/src/scripts/seed.js >/dev/null

# licenca de demonstracao: par de chaves proprio (nunca versionado) para tirar a faixa "Sem licenca" das gravacoes
LIC="$HERE/.demo-run/license"; mkdir -p "$LIC"
[ -f "$LIC/vendor-private.pem" ] || node --experimental-strip-types apps/api/scripts/license-sign.ts keygen --out "$LIC" >/dev/null 2>&1
export LICENSE_PUBLIC_KEY="$(cat "$LIC/vendor-public.pem")"

say "subindo API, gateway, meta-capi e painel"
nohup python3 -I "$HERE/demo-mock.py" > $RUN/mock.log 2>&1 & echo $! > $RUN/mock.pid
nohup node apps/api/dist/src/main.js > $RUN/api.log 2>&1 & echo $! > $RUN/api.pid
nohup node apps/whatsapp-gateway/dist/main.js > $RUN/gw.log 2>&1 & echo $! > $RUN/gw.pid
nohup node apps/meta-capi/dist/main.js > $RUN/capi.log 2>&1 & echo $! > $RUN/capi.pid
(cd apps/web && API_INTERNAL_URL=http://localhost:4000 nohup npx next start -p 3000 > $RUN/web.log 2>&1 & echo $! > $RUN/web.pid)
for i in $(seq 1 60); do curl -fs localhost:4000/api/v1/health >/dev/null 2>&1 && break; sleep 1; done
for i in $(seq 1 60); do curl -fs -o /dev/null localhost:3000/login 2>/dev/null && break; sleep 1; done

say "simulador: historico de 45 dias nas 3 casas"
python3 -I - <<'PY'
import json, subprocess, os
c = json.load(open("apps/api/.demo-credentials.json"))
plan = {"Casa Colômbia": (400, "CO", "COP", 11), "Lucky Manila": (200, "PH", "PHP", 22), "Golden Vegas": (150, "US", "USD", 33)}
ps = []
for b in c["brands"]:
    n, co, cu, s = plan[b["name"]]
    ps.append(subprocess.Popen(["node", "apps/simulator/dist/cli.js", "--api", "http://localhost:4000", "--brand-key=" + b["publicKey"], "--secret=" + b["secret"],
        "--players", str(n), "--seed-days", "45", "--country", co, "--currency", cu, "--seed", str(s)] + (["--radar"] if co == "CO" else []), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
for p in ps:
    assert p.wait() == 0, "simulador falhou"
# fluxo ao vivo curto na Casa Colômbia (cadastros e depositos de hoje), ritmo comprimido
b = next(x for x in c["brands"] if x["name"] == "Casa Colômbia")
subprocess.run(["node", "apps/simulator/dist/cli.js", "--api", "http://localhost:4000", "--brand-key=" + b["publicKey"], "--secret=" + b["secret"],
    "--players", "60", "--live", "--speed", "10", "--live-days", "1", "--duration", "40", "--country", "CO", "--currency", "COP", "--seed", "77", "--prefix", "live"],
    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
PY

say "aguardando o processamento dos eventos"
export PGPASSWORD=crm_owner_dev
for i in $(seq 1 180); do
  n=$(psql -h localhost -U crm_owner crm_demo -Atc "select set_config('app.tenant_id','$(python3 -I -c "import json;print(json.load(open('apps/api/.demo-credentials.json'))['tenantId'])")',false)" -c "select count(*) from events_raw where status='pending'" | tail -1)
  [ "$n" = "0" ] && break; sleep 2
done

say "povoando (senhas, assistente, BM, canais, campanhas, extratos...)"
python3 -I "$HERE/demo-provision.py"

say "modulos novos (lucro real, prova de lucro, radar, RH, financeiro, IA, SMS, chefe no bolso...)"
python3 -I "$HERE/demo-provision-modules.py" custos
node apps/api/dist/src/scripts/seed-uplift-demo.js
python3 -I "$HERE/demo-provision-modules.py" "!custos"

say "PRONTO"
echo "Painel: http://localhost:3000   API: http://localhost:4000/api/v1"
python3 -I -c "import json;d=json.load(open('$HERE/demo-credentials.json'));[print(' ',u['role'],u['email'],u['password']) for u in d['users']]"
echo "Credenciais: $HERE/demo-credentials.json"
