#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
if [[ $# -eq 0 ]]; then
  bash scripts/validate-rc51.sh --full
elif [[ $# -ne 1 || "$1" != --collection-only ]]; then
  echo 'Uso: bash scripts/validate-rc52.sh [--collection-only]' >&2
  exit 2
fi
echo 'RC5.2 | Pubblicazione isolata lab-orders'
node scripts/rc41/run.mjs --verify-collection --expect 0aa61282c731a16a7c65096504d73869635b84a44d57394d6eaee9dbeaebfbe6 < scripts/rc51/synthetic.json
if [[ $# -eq 0 ]]; then
  docker buildx history ls --no-trunc
  echo 'RC5.2 VALIDATA'
fi
