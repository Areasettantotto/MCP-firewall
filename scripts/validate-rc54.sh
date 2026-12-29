#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# -ne 0 && ( $# -ne 1 || ${1:-} != --report-builds ) ]]; then
  echo 'Uso: bash scripts/validate-rc54.sh' >&2
  exit 2
fi
echo 'RC5.4 | Verifica completa del ciclo di vita'
bash scripts/validate-rc51.sh 3>&-
bash scripts/validate-rc45.sh --lifecycle "$@"
exec 3>&-
history_rows=$(docker buildx history ls --no-trunc)
printf '%s\n' "$history_rows"
if grep -Eq '^[[:space:]]*[a-z0-9]+[[:space:]]+(MCP-firewall|https://github[.]com/Areasettantotto/MCP-firewall[.]git|rc41-[[:alnum:]]{6})[[:space:]]' <<< "$history_rows"; then
  echo 'RC5.4 STOP | Cronologia Docker da verificare' >&2
  exit 1
fi
echo 'RC5.4 VALIDATA'
