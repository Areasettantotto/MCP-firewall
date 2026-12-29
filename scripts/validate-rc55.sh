#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
git diff --check HEAD
.venv-time/bin/python -I -m pip --no-cache-dir check
.venv-time/bin/python -I - <<'PY'
from importlib.metadata import version
from pathlib import Path
if Path("requirements-time.txt").read_text().strip() != "mcp-server-time==" + version("mcp-server-time"):
    raise SystemExit("RC5.5 STOP | Verificare la versione di MCP Time")
print("RC5.5 | Versione di MCP Time verificata")
PY
exec node scripts/rc55/validate.mjs "$@"
