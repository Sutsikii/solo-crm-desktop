#!/usr/bin/env bash
# Valide les PDF Factur-X d'exemple avec Mustang (veraPDF pour le PDF/A-3,
# schematron EN 16931 pour le XML). Utilisé par la CI ; en local :
#   FACTURX_OUT=facturx-out npx vitest run src/lib/facturx-pdf.test.tsx
#   bash scripts/validate-facturx.sh facturx-out
set -euo pipefail

DIR="${1:-facturx-out}"
VERSION="2.27.0"
SHA1="c2c880c6dc509062366e8e461684dd8a6b24a14b"
JAR="${MUSTANG_JAR:-$HOME/.cache/mustang/Mustang-CLI-$VERSION.jar}"

if [ ! -f "$JAR" ]; then
  mkdir -p "$(dirname "$JAR")"
  curl -fsSL -o "$JAR" "https://repo1.maven.org/maven2/org/mustangproject/Mustang-CLI/$VERSION/Mustang-CLI-$VERSION.jar"
fi
echo "$SHA1  $JAR" | sha1sum -c -

shopt -s nullglob
files=("$DIR"/*.pdf)
if [ ${#files[@]} -eq 0 ]; then
  echo "Aucun PDF dans $DIR" >&2
  exit 1
fi

failed=0
for f in "${files[@]}"; do
  report="$(java -jar "$JAR" --action validate --no-notices --source "$f" 2>/dev/null || true)"
  if echo "$report" | grep -q '^  <summary status="valid"/>'; then
    echo "OK      $(basename "$f")"
  else
    echo "INVALID $(basename "$f")"
    echo "$report" | grep -E "<error|failedRules=\"[1-9]|<summary" || echo "$report" | tail -40
    failed=1
  fi
done
exit $failed
