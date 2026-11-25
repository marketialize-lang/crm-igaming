#!/usr/bin/env bash
# Derruba a demonstracao dos tutoriais (API, worker, gateway, meta-capi, simulador, painel). Nao apaga dados.
RUN=/tmp/demo
for n in web sim capi gw api mock; do
  if [ -f "$RUN/$n.pid" ]; then
    pid=$(cat "$RUN/$n.pid"); kill "$pid" 2>/dev/null && echo "parado: $n ($pid)"; rm -f "$RUN/$n.pid"
  fi
done
# sobras (processos filhos do Next etc.)
pkill -f "apps/web/.next/standalone" 2>/dev/null; pkill -f "next start -p 3000" 2>/dev/null; pkill -f "next-server" 2>/dev/null
pkill -f "apps/api/dist/src/main.js" 2>/dev/null; pkill -f "apps/whatsapp-gateway/dist/main.js" 2>/dev/null
pkill -f "apps/meta-capi/dist/main.js" 2>/dev/null; pkill -f "apps/simulator/dist/cli.js" 2>/dev/null
exit 0
