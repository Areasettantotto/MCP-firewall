#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
export NEXT_TELEMETRY_DISABLED=1
unset MCP_DOWNSTREAM MCP_DOWNSTREAM_TIMEOUT_MS MCP_FS_REVISION MCP_FS_COLLECTION MCP_API_KEY MCP_APPROVAL_KEY TELEGRAM_BOT_TOKEN TELEGRAM_CHAT_ID TELEGRAM_DAILY_SUMMARY_HOUR SUPABASE_SERVICE_ROLE_KEY SUPABASE_URL NEXT_PUBLIC_SUPABASE_URL
logs=$(mktemp -d "${TMPDIR:-/tmp}/rc45.XXXXXX" 3>&-)
echo "Log locali in $logs"
mode=--verify-firewall
case "${1:-}" in
  --clean-history) mode=--verify-clean ;;
  --lifecycle) mode=--verify-lifecycle ;;
  "") ;;
  *) echo "Uso: bash scripts/validate-rc45.sh [--clean-history|--lifecycle]"; exit 2 ;;
esac
if [[ $# -gt 1 && ( $# -ne 2 || $mode != --verify-lifecycle || ${2:-} != --report-builds ) ]]; then
  exit 2
fi
status=0
run() {
  local name=$1
  shift
  echo "Verifica $name..."
  if "$@" >"$logs/$name.log" 2>&1; then
    echo "$name OK" >>"$logs/summary.log"
  else
    echo "$name ERRORE" >>"$logs/summary.log"
    status=1
  fi
  case "$name" in
    suite|time)
      grep -E '^# (tests|pass|fail|skipped|cancelled) [0-9]+$|^not ok [0-9]+ - ' "$logs/$name.log" >>"$logs/summary.log" || true
      if grep -Eq '^# (skipped|cancelled) [1-9]' "$logs/$name.log" || ! grep -Eq '^# pass [1-9]' "$logs/$name.log"; then
        status=1
        echo "$name incompleto" >>"$logs/summary.log"
      fi ;;
    filesystem)
      if [[ "$mode" == --verify-lifecycle ]]; then
        grep -E '^RC5\.[24] (STOP|PASS|BUILD|\|)|^Build (precedente|senza)' "$logs/$name.log" >>"$logs/summary.log" || true
        if ! grep -q '^RC5.4 PASS' "$logs/$name.log"; then status=1; fi
      fi
      grep -E '^RC4\.5 (STOP|PASS|BUILD)' "$logs/$name.log" >>"$logs/summary.log" || true
      if ! grep -q '^RC4.5 PASS' "$logs/$name.log"; then status=1; fi ;;
  esac
}
# Only the lifecycle launcher needs the release verifier's private descriptor.
{
  run pins node --input-type=module -e 'import {readPins} from "./scripts/rc45/pins.mjs"; readPins("scripts/rc41")'
  run audit-root npm audit --fetch-retries=1 --fetch-timeout=15000
  run audit-filesystem npm --prefix scripts/rc41 audit --fetch-retries=1 --fetch-timeout=15000
  run suite npm test
  run time node --test tests/time-live.mjs
  run build npm run build
} 3>&-
if [[ ${2:-} == --report-builds && $status != 0 ]]; then
  echo 'RC5.5.1 | Controlli preliminari falliti, nessuna build Docker avviata' >>"$logs/summary.log"
elif grep -qx 'build OK' "$logs/summary.log" 3>&-; then
  run filesystem node scripts/rc41/run.mjs "$mode" "${@:2}"
fi
exec 3>&-
echo '--- Riepilogo RC4.5 ---'
cat "$logs/summary.log"
if [ "$status" = 0 ]; then echo "RC4.5 VALIDATA"; else echo "RC4.5 INCOMPLETA"; fi
exit "$status"
