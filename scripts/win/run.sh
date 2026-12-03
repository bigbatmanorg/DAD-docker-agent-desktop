#!/bin/sh
# Runs a PowerShell script on the Windows lab machine (docs/WINDOWS-TESTING.md).
#   scripts/win/run.sh <script.ps1>                 in the SSH session (session 0)
#   scripts/win/run.sh --desktop <script.ps1> [s]   in the logged-on desktop session, timeout s seconds
# The script and the helper scripts are copied to C:\dadwork\ first.
set -eu
host=administrator@windev
desktop=0
if [ "${1:-}" = "--desktop" ]; then desktop=1; shift; fi
f="$1"; timeout="${2:-120}"
dir="$(dirname "$0")"
ssh -o BatchMode=yes "$host" 'New-Item -ItemType Directory -Force C:\dadwork | Out-Null'
scp -q -o BatchMode=yes "$f" "$dir/run-interactive.ps1" "$dir/screenshot.ps1" "$host:C:/dadwork/"
name="$(basename "$f")"
if [ "$desktop" = 1 ]; then
  ssh -o BatchMode=yes "$host" "powershell -NoProfile -ExecutionPolicy Bypass -File C:\\dadwork\\run-interactive.ps1 -Script C:\\dadwork\\$name -TimeoutSec $timeout"
else
  ssh -o BatchMode=yes "$host" "powershell -NoProfile -ExecutionPolicy Bypass -File C:\\dadwork\\$name"
fi
