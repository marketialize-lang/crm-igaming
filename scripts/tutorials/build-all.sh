#!/usr/bin/env bash
# Grava todos os tutoriais (prints + voz + legenda) nos 4 idiomas.
# Pre-requisito: ambiente demo no ar (scripts/tutorials/demo-up.sh) e vozes em $TTS_DIR e $PIPER_DIR (ver render.py).
# Uso: scripts/tutorials/build-all.sh [id ...]   (sem argumentos = todos)
# Ja gravado e pulado; apague o mp4 (ou use FORCE=1) para regravar.
set -uo pipefail
cd "$(dirname "$0")/../.."
LOCALES=(pt-BR en zh-CN es)
ids=("$@")
if [ ${#ids[@]} -eq 0 ]; then
  for f in scripts/tutorials/scripts/*.json; do ids+=("$(basename "$f" .json)"); done
fi
fail=0
for id in "${ids[@]}"; do
  script="scripts/tutorials/scripts/$id.json"
  out="apps/web/public/tutorials/$id"
  for L in "${LOCALES[@]}"; do
    if [ -f "$out/$L.mp4" ] && [ "${FORCE:-0}" != "1" ]; then echo "= $id $L (ja existe)"; continue; fi
    shots="/tmp/tut-shots/$id/$L"
    rm -rf "$shots"; mkdir -p "$shots"
    echo "> $id $L: prints"
    python3 -I scripts/tutorials/capture.py "$script" "$L" "$shots" >"$shots/capture.log" 2>&1 || { echo "! captura falhou: $id $L"; fail=1; continue; }
    echo "> $id $L: video"
    python3 -I -W ignore scripts/tutorials/render.py "$script" "$L" "$shots" "$out" 2>"$shots/render.log" | tail -1 || { echo "! render falhou: $id $L"; fail=1; }
  done
done
exit $fail
