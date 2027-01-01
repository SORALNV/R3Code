#!/usr/bin/env bash
# Every R3Code UI feature listed in .github/r3code-ui.md must still be present.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
ledger=.github/r3code-ui.md

if [[ ! -f "$ledger" ]]; then
  echo "Missing ledger: $ledger" >&2
  exit 1
fi

rows=$(awk -F'|' '
  NF >= 5 && $2 !~ /^ *-/ && $2 !~ /^ *Feature/ {
    feature=$2; file=$3; marker=$4
    gsub(/^ +| +$/, "", feature); gsub(/^ +| +$/, "", file); gsub(/^ +| +$/, "", marker)
    gsub(/^`|`$/, "", file); gsub(/^`|`$/, "", marker)
    if (file != "" && marker != "") printf "%s\t%s\t%s\n", feature, file, marker
  }' "$ledger")

if [[ -z "$rows" ]]; then
  echo "No R3Code UI features listed in $ledger." >&2
  exit 1
fi

checked=0
missing=""
while IFS=$'\t' read -r feature file marker; do
  checked=$((checked + 1))
  if [[ ! -f "$file" ]] || ! grep -qF -- "$marker" "$file"; then
    echo "R3Code UI feature missing: $feature ($file, marker: $marker)" >&2
    missing="yes"
  fi
done <<< "$rows"

if [[ -n "$missing" ]]; then
  echo "R3Code UI features disappeared; review the ledger before release." >&2
  exit 1
fi
echo "All ${checked} R3Code UI features in place."
