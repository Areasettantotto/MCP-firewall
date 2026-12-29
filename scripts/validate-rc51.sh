#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# -gt 1 || ( $# -eq 1 && "$1" != --full ) ]]; then
  echo 'Uso: bash scripts/validate-rc51.sh [--full]' >&2
  exit 2
fi
echo 'RC5.1 | Validazione offline della raccolta sintetica'
node scripts/rc51/collection.mjs --check < scripts/rc51/synthetic.json
node --test tests/rc51.test.mjs
echo 'RC5.1 OFFLINE OK'
if [[ ${1:-} == --full ]]; then
  bash scripts/validate-rc45.sh --clean-history
  echo 'RC5.1 VALIDATA'
fi
