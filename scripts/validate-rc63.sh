#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# != 0 ]]; then
  echo 'Uso: bash scripts/validate-rc63.sh' >&2
  exit 2
fi
echo 'RC6.3 | Regressione e sessioni simultanee'
npm test 2>&1 | grep -E '^not ok|^# (tests|pass|fail|cancelled|skipped)|^  error:|error TS|npm error'
echo 'RC6.3 | Codex CLI e Filesystem isolato'
node scripts/rc41/run.mjs --verify-lifecycle --codex 2>&1 |
  grep -E '^RC6[.][35]|^RC5[.]4|^codex-cli |STOP|^Error:|^Pulizia|^Controllare|^Build precedente'
