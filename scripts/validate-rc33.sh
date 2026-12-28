#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
umask 077
export NEXT_TELEMETRY_DISABLED=1
unset MCP_DOWNSTREAM MCP_DOWNSTREAM_TIMEOUT_MS MCP_API_KEY MCP_APPROVAL_KEY TELEGRAM_BOT_TOKEN TELEGRAM_CHAT_ID TELEGRAM_DAILY_SUMMARY_HOUR SUPABASE_SERVICE_ROLE_KEY SUPABASE_URL NEXT_PUBLIC_SUPABASE_URL
logs=$(mktemp -d "${TMPDIR:-/tmp}/rc33.XXXXXX")
report="$logs/summary.log"
printf 'Log locali in %s\n' "$logs"
status=0
run() {
  local name=$1
  shift
  echo "Verifica $name..."
  if "$@" >"$logs/$name.log" 2>&1; then
    echo "$name OK" >>"$report"
  else
    echo "$name ERRORE" >>"$report"
    status=1
  fi
  case "$name" in
    suite|time)
      grep -E '^# (tests|pass|fail|skipped|cancelled) [0-9]+$|^not ok [0-9]+ - ' "$logs/$name.log" >>"$report" || true
      if grep -Eq '^# (skipped|cancelled) [1-9]' "$logs/$name.log" || ! grep -Eq '^# pass [1-9]' "$logs/$name.log"; then
        status=1
        echo "$name incompleto" >>"$report"
      fi ;;
  esac
}
if [ ! -x node_modules/.bin/tsc ]; then run npm-ci npm ci; fi
run suite npm test
if [ ! -x .venv-time/bin/python ]; then run venv python3 -m venv .venv-time; fi
run install .venv-time/bin/python -m pip --isolated install --disable-pip-version-check --retries 2 --timeout 15 -r requirements-time.txt
run dependencies .venv-time/bin/python -m pip check
run time node --test tests/time-live.mjs
run build npm run build
if [ "$status" = 0 ]; then echo "RC3.3 PASS" >>"$report"; else echo "RC3.3 INCOMPLETA" >>"$report"; fi
echo '--- Riepilogo RC3.3 ---'
cat "$report"
exit "$status"
