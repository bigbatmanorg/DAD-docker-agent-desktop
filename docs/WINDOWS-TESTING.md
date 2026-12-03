# Testing on Windows

A Windows lab machine is available for this project. Use it for every check marked
"Check on Windows" in `docs/ROADMAP.md`. You may install what you need on it.

Facts below were observed on 2026-12-03.

## The machine

- Connect: `ssh administrator@windev` from the Linux development machine. Key-based login works;
  no password is needed. Always pass `-o BatchMode=yes` so a broken key fails instead of prompting.
- Windows Server 2022 Standard, x64, 8 GB RAM, about 48 GB free on `C:`, internet access.
- Default SSH shell is Windows PowerShell 5.1 (not cmd, not PowerShell 7). `&` and `&&` do not
  chain commands; use `;`.
- Installed: Node.js, npm, Git, GitHub CLI, `curl.exe`, WebView2 runtime. Not installed: Go,
  PowerShell 7, Python. Install Go there if a milestone needs `go test` on real Windows in
  addition to CI.
- DAD 0.1.0 is installed in `C:\Users\Administrator\AppData\Local\Programs\DAD`
  (`dad.exe`, `resources.neu`, `dad.log`).

## Running scripts

Send a script on stdin; do not build long quoted one-liners:

```bash
ssh -o BatchMode=yes administrator@windev \
  "powershell -NoProfile -ExecutionPolicy Bypass -Command -" < .work/check.ps1
```

Copy files with `scp -o BatchMode=yes <file> administrator@windev:C:/Users/Administrator/<dir>/`.

## Running the app

No user is logged in on the desktop, so a process started over SSH runs in session 0 without a
visible desktop. DAD still starts there: the WebView2 processes come up, the page script runs and
`dad.log` is written (verified with 0.1.0). So:

- **Check by log lines**, exactly as on Linux. This is why every milestone defines log lines.
- **Screenshots are not available** over SSH. Do not claim anything about how the window looks on
  Windows; say "layout not verified on Windows". Layout is checked on Linux.
- Native dialogs (folder picker) cannot be operated. Pass the folder as an argument instead.

Pattern for a run:

```powershell
$d = "$env:LOCALAPPDATA\Programs\DAD"
$env:DAD_NO_UPDATE = '1'; $env:DAD_HOME = 'C:\dadwork\home'; $env:DAD_EXIT_AFTER_MS = '15000'
$p = Start-Process -FilePath "$d\dad.exe" -ArgumentList 'C:\dadwork\proj' -PassThru
$p.WaitForExit(40000) | Out-Null
if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force; 'DID NOT EXIT' }
Get-Content "$d\dad.log" -Tail 30
Get-Process dad, dad-bridge, docker-agent, msedgewebview2 -ErrorAction SilentlyContinue |
  ForEach-Object { "LEFTOVER $($_.Name) $($_.Id)" }
```

- Use `C:\dadwork\` for all test data. Never use the real `C:\Users\Administrator\.dad`.
- Before `DAD_EXIT_AFTER_MS` exists (milestone 1), stop the process with `Stop-Process` and then
  also stop leftover `msedgewebview2` processes.
- After every run, check for leftover processes as shown and stop them.

## What to test there

- A build under test: copy `dist/dad/dad-win_x64.exe` (as `dad.exe`) and `dist/dad/resources.neu`
  into a scratch folder such as `C:\dadwork\app\` and run that copy. Its log is `dad.log` in the
  same folder.
- The update path: after a release, start the installed copy without `DAD_NO_UPDATE` and confirm
  from `dad.log` that it updated and restarted on the new version.
- A fresh install: `$env:DAD_UNINSTALL='1'; irm <release>/install.ps1 | iex`, then install again.
- `dad <folder>` from a different current directory (roadmap milestone 1 checklist).
- A real model: none is configured on the machine. Use the mock model: copy the bundled
  `.work/mock-model.mjs` over and run it with Node there.
