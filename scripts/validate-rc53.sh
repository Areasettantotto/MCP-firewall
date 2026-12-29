#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# -ne 0 ]]; then
  echo 'Uso: bash scripts/validate-rc53.sh' >&2
  exit 2
fi
echo 'RC5.3 | Firewall e dashboard, verifica completa'
# The full suite includes RC5.3 and runs each isolated publication exactly once.
bash scripts/validate-rc52.sh
echo 'RC5.3 VALIDATA'
