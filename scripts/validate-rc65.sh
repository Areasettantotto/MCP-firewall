#!/bin/bash
set -Eeuo pipefail
cd "$(dirname "$0")/.."
umask 077
export NEXT_TELEMETRY_DISABLED=1
if [[ $# != 0 ]]; then
  echo 'Uso: bash scripts/validate-rc65.sh (nessun riavvio)' >&2
  exit 2
fi
unset MCP_DOWNSTREAM MCP_DOWNSTREAM_TIMEOUT_MS MCP_FS_REVISION MCP_FS_COLLECTION MCP_API_KEY MCP_APPROVAL_KEY MCP_AGENT_KEY_FILE TELEGRAM_BOT_TOKEN TELEGRAM_CHAT_ID TELEGRAM_DAILY_SUMMARY_HOUR SUPABASE_SERVICE_ROLE_KEY SUPABASE_URL NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
step=prerequisiti
trap 'echo "RC6.5 STOP | $step" >&2' ERR
command -v codex >/dev/null
node --input-type=module -e 'import { readPins } from "./scripts/rc45/pins.mjs"; readPins("scripts/rc41")'
.venv-time/bin/python -I -m pip check
step=audit
npm audit --fetch-retries=1 --fetch-timeout=15000
npm --prefix scripts/rc41 audit --fetch-retries=1 --fetch-timeout=15000
suite() {
  step=$1
  shift
  echo "RC6.5 | $step"
  "$@" 2>&1 | awk '
    /^not ok|^  error:|error TS|npm error|^# (tests|pass|fail|skipped|cancelled|codex-cli)/ { print }
    /^# tests / { total=$3 }
    /^# pass / { passed=$3 }
    END { if (!total || total != passed) exit 1 }
  '
}
suite regressione npm test
step=build
npm run build
suite Time node --test tests/time-live.mjs
suite Codex-Time node --test tests/codex-time-live.mjs
step=Codex-Filesystem
node scripts/rc41/run.mjs --verify-lifecycle --codex 2>&1 | awk '
  /^RC6[.]|^RC5[.]4|^codex-cli |STOP|^Error:|^Pulizia|^Controllare|^Build precedente/ { print }
  /^RC6[.]3 PASS/ { ok=1 }
  END { if (!ok) exit 1 }
'
echo "RC6.5 PASS | Suite locale completata | Riavvio e controlli GitHub separati"
