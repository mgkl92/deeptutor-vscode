#!/usr/bin/env bash
# Stop the spike backend started by spike/start-backend.sh.
#
# Matches on the process command line instead of a pid file, because the server
# is started detached and may outlive the shell that launched it.

set -euo pipefail

if ! command -v powershell >/dev/null 2>&1; then
  echo "this helper targets Windows (needs powershell)" >&2
  exit 1
fi

powershell -NoProfile -Command '
$procs = Get-CimInstance Win32_Process -Filter "Name='"'"'python.exe'"'"'" |
  Where-Object { $_.CommandLine -like "*deeptutor serve*" }
if (-not $procs) { Write-Output "no deeptutor serve process"; exit 0 }
foreach ($p in $procs) {
  Write-Output ("stopping pid=" + $p.ProcessId)
  Stop-Process -Id $p.ProcessId -Force
}
'
