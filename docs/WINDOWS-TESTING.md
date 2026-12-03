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

`scripts/win/run.sh` copies a PowerShell script to `C:\dadwork\` and runs it with `-File`
(scripts sent on stdin with `-Command -` silently drop multi-line blocks such as `foreach { }`):

```bash
scripts/win/run.sh .work/check.ps1                 # in the SSH session (session 0)
scripts/win/run.sh --desktop .work/check.ps1 180   # in the logged-on desktop session
```

Copy other files with `scp -o BatchMode=yes <file> administrator@windev:C:/dadwork/`.

## Running the app

Observed on 2026-12-03: while the user is logged on through RDP (`query user` shows an active
`rdp-tcp` session), `dad.exe` started over SSH in session 0 crashes at once with an access violation
(`0xc0000005`, Application event log), before it writes `dad.log`. Earlier the same day, with nobody
logged on, it ran in session 0. So:

- **When a user is logged on**, run the app with `scripts/win/run.sh --desktop`. It registers a
  one-off scheduled task with `LogonType Interactive` for the same account, runs the script on the
  visible desktop, waits for it, and prints its output. Inside such a script
  `& C:\dadwork\screenshot.ps1 -Out C:\dadwork\shot.png` captures the screen; fetch it with `scp`.
  Window layout can then be checked on Windows too.
- **When nobody is logged on**, run in the SSH session; check by log lines only, no screenshots.
- Driving the UI: a task in the desktop session cannot give a window keyboard focus, so
  `SendKeys` does not reach DAD. Use UI Automation instead (`scripts/win/uia.ps1`, copied by
  `run.sh`): `. C:\dadwork\uia.ps1; $w = Get-DadWindow $p.Id; Invoke-Named $w 'Save';
  Set-Field $w 'baseUrl' '…'; Test-Text $w 'Reload agents'`. It works through WebView2's
  accessibility tree and touches nothing else on the desktop. (WebView2's remote debugging port
  could not be enabled for dad.exe, neither by `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` nor by the
  per-app policy.) Windows PowerShell 5.1 reads scripts without BOM as ANSI: write non-ASCII
  names as `[char]0x2026` etc.
- Native dialogs: confirm they open by listing the visible windows of `dad.exe` (EnumWindows)
  and a screenshot, then close them with `WM_CLOSE` (PostMessage). Do not use keyboard or mouse
  on them; the user may be working on that desktop. The file dialog (`#32770`, owned by dad.exe)
  exposes its controls to UI Automation only as panes without patterns: to choose a file, find
  the `Edit` with AutomationId `1148` and the `Button` with AutomationId `1` ("Open") in the
  dialog, send `WM_SETTEXT` with the full path to the edit and post `BM_CLICK` to the button
  (`.work/m2/wm2.ps1` has the code). This touches only DAD's own dialog.
- The environment of the scheduled task is the account's stored one, not the SSH session's: set
  `DAD_HOME`, `DAD_NO_UPDATE` etc. inside the script.

Pattern for a run:

```powershell
$d = "$env:LOCALAPPDATA\Programs\DAD"
$env:DAD_NO_UPDATE = '1'; $env:DAD_HOME = 'C:\dadwork\home'; $env:DAD_EXIT_AFTER_MS = '15000'
$p = Start-Process -FilePath "$d\dad.exe" -ArgumentList 'C:\dadwork\proj' -PassThru
$p.WaitForExit(40000) | Out-Null
if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force; 'DID NOT EXIT' }
Get-Content "$d\dad.log" -Tail 30
Get-Process dad, dad-bridge, docker-agent -ErrorAction SilentlyContinue |
  ForEach-Object { "LEFTOVER $($_.Name) $($_.Id)" }
```

- Use `C:\dadwork\` for all test data. Never use the real `C:\Users\Administrator\.dad`.
- `msedgewebview2` processes take a few seconds to exit after `dad.exe`; wait before counting them.
- After every run, check for leftover processes as shown and stop them.
- `dad <folder>` typed in cmd.exe needs `<app>\bin\dad.cmd` on PATH (installed since 0.1.1): with
  `<app>` itself on PATH, cmd.exe passes the bare name `dad` as argv[0], Neutralino looks for its
  files in the current folder and the window never loads (it leaves an empty `neutralinojs.log`
  there). PowerShell passes the full path and was not affected.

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
