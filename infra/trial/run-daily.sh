#!/bin/sh
# Roda um comando uma vez ao subir e depois todo dia na hora TRIAL_JANITOR_HOUR (UTC). Uso: run-daily.sh comando...
# So aritmetica (sem "date -d"), para funcionar no BusyBox da imagem Alpine.
HOUR="${TRIAL_JANITOR_HOUR:-4}"
case "$HOUR" in ''|*[!0-9]*) HOUR=4 ;; esac
run() { "$@" || echo "[trial-janitor] execucao falhou (codigo $?) - nova tentativa no proximo ciclo"; }
run "$@"
while true; do
  now=$(date -u +%s)
  into_day=$((now % 86400))
  wait=$((HOUR * 3600 - into_day))
  [ "$wait" -le 0 ] && wait=$((wait + 86400))
  sleep "$wait"
  run "$@"
done
