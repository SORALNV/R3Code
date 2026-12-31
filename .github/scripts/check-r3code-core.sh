#!/usr/bin/env bash
# Git tree IDs include names, modes and contents recursively, including in shallow CI clones.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
baseline=.github/r3code-core.txt
snapshot=$(git ls-tree HEAD -- .env.example apps/server apps/desktop apps/mobile apps/mobile-nitro packages infra native scripts)
if [[ ${1:-} == --show ]]; then
  printf '%s\n' "$snapshot"
  exit 0
fi
if ! diff -u "$baseline" - <<< "$snapshot"; then
  echo "T3 core changed. Review the affected trees per docs/operations/r3code.md before release." >&2
  exit 1
fi
paths=$(git ls-tree -r --name-only HEAD -- apps/web)
root=$(git ls-tree --name-only HEAD)
if grep -E '(^|/)\.env($|\.)' <<< "$paths" || grep -E '^\.env($|\.)' <<< "$root" | grep -vxF '.env.example'; then
  echo "Do not commit an environment file into the R3Code client." >&2
  exit 1
fi
if [[ -n ${VITE_HTTP_URL:-} || -n ${VITE_WS_URL:-} ]]; then
  echo "R3Code must resolve its connection at runtime." >&2
  exit 1
fi
