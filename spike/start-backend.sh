#!/usr/bin/env bash
# Start the DeepTutor backend from the Open DeepTutor desktop runtime.
#
# The desktop install (D:\Softwares\Open DeepTutor) ships its own Python and the
# full core package, so the spike and the extension's backend-lifecycle do not
# need a separate pip install. Verified on Windows 11 + DeepTutor 1.7.4.
#
# Usage:  bash spike/start-backend.sh [port]
# Stop:   bash spike/stop-backend.sh        (or kill the printed pid)

set -euo pipefail

PORT="${1:-8001}"
RUNTIME="${DEEPTUTOR_RUNTIME:-$LOCALAPPDATA/Open DeepTutor/runtimes/1.7.4-341af371b-x64}"
HOME_DIR="${DEEPTUTOR_HOME:-$LOCALAPPDATA/Open DeepTutor/workspace}"
LOG="${DEEPTUTOR_SERVE_LOG:-$LOCALAPPDATA/Temp/dt-serve.log}"

PY="$RUNTIME/python/python.exe"
CORE="$RUNTIME/core"

[ -x "$PY" ] || { echo "no python at: $PY" >&2; exit 1; }
[ -d "$CORE/deeptutor" ] || { echo "no core package at: $CORE" >&2; exit 1; }

export DEEPTUTOR_HOME="$(cygpath -w "$HOME_DIR")"
export PYTHONPATH="$(cygpath -w "$CORE")"

echo "runtime: $RUNTIME"
echo "home:    $DEEPTUTOR_HOME"
echo "log:     $LOG"

"$PY" -m deeptutor serve --port "$PORT" >"$LOG" 2>&1 &
PID=$!
echo "pid:     $PID"

for _ in $(seq 1 60); do
  code="$(curl -s -m 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/health/ready" || true)"
  if [ "$code" = "200" ]; then
    echo "ready:   http://127.0.0.1:$PORT (ws: ws://127.0.0.1:$PORT/ws)"
    exit 0
  fi
  sleep 2
done

echo "not ready after 120s; last log lines:" >&2
tail -20 "$LOG" >&2
exit 1
