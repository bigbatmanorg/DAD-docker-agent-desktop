# Progress log

Problems found while following the roadmap, the evidence, and the change made (CLAUDE.md rule 3),
followed by one report per released milestone.

## Problems and changes

### 2026-12-03 — `dad <folder>` from cmd.exe never opened the window (0.1.0 defect)

- Evidence: on the lab machine, `cmd /c "cd /d C:\dadwork\other && dad C:\dadwork\proj"` with the
  0.1.0 install folder on PATH started `dad.exe` but wrote no `dad.log` line and left an empty
  `neutralinojs.log` in `C:\dadwork\other`. The same command with the full path to `dad.exe`, and
  `dad C:\dadwork\proj` typed in PowerShell, worked. Cause: cmd.exe passes `dad` as argv[0];
  Neutralino derives its app folder from argv[0] and falls back to the current folder.
- Change: `install.ps1` writes `<app>\bin\dad.cmd` (`start "" "%~dp0..\dad.exe" %*`) and puts
  `<app>\bin` on the user PATH instead of `<app>`. Copies installed by 0.1.0 update through
  `resources.neu` only and never run the new installer, so the app does the same once on start-up
  (`ensureWindowsLauncher()` in `src/updater.ts`, only when it runs from
  `%LOCALAPPDATA%\Programs\DAD`; the folder is passed to PowerShell in an environment variable).
- Verified with a built copy under a temporary `LOCALAPPDATA`: the PATH entry was replaced, and
  `dad "C:\dadwork\with space"` from cmd.exe in another folder opened the window and logged to the
  install folder. The user PATH was restored afterwards.

### 2026-12-03 — App crashes when started over SSH while a user is logged on through RDP

- Evidence: every `dad.exe` start in session 0 crashed (`0xc0000005`, Application log) after the
  user logged on through RDP at 10:01; the same binary ran in session 0 at 08:58 and runs normally
  on the desktop session.
- Change: test tooling only. `scripts/win/run.sh --desktop` runs check scripts in the logged-on
  session through a scheduled task; `docs/WINDOWS-TESTING.md` describes both modes. Screenshots on
  Windows are possible in that mode.

### 2026-12-03 — `neu run` leaves files in `.tmp/` that `neu build` then publishes

- Evidence: after a GUI check, `npx asar list dist/release/resources.neu` listed
  `/window_state.config.json`.
- Change: `scripts/clean-staging.mjs` deletes `.tmp/` (and a stale source map) before
  `bundle:release` and again right before `neu build`.
