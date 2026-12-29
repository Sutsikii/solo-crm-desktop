#!/usr/bin/env bash
# Lance l'app installée sur une base vide et attend que l'interface s'affiche
# (ligne écrite par logStartup dans src/lib/log.ts), puis vérifie qu'elle reste ouverte.
#
# Usage : bash scripts/smoke-test.sh <exécutable>
set -euo pipefail

data=$(mktemp -d)
export CRM_DATA_DIR="$data"
command -v cygpath > /dev/null && CRM_DATA_DIR=$(cygpath -w "$data")
out="$data/sortie.log"

"$1" > "$out" 2>&1 &
pid=$!
trap 'kill $pid 2> /dev/null || true' EXIT

for _ in $(seq 60); do
  if grep -q "interface affichée" "$out"; then
    sleep 5
    kill -0 $pid 2> /dev/null || { echo "L'app s'est fermée après l'affichage :"; cat "$out"; exit 1; }
    [ -s "$data/crm.db" ] || { echo "Base absente"; exit 1; }
    grep "interface affichée" "$out"
    if grep -q "ERROR" "$out"; then cat "$out"; exit 1; fi
    exit 0
  fi
  kill -0 $pid 2> /dev/null || { echo "L'app s'est arrêtée :"; cat "$out"; exit 1; }
  sleep 1
done
echo "Interface non affichée après 60 s :"
cat "$out"
exit 1
