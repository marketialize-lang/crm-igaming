#!/usr/bin/env bash
# Grava todos os tutoriais (prints + voz + legenda) nos 3 idiomas.
# Pre-requisito: ambiente demo no ar (scripts/tutorials/demo-up.sh) e voz Kokoro em $TTS_DIR.
# Uso: scripts/tutorials/build-all.sh [id ...]   (sem argumentos = todos)
# Ja gravado (mp4 mais novo que o roteiro) e pulado; apague o mp4 para regravar.
set -uo pipefail
cd "$(dirname "$0")/../.."
LOCALES=(pt-BR en zh-CN)
ids=("$@")
if [ ${#ids[@]} -eq 0 ]; then
  for f in scripts/tutorials/scripts/*.json; do ids+=("$(basename "$f" .json)"); done
fi
fail=0
for id in "${ids[@]}"; do
  script="scripts/tutorials/scripts/$id.json"
  out="apps/web/public/tutorials/$id"
  for L in "${LOCALES[@]}"; do
    if [ -f "$out/$L.mp4" ] && [ "$out/$L.mp4" -nt "$script" ]; then echo "= $id $L (ja existe)"; continue; fi
    shots="/tmp/tut-shots/$id/$L"
    rm -rf "$shots"; mkdir -p "$shots"
    echo "> $id $L: prints"
    python3 -I scripts/tutorials/capture.py "$script" "$L" "$shots" >"$shots/capture.log" 2>&1 || { echo "! captura falhou: $id $L"; fail=1; continue; }
    echo "> $id $L: video"
    python3 -I -W ignore scripts/tutorials/render.py "$script" "$L" "$shots" "$out" 2>"$shots/render.log" | tail -1 || { echo "! render falhou: $id $L"; fail=1; }
  done
done
exit $fail
