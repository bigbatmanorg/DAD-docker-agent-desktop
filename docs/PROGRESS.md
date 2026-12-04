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

### 2026-12-03 — esbuild 0.25 → 0.28.2

- Evidence: `npm install vitest@5.1.2` failed with ERESOLVE: vite 8 (needed by vitest 5) has a peer
  dependency `esbuild ^0.27.0 || ^0.28.0`.
- Change: esbuild 0.28.2 (the version the old project used). No build flags changed.

### 2026-12-03 — Native folder dialog under Xvfb

- Evidence: under `xvfb-run` without a window manager, clicking "Open folder…" opened the GTK
  folder dialog (keyboard input reached it and `dad.log` logged `folder: dialog returned …`, after
  which the runtime started on that folder), but the dialog never appeared in screenshots.
- Change: `openFolder()` now logs the dialog result and shows an error when the dialog call fails
  (it used to drop the error). The dialog's appearance on Linux is not verified headless.

### 2026-12-03 — Start screen cut off at the top when it overflows

- Evidence: Windows screenshot of the provider setup in the 900×600 window: content centred with
  `justify-center` inside an `overflow-auto` box, so the top (title) was outside the scroll area.
- Change: the scroll box is the outer element; the inner column has `min-h-full` and is centred.
  Screenshot after the fix shows the title and a scroll bar.

### 2026-12-03 — WebKitGTK withholds fetch() stream data; the webview streams with XMLHttpRequest

- Evidence: in the Linux GUI a `[[write]]` turn stayed "running" and never showed the approval
  panel. The helper's request log showed the run still streaming; a packet capture on the helper
  port showed 5,886 bytes sent on the run connection, including `tool_call_confirmation`, while the
  page's `fetch()` body reader had delivered 2,901 bytes (logged per chunk). Once docker-agent
  went quiet (waiting for approval) the rest never reached JavaScript. The same stream through
  Node's fetch delivered everything (integration tests).
- Change: `src/client/transport.ts` streams with `XMLHttpRequest` progress events when
  `XMLHttpRequest` exists (the webview) and keeps `fetch()` streaming otherwise (Node, tests).
  The interface and cancel semantics are unchanged. After the change the GUI showed the approval
  panel, Alt+Y approved and the file was written.
- Also found: `GET /api/sessions/:id/status` answers 404 for a session that never ran on the
  current server; the turn controller treats that as "not streaming" (docs/DOCKER-AGENT-FACTS.md).

### 2026-12-03 — Chat layout on Windows at 150 % scaling; "New chat" not reachable by UI Automation

- Evidence: Windows screenshot with an approval pending: in the 900×600 window (about 600×400
  CSS pixels at 150 % scaling) the approval panel pushed the composer and the Stop button out of
  view. UI Automation could not open the "New chat" agent menu: the Radix dropdown trigger only
  exposes Expand/Collapse and opens on pointer-down or keys, not on the accessibility click.
- Change: the approval panel is capped at half the window height and scrolls; the default window
  is 1100×760; "New chat" is a plain toggle button that shows the agent list inline. The mock
  model takes the last `[[marker]]` of the last user message, because docker-agent merges
  consecutive user messages after a cancelled turn.

### 2026-12-03 — Regression on 0.1.7: a new chat's composer did not get focus

- Evidence: in the milestone 8 run against the installed 0.1.7, the second "New chat" was
  created but the typed message went nowhere: the conversation view was reused when the selected
  chat changed, so the composer's auto-focus did not fire again.
- Change: the conversation view is keyed by the chat id (remounted per chat). Checked in the
  Linux GUI: two new chats in a row, both messages sent. Released as 0.1.8.

### 2026-12-03 — Regression on 0.1.8: windows started together on one folder raced on shared files

- Evidence: in the Windows regression (three windows on one folder started at once) one window
  failed with `Cannot perform move: …\agents\assistant.yaml.tmp-… -> …\assistant.yaml`: two
  windows rebuilt `projects/<key>/agents` at the same time, one deleting it while the other wrote.
  After fixing that, 2 of 15 windows failed on `settings.json` (both recording the recent folder;
  on Windows a rename over a file another process has open fails).
- Change: staging builds `agents.new-<random>` and swaps it into place, retrying if it loses the
  race (`swapIntoPlace`, tested with a fake that recreates the target); `writeText` retries the
  final rename (`retrying`, tested); a failed recent-folder update is logged and no longer stops
  start-up. Windows check: 5 rounds × 3 windows started at once on one folder: 15/15 reached
  `agents:`, no failures, one `agents` folder left. Released as 0.1.9.

### 2026-12-03 — 0.3 M1: the shell-tool stop test needs a job outside docker-agent's process group

- Evidence: the first version of the `[[sleeper]]` integration test (`sleep` in the foreground
  plus `sh -c 'sleep … &'`) passed against the old helper too: on SIGTERM docker-agent kills the
  shell tool's own process group, which also holds a plain background job.
- Change: the scenario starts the background job with `setsid` (its own session and group), which
  is what the old helper left behind. With it the old helper fails (1 `sleep` left) and the new
  one passes. On Windows the scenario runs `Start-Sleep` (Job Object; passed before and after).

### 2026-12-03 — 0.3 M1: component tests need `@testing-library/dom` too

- Evidence: `@testing-library/react` 16 declares `@testing-library/dom` ^10 as a peer dependency;
  without it the tests cannot run.
- Change: dev dependencies `@testing-library/react` 16.3.3, `@testing-library/dom` 10.4.2 and
  `jsdom` 31.0.1 (the roadmap names the first and the last).

### 2026-12-03 — 0.3 M1: the helper download raced like the runtime download

- Evidence: `resolveBridge` downloaded to the fixed name `<helper>.download` and removed it first,
  so two windows starting at once on an empty `DAD_HOME` could delete each other's file (same
  defect as H1, in the app instead of the helper).
- Change: a unique temporary name; when the final rename fails but the target already has the
  expected hash, that is success. Verified by the two-window first starts (5 rounds per system).

### 2026-12-03 — 0.3 M2: native file dialogs went to the real desktop in Xvfb checks

- Evidence: in the Linux GUI check, "Attach files" started `kdialog` (Neutralino uses an external
  dialog program) with `DISPLAY=:55` but `XDG_SESSION_TYPE=wayland`; Qt connected to the user's
  Wayland session, so the dialog never appeared on the test display. This is also why the folder
  dialog "never appeared in screenshots" in v0.2 (problem entry "Native folder dialog under
  Xvfb"). The stray dialog was closed at once.
- Change: test tooling only. GUI scripts set `QT_QPA_PLATFORM=xcb`; the dialog then opened on
  the test display, a file was chosen in it and attached. For real users nothing changes (the
  dialog opens on their session).

### 2026-12-03 — 0.3 M2: images are dropped for custom endpoint models

- Evidence: an `image_url` part sent to the plain `endpoint/mock-model` never reached the mock;
  with an agent whose model declares `capabilities: { image: true }` it did
  (`test/integration/composer.test.ts`). docker-agent strips image parts for models it does not
  know to accept images (`pkg/runtime/strip_modalities.go`).
- Change: none to the design. The composer says so when an image is attached, the README tells
  custom-endpoint users how to declare it, and the facts file records it.

### 2026-12-03 — 0.3 M2: "Default" after a model override

- Evidence: docker-agent keeps a run's `model` override on the session; a run without `model`
  stays on the override (`applyRunModelOverride`). For `model: auto` agents `/models` has no
  `is_default` entry.
- Change: choosing "Default" after an override sends, once, the agent's default from `/models`
  if listed, otherwise the default from the provider settings (`endpoint/<model>` or
  `<catalog>/<model>`). Unit- and component-tested.

### 2026-12-03 — 0.3 M2: model and permission menus are plain toggle buttons

- Change: like "New chat" in v0.2 (Radix dropdown triggers cannot be opened by UI Automation on
  Windows), both header menus are buttons with `aria-expanded` and an inline list; the Windows
  check drives them through UI Automation.

### 2026-12-03 — 0.3 M3: `dad-bridge open` takes the path on stdin, and uses no cmd.exe

- Evidence: the roadmap names `dad-bridge open --path <file>` and "`cmd /c start` with the path
  as one argument". A project agent's path contains the user's folder name, which CLAUDE.md
  rule 6 keeps off command lines (only paths derived from the install folder or `DAD_HOME` may be
  quoted arguments); and `cmd /c start` parses `&`, `^` and `%` in its arguments.
- Change: `open` (and `check-agent`) read one JSON line from stdin. Windows uses
  `ShellExecuteW` for registered types and folders, and Notepad for a type without a registered
  open command: plain `ShellExecute` on such a type shows the "How do you want to open this file?"
  chooser instead of failing (seen on the lab machine: an `OpenWith.exe` stayed in session 0 and
  was ended). Tested with a Windows-only Go test on the lab machine.

### 2026-12-03 — 0.3 M3: `debug config` does not catch everything the runtime would reject

- Evidence: a file with `type: no_such_toolset` passes `debug config` and is also listed by
  `serve api` (it would fail when a chat runs it).
- Change: none needed for loading; Save still writes back the previous text and restarts again
  when the restarted runtime does not load the edited agent (`launch({ tolerateAgentErrors })`).

### 2026-12-03 — 0.3 M3: a restart from the Agents screen keeps the window as it is

- Change: `launch()` normally switches to the start-up screen. From the Agents screen it keeps the
  chat screen (so an open editor keeps its text), runs with the agents that loaded and returns
  docker-agent's message for those that did not, instead of the error screen.

### 2026-12-03 — 0.3 M4: `dad-bridge git` takes its folder on stdin; new windows get the folder in the environment

- Evidence: the roadmap says the helper "accepts only these two fixed argument sets and the
  working folder", and "spawn the app's own executable with the folder as argument". A folder
  path is user data; CLAUDE.md rule 6 keeps it off command lines.
- Change: `dad-bridge git` refuses every command-line argument and reads `{"dir","query"}`; a new
  window is started with the app's own executable and flags only, the folder travels in
  `DAD_OPEN_FOLDER` (set with `os.setEnv` around the spawn, as the updater already does for the
  installer). Architecture sections 2 and 3.4b.

### 2026-12-03 — 0.3 M6: typing after an approval went nowhere

- Evidence: in the regression on the installed 0.2.5 (Linux), text typed right after approving with
  Alt+Y was lost: the approval panel had the focus and, once gone, left it on the page body (the
  same in 0.2). A component test reproduced it (fails without the fix).
- Change: when an approval panel closes, the message box gets the focus back. Checked on the
  installed 0.3.0: a message typed after Alt+Y without a click was sent.

### 2026-12-03 — 0.3.1 B1: clean filters also run from `git status`; submodules left out

- Evidence: the new Go test planted fsmonitor, hooks, `diff.external`, a textconv driver and a
  clean filter in a scratch repository. With the v0.3.0 code, `git status` ran the fsmonitor
  command and the clean filter (markers written); hooks, the external diff and textconv did not
  run for these two queries. Same result on the Windows lab machine with the v0.3.0 helper
  (`fsmonitor-old`, `clean-old`). The review named only fsmonitor, hooks and external diff.
- Change: besides `core.fsmonitor=false`, an empty `core.hooksPath`, `diff.external=` and
  `--no-ext-diff --no-textconv`, every filter driver named in the configuration is emptied with
  `-c filter.<name>.clean= … .process= … .required=false` (the names come from
  `git config --get-regexp`, which only reads), and both queries pass
  `--ignore-submodules=all`, because git would otherwise run inside submodules with their own
  configuration. Submodule changes are no longer counted in "N files changed". Architecture 3.4b.

### 2026-12-03 — 0.3.1 T1: the Node range comes from jsdom, not undici

- Evidence: `undici` (pulled in by `jsdom` 31) declares `node >=22.19.0`; `jsdom` 31.0.1 declares
  `^22.22.2 || ^24.15.0 || >=26.0.0`. Node 22.23.5 from nodejs.org (installed in
  `/usr/local/lib/nodejs`, linked from `/usr/local/bin`): `npm test` 159 passed, the component
  tests ran.
- Change: `engines.node` is jsdom's range, and `pretest` (`scripts/check-node.mjs`) stops
  `npm test` with a message on an older Node (checked with the system Node 20.19.2: exit 1).

### 2026-12-03 — 0.3.2: decisions taken while fixing the turn state

- U10: the roadmap asks for "a generation token" per turn. The turn object itself is that token:
  every store callback of a turn first checks that the chat entry still holds this turn, so a turn
  from before `reset()` or `remove()` cannot re-create the entry. The new store test failed before
  (the entry came back) and passes now.
- U5: after a Stop, the turn waits up to 5 s for the runtime to go idle as before; then the state
  is `unknown` (never "stopping" without a Stop button), the runtime is asked again every 2 s for
  up to 10 minutes and the state becomes `cancelled` once it is idle. The header shows "Check
  again" next to "state unknown".
- U3: the first start also tolerates a rejected agent file (the review's "one bad custom agent
  file sends the whole window to the error screen"): the window opens with the other agents and a
  warning, so the file can be fixed on the Agents screen. A failure of the runtime itself still
  shows the error screen.
- U2: a tool call whose approval was closed this way is marked with the reason ("The turn was
  stopped before an answer."); the "Blocked:" prefix is now kept for calls a hook blocked.
- Windows UI Automation cannot type, so the U1 check there sets the reason one prefix at a time
  (60 ms apart) and checks that the field keeps the focus; real key strokes were checked on Linux
  (xdotool into the webview under Xvfb).

### 2026-12-03 — 0.3.3: the soak comparison has to run both versions the same way

- Evidence: the first 10-minute soak of the 0.3.3 build (driven through AT-SPI) showed WebKit
  280 → 307 MB (+27 MB), more than the 0.3.0 report (+16 and +22 MB, driven by xdotool
  coordinates without the accessibility bridge). The accessibility bridge keeps its own objects in
  the web process, so the numbers were not comparable.
- Change: test procedure only. Both versions ran at the same time with the same load, each on
  its own Xvfb display, D-Bus session and AT-SPI bus (`.work/soak2.sh`). Numbers in the milestone
  report below.

## Milestone reports

### Milestone 1 — Fix the shell (0.1.1), released 2026-12-03

Done: defects A–I from the roadmap; `planUpdate()` with tests for all five kinds; deferral while
other windows run; `curl -q` everywhere and a bounded manifest fetch; CSP; `dad.log` rotation;
folder argument check; `DAD_EXIT_AFTER_MS`; `.work/` for scratch and tests; release bundle without
source map; `.tmp/` cleared before `neu build`. Extra (rule 3, see above): `bin\dad.cmd` launcher
on Windows so `dad <folder>` works in cmd.exe.

Evidence (all run on 2026-12-03):
- `npm run typecheck`, `npm test` (9 tests), `npm run build`: pass; CI green on master and on tag.
- `grep -n curl src/updater.ts installers/install.sh`: every call starts with `-q`.
- `npx asar list dist/release/resources.neu`: `/neutralino.config.json` and `/resources/...` only.
- Linux GUI check (Xvfb): screenshot shows version, folder and update status; log has the start
  line and `shutdown: clean`. A file argument opened its parent folder; a missing folder logged
  `Folder not found: …`; a 1.1 MB `dad.log` was moved to `dad.log.1`.
- Built copy, unreachable `resourcesURL`, two starts: both logged `updating resources 0.1.0 -> 0.9.0`
  and a curl failure; no "already attempted".
- Built copy, two windows: the second logged `update plan: deferred 0.9.0`.
- Windows (desktop session): three windows of a built copy, the third logged `deferred` and its
  screenshot shows "Update 0.9.0 is ready. Close the other DAD windows and start DAD again."
- Windows: installed 0.1.0 logged `updating resources 0.1.0 -> 0.1.1`, restarted as 0.1.1, put
  `<app>\bin` on the user PATH. Afterwards `dad "C:\dadwork\with space"` from cmd.exe and from
  PowerShell in `C:\dadwork\other` both logged to the install folder's `dad.log`.
- Linux: 0.1.0 installed with `install.sh` into a sandbox `HOME` under `.work/` updated itself to
  0.1.1 and restarted (`dad.log`).

- Windows: uninstall and fresh install with the 0.1.1 `install.ps1`: the user PATH holds only
  `<app>\bin`, `dad.cmd` is written, and `dad C:\dadwork\proj` from cmd.exe opened the window.

Not verified: nothing open for this milestone.

### Milestone 2 — Helper process (0.1.2), released 2026-12-03

Done: `src/runtime.lock.json`; `scripts/fetch-runtime.mjs`; the `bridge/` Go module (`serve`,
`fetch`, `write-private`, `version`) as in architecture section 3; unit tests for every proxy rule,
streaming, client disconnect, fetch and write-private; the integration test against the real
docker-agent; `scripts/build-bridge.mjs` (both targets, `resources/bridge.lock.json`); helper
binaries in the release assets and `SHA256SUMS`; CI matrix job on `ubuntu-latest` and
`windows-latest`.

Design details chosen inside the architecture:
- Windows: the helper puts itself into a kill-on-close Job Object before starting docker-agent, so
  every child inherits the job with no gap between start and assignment. docker-agent is started
  with `CREATE_NO_WINDOW`.
- Linux: docker-agent gets its own process group and `Pdeathsig: SIGKILL`; it is started from a
  goroutine locked to its OS thread for the life of the child (Pdeathsig is tied to that thread).
- File names: `proc_unix.go` carries `//go:build linux` (only Linux and Windows are built).

Evidence (2026-12-03):
- Linux: `go vet ./... && go test ./...` with `DAD_RUNTIME` set: all pass. Integration checks 1–7
  pass; stdin close stopped both processes in ~5 ms, a hard kill of the helper ended docker-agent
  after ~100 ms, SIGINT stopped both.
- Windows lab machine (Go 1.24.4 installed from go.dev into `C:\go-sdk`): `go vet` and `go test`
  pass, integration checks 1–6 pass (7 is Linux only), hard kill ended docker-agent after ~100 ms
  through the Job Object.
- CI run 47076477047: `bridge-tests (ubuntu-latest)` and `bridge-tests (windows-latest)` success,
  with the same per-check output.
- `npm run build`: both helpers in `dist/release/` and `SHA256SUMS`; `dad-bridge version` prints
  `{"version":"0.1.2"}` for the released binary. The released `resources.neu` contains
  `bridge.lock.json`, and its hashes match both published helper assets.
- Installed copies updated themselves 0.1.1 → 0.1.2 on Windows and on Linux (`dad.log`).

Not verified: nothing open for this milestone (the app does not use the helper yet).

### Milestone 3 — Foundation: UI stack, downloads, runtime start (0.1.3), released 2026-12-03

Done: React 19 + zustand + Tailwind 4 + vitest tooling; `src/platform/` (paths, quoting, files,
helper spawning, env, dialogs, clipboard, curl download with the URL on stdin); helper and runtime
provisioning; agents moved to `resources/agents`; staging, engine config and supervisor; start-up
sequence with a status screen (step, progress bar, error + Retry, folder chooser, agent list);
`exitProcessOnClose: false` and a close handler that stops the helper first.

Evidence (2026-12-03):
- `npm run typecheck`, `npm test` (vitest, 19 tests incl. Linux- and Windows-style path tests),
  `npm run build`: pass. CI green on master and the tag (both bridge-test systems).
- Linux GUI check: `dad.log` has `bridge: ready port=… pid=… runtimePid=…`,
  `runtime: running tag=v1.168.1`, `agents: assistant,team`, `shutdown: clean`; the screenshot
  shows the agent list; afterwards `kill -0` fails for both pids.
- Linux, `kill -9` of the Neutralino process: helper and docker-agent gone in under 1 s.
- Helper download path (`DAD_BRIDGE_BASE_URL=file://…/dist/bridge`, empty `DAD_HOME`): the helper
  appeared as `bin/dad-bridge-<sha12>` with mode 755 and the lock's hash; the runtime started.
- Runtime download path (empty `DAD_HOME`): 162 MB downloaded in ~13 s with a visible progress bar
  (screenshot), hash matches the pin; the second start skipped the download.
- `dist/release/resources.neu`: 303 KB.
- Windows (desktop session, built copy in `C:\dadwork\app dir`, project `C:\dadwork\my proj`,
  empty `DAD_HOME`): helper and runtime downloaded, "Runtime ready" with the agent list
  (screenshots of the progress bar and the ready screen). Sampling every 0.5 s showed no new
  visible window except DAD; the `cmd`, `conhost`, `dad-bridge` and `docker-agent` processes had
  no window. Closing the window (WM_CLOSE) logged `shutdown: clean` and left no `dad-bridge` or
  `docker-agent`. Ending `dad.exe` hard: both gone after 225 ms.
- After release: the installed copies on Windows and Linux updated 0.1.2 → 0.1.3, downloaded the
  helper from the GitHub release (hash equal to the published `SHA256SUMS`) and docker-agent, and
  reached `agents: assistant,team`.

Not verified: a console window that flashes for less than 0.5 s would not be caught by sampling
(none was seen). The GTK folder dialog's appearance on Linux (see above).

### Milestone 4 — Settings, providers, agent layers (0.1.4), released 2026-12-03

Done: `src/stores/settings.ts`; provider setup screen (catalog / custom endpoint / advanced
environment) with the validation rules from the old project; keys written to `DAD_HOME/.env`
through `dad-bridge write-private` (only that variable's line replaced); engine config, default
model and env file derived from the provider; three agent layers with source labels; recent
folders; "Reload agents" and the gear button. UI kit (`src/ui/kit/`) and the provider catalog
ported from the old project.

Evidence (2026-12-03):
- `npm run typecheck`, `npm test` (39 tests: settings defaults and unknown fields, all provider
  kinds with and without key, a base URL with a quote and a newline, `.env` line replacement,
  validation, layer merge), `npm run build`; CI green.
- Linux, empty `DAD_HOME`: screenshot shows the provider setup screen; log `provider: setup needed`.
- Linux, setup driven with xdotool (custom endpoint, the user's dev endpoint, model `brain`, a key):
  log `provider: saved kind=custom key=DAD_ENDPOINT_KEY`, then the runtime restarted;
  `config.yaml` holds the `endpoint` provider with `token_key: DAD_ENDPOINT_KEY`;
  `grep -rl <key> .work/h4 dad.log` finds only `.work/h4/.env`; `stat -c %a` prints `600`.
- Linux: a global `assistant.yaml` with another description and `<folder>/.dad/agents/local.yaml`
  (plus an ignored `notes.txt`): log `agents: assistant,local,team`; the screenshot shows the
  global description with the label "global", `local` labelled "project", `team` "built-in".
- Linux: recent folders listed most recent first; a missing folder in the list is hidden.
- Windows (desktop session, UI Automation): provider setup saved (custom endpoint and key), the
  runtime restarted (`agents:` line), key only in `C:\dadwork\h4\.env`; the gear button shows
  "A key is saved"; "Open folder…" opened the native dialog (window "Open folder" of dad.exe,
  screenshot), closing it logged `folder: dialog returned (cancelled)`; the recent folder entry
  reopened `C:\dadwork\proj` and the runtime started.
- Installed copies on Windows and Linux updated 0.1.3 → 0.1.4 and fetched the new helper build.

Not verified: the catalog provider path against a real catalog provider (no such key on these
machines; the custom endpoint path was used with the user's dev endpoint); Windows `.env` ACLs
(mode 0600 does not apply on Windows; the file inherits the folder's ACL).

### Milestone 5 — Chat with tool approval (0.1.5), released 2026-12-03

Done: SDK types and client ported (transport over fetch, XMLHttpRequest streaming in the webview,
API client, SSE parser, reducer with `maxLog` 2,000, history, errors, turn controller with the
cancel fixes and tests); mock model server with the `hello`, `write`, `ask`, `slow`, `shell`,
`delegate`, `flood` and `xss` scenarios; fixture agent; `npm run mock-model`; integration harness
and suite (9 tests) in the CI matrix; runtime, toasts and conversations stores; `chats.json`;
chat UI (chat list, New chat with agent picker, conversation view, Markdown without
`dangerouslySetInnerHTML`, tool cards, approval panel with Approve / Always allow this tool /
Reject + reason and Alt+Y / Alt+N, question card, composer with Enter / Shift+Enter / Stop);
agent picker in place of the composer for a chat without a recorded agent; red error item; log
lines `chat: turn started / turn ended / approval requested`.

Evidence (2026-12-03):
- `npm run typecheck`, `npm test` (77 tests incl. the integration suite with `DAD_BRIDGE` and
  `DAD_RUNTIME`), `npm run build`: pass. Integration suite also run on the Windows lab machine
  (77 passed) and in CI on `ubuntu-latest` and `windows-latest` (9/9 each).
- Linux GUI, mock model (`[[hello]] hi` typed with xdotool): screenshot shows the message and the
  streamed reply "Hello, naïve wörld 🚀!"; log has `chat: turn started … agent=assistant` and
  `chat: turn ended status=finished`.
- Linux GUI `[[write]] go`: screenshot shows the approval panel and the tool card "needs
  approval"; the folder was empty before; after Alt+Y `approved.txt` contains "written after
  approval"; log `chat: approval requested tool=write_file`.
- Second run on the same folder: the chat is listed with its generated title ("Mock title
  hello"), its history is shown, and a follow-up ran with the agent from `chats.json`.
- Folder A has a chat; folder B shows "No chats in this folder yet"; A still lists its chat.
- `[[xss]]`: the screenshot shows plain text (script removed, image removed, link without a
  target); `test/markdown.test.tsx` asserts no `<script`, `onerror`, `<img` or `javascript:` href.
- Windows (desktop session, UI Automation, mock model on the lab machine): New chat → assistant →
  `[[hello]] hi` → "Hello, naïve wörld 🚀!" shown; Stop ended a `[[slow]]` turn
  (`status=cancelled`); `[[write]]` asked for approval, the file did not exist before and existed
  after "Approve once"; `[[shell]]` likewise created `shell-marker.txt` ("shell-ran"). The session
  history read through the API afterwards has every user and assistant message with the
  non-ASCII text intact. Screenshot of the approval panel taken (layout fixed, see above).
- Real model (the user's dev endpoint, model `brain`): a new chat listed the folder, read
  `README.md` and answered correctly; screenshot taken.
- Installed copies on Windows and Linux updated 0.1.4 → 0.1.5.

Not verified / limits: docker-agent runs tools it marks read-only (for example `read_file`,
`list_directory`) without asking; DAD approves nothing itself, it only answers the confirmations
docker-agent requests. The `[[ask]]` question card was exercised through the client
(integration test) but not clicked in the GUI.

### Milestone 6 — Teams and chat management (0.1.6), released 2026-12-03

Done: per-chat "Auto-approve" switch (POST `/tools/toggle`, off by default, shown in the header,
red with a warning tooltip when on); step-limit prompt (`max_iterations_reached`: Continue sends
`approve`, Stop sends `reject`; reducer and controller tested); delegations shown as one
collapsible group with the sub-agent's items inside, each labelled with the agent; sub-agent
approvals in the same panel, answered on the root session; rename and delete in the chat list
(delete asks for confirmation and removes the `chats.json` entry); token usage in the header from
the latest root `token_usage` event, "Usage unknown" before one arrives.

Evidence (2026-12-03):
- `npm run typecheck`, `npm test` (82 tests with the integration suites), `npm run build`: pass.
  CI run on master: 13/13 integration tests on `ubuntu-latest` and on `windows-latest`.
- New integration tests: `[[delegate]]` (the delegation names `helper`, the helper's text
  "Hello, naïve wörld 🚀!" is attributed to `helper` in its child session, and the stored history
  keeps it in the `transfer_task` result); auto-approve on + `[[write]]` (file written, no
  approval seen); auto-approve off again (turn waits in `waiting-approval`, file absent); rename
  and delete through the client.
- The `waiting-approval` test from milestone 5 still passes (no tool runs without a decision).
- Linux GUI, fixture agent as a project agent, `[[delegate]] go`: the screenshot shows
  "Delegated to helper" with "Assistant · helper" and its text inside the group, the root's
  "Delegation complete.", token usage "In 104 · Out 2 · $0.0000" and the auto-approve switch.
- Windows (desktop session, UI Automation): the fixture agent delegated to `helper`; the history
  read through the API shows `assistant(helper): "Hello, naïve wörld 🚀!"`; a second chat was
  renamed ("Renamed on Windows", log `chat: renamed`) and deleted after the confirmation dialog
  (screenshot; log `chat: deleted`; `chats.json` keeps only the other chat).
- Installed copies on Windows and Linux updated 0.1.5 → 0.1.6.

Not verified: the step-limit prompt against the real runtime (no mock scenario reaches
`max_iterations`; covered by reducer and controller tests); `transfer_task` asked for no approval
in these runs (docker-agent treats it as read-only).

### Milestone 7 — Hardening (0.1.7), released 2026-12-03

Results per roadmap item:

1. **Runtime stopped unexpectedly** — manual check (Linux GUI): during a `[[slow]]` turn
   docker-agent was killed (`kill -9`). Log: `runtime: exited code=-1`, `bridge: exited
   unexpectedly code=1`, `chat: turn ended status=disconnected`. Screenshot: banner "The runtime
   stopped. docker-agent exited unexpectedly …" with Restart; the turn shows "disconnected".
   Restart started a new runtime (`bridge: ready`) and the open chat came back with its history
   reloaded from the server (screenshot). The turn controller no longer waits 5 s for an
   unreachable runtime (an `unavailable` error keeps the turn `disconnected`).
2. **Start-up failures** — manual checks (Linux GUI, screenshots of each error screen with
   Retry): helper download without network (`DAD_BRIDGE_BASE_URL=http://127.0.0.1:9`), helper
   checksum mismatch (wrong file), helper cannot start (not an executable: "exited with code
   127"), runtime not ready in 30 s (a fake runtime that only prints two lines: message plus the
   last lines of `runtime.log`), invalid agent file (`<folder>/.dad/agents/broken.yaml`: the file
   path and docker-agent's load error, read from `GET /api/agents/<name>`), runtime download
   without network (`HTTPS_PROXY` to a closed port). Unit tests for the log tail and colour codes.
3. **Closing while a turn runs** — Windows (UI Automation, `WindowPattern.Close`): "Close DAD?"
   appeared (screenshot); Cancel kept the window and the turn; Close again → Close ended it
   (`shutdown: closing with a running turn`, `shutdown: clean`, no `dad-bridge`/`docker-agent`
   left). `DAD_EXIT_AFTER_MS` closes without asking so checks cannot hang.
4. **Two windows on one folder** — integration test: two helpers on one `sessions.db`, a turn in
   each, both list both sessions and read the other's history. No database-busy errors, so two
   windows on one folder stay allowed.
5. **Long streams** — integration tests `[[flood]]` (1,000 deltas) and `[[flood5k]]` (5,000):
   both finish with every delta in the text; the retained raw events stay at or below 2,000.
   docker-agent batches deltas (about 220 events per 1,000 chunks), so a reducer unit test feeds
   5,000 events directly: 2,000 kept, 3,001 dropped.
6. **Folder edge cases** — Linux GUI and Windows: path with spaces (`my folder`,
   `C:\dadwork\session proj`) and non-ASCII path (`prøjekt ü`) chat normally; `a..b` is refused
   at start-up with "docker-agent cannot work in a folder whose path contains ".."…" and the
   folder chooser; a read-only folder (Linux, mode 555): an approved `write_file` shows the
   tool error "permission denied".
7. **Update safety** — Linux built copy: with one window running its runtime, a second start
   with a newer manifest logged `update plan: deferred 0.9.0`. After the 0.1.7 release both
   installed copies updated 0.1.6 → 0.1.7 and downloaded the 0.1.7 helper build (hashes equal to
   the release `SHA256SUMS`).
8. **README** rewritten (what DAD is, install, first run, file layout, agents, known limits,
   development, release).
9. **Review** — `grep -rn "TODO\|FIXME\|console.log" src/` finds only `src/log.ts:22`
   (`console.log` mirrors each log line to the webview console for development; kept). Removed
   the unused ported `src/client/parts.ts` and `basename` in `src/ui/utils.ts`.

Also: the step-limit prompt is now tested against docker-agent (fixture agent with
`max_iterations: 1`: Continue finishes the turn, Stop ends it).

Windows scripted session (desktop session, UI Automation, mock model): three chats
(`[[hello]]`, `[[write]]` + approve, `[[shell]]` + approve), a fourth with the close check, close
and reopen: all four chats listed, the history of the write chat shown, a follow-up in the
reopened chat ran with its recorded agent.

Checks: `npm run typecheck`, `npm test` (90 tests), `npm run build`; CI 18/18 integration tests
on `ubuntu-latest` and `windows-latest`.

Not verified: the read-only folder case on Windows; the close confirmation on Linux (no window
manager under Xvfb to send a close request).

### Milestone 8 — regression before 0.2.0 (on 0.1.7, then the fix releases 0.1.8 and 0.1.9)

The milestone 1–7 checks were run again against installed copies (fresh install from the release
and a copy that updated itself), on both systems, with an empty `DAD_HOME` (real helper and
docker-agent downloads) and the mock model:

- On 0.1.7 two defects were found and fixed as 0.1.8 (focus of a new chat's composer) and 0.1.9
  (several windows starting on one folder at once); see "Problems and changes".
- **Linux, 0.1.9 fresh install and updated copy** (xdotool, Xvfb): runtime start with downloads;
  New chat → `[[hello]]`; New chat → `[[write]]` + Alt+Y (file written); New chat with the project
  agent `mock` → `[[delegate]]` (delegation group with the helper's text); `kill -9` of dad: helper
  and docker-agent gone. Update 0.1.8 → 0.1.9 logged.
- **Windows, 0.1.9 updated copy (0.1.8 → 0.1.9 logged) and fresh install** (desktop session, UI
  Automation): first start downloaded helper and docker-agent and showed the provider setup;
  saving a custom endpoint restarted the runtime; only the DAD window appeared (no console
  window); `[[hello]]` with "Hello, naïve wörld 🚀!"; `[[write]]` and `[[shell]]` approvals (file and
  marker created only after approval); `[[delegate]]` to `helper`; Stop (`cancelled`); rename and
  delete; close with a running turn → confirmation → closed, no `dad-bridge` or `docker-agent`
  left; reopen shows the chats and their history; ending `dad.exe` hard → helper and runtime gone
  after ~220 ms; `dad <folder>` from cmd.exe and PowerShell in another folder (logs in the install
  folder, nothing left in the current folder); three windows on one folder with a newer manifest:
  the third logged `deferred`, all started without errors. Fresh install: user PATH holds only
  `<app>\bin`.
- Repository: `npm run typecheck`, `npm test` (95 tests with the integration suites), `npm run
  build`; `go vet` and `go test` in `bridge/`; `resources.neu` 857 KB, contents only
  `/neutralino.config.json` and `/resources/…`, no source map; every curl call starts with `-q`;
  CI green on `ubuntu-latest` and `windows-latest`.

### Milestone 8 — v0.2.0, released 2026-12-03 — final report

**Confirmation of 0.2.0** (2026-12-03): the installed copies on Linux and Windows updated
themselves 0.1.9 → 0.2.0 (`dad.log`). A fresh install with `install.sh` (Linux, sandbox `HOME`) and
with `install.ps1` (Windows lab machine) downloaded the 0.2.0 helper and docker-agent v1.168.1 and
reached a working chat against the mock model: streamed reply with non-ASCII text, file write and
shell command after approval, delegation to a sub-agent; on Windows also Stop, rename, delete,
close confirmation, reopen with history, `dad <folder>` from cmd.exe and PowerShell, and the
update deferral with three windows. With the user's dev endpoint (model `brain`), the 0.2.0 Linux
install fixed a bug in a file after approving `edit_file` and a test command (screenshot).

**What works in v0.2.0**
- `dad <folder>` (or the folder chooser with recent folders) opens one window per folder; each
  window runs its own docker-agent v1.168.1 through `dad-bridge`; closing the window or killing
  DAD ends both (Linux: process group + Pdeathsig; Windows: Job Object).
- First run downloads and verifies the helper and docker-agent; provider setup for docker-agent's
  catalog providers, any OpenAI-compatible endpoint, or keys from the environment; keys only in
  `~/.dad/.env`.
- Built-in `assistant` and `team`, global agents in `~/.dad/agents`, project agents in
  `<folder>/.dad/agents`, with source labels, Reload agents, and clear errors for invalid files.
- Chat: streaming Markdown (sanitized, no raw HTML), tool cards, approval panel (approve once /
  always allow this tool / reject with reason, Alt+Y / Alt+N), questions from the agent, Stop,
  step-limit prompt, per-chat auto-approve (off by default), delegation groups with sub-agent
  names, token usage, rename and delete, chats per folder with the agent recorded per chat.
- Runtime stops show a banner with Restart; start-up failures each have a specific message and
  Retry; closing during a turn asks first; several windows, also on one folder, work.
- Self-update from GitHub Releases, deferred while other DAD windows are open; each version fetches
  its own helper build.

**How to install**
- Linux x64 (needs WebKitGTK 4.1):
  `curl -q -fsSL https://github.com/bigbatmanorg/DAD-docker-agent-desktop/releases/latest/download/install.sh | sh`
- Windows x64 (PowerShell):
  `irm https://github.com/bigbatmanorg/DAD-docker-agent-desktop/releases/latest/download/install.ps1 | iex`
  then `dad <folder>` in a new terminal, or the Start menu entry.

**Not verified**
- Catalog providers with real keys (Anthropic, OpenAI, …): no such keys here. A real model was
  used only through the custom-endpoint path (the user's dev endpoint).
- Linux window layout is verified under Xvfb without a window manager; the GTK folder dialog
  opened (log) but never appeared in screenshots there, and closing via the window manager (the
  close confirmation) was checked on Windows only.
- Windows was tested on Windows Server 2022 with 150 % scaling in an RDP session; not on
  Windows 10/11 desktops. Linux on Debian with WebKitGTK 4.1 only.
- The read-only folder case on Windows; `.env` permissions on Windows (inherits the folder ACL).
- A console window flashing for less than 0.5 s during start would not be caught by sampling
  (none was seen).

**Known limits**
- docker-agent runs tools it marks read-only (reading and listing files, `transfer_task`)
  without asking; DAD answers only the confirmations docker-agent requests.
- Token usage comes from usage events seen in the open window ("Usage unknown" after reopening).
- Folders whose path contains `..` cannot be used (docker-agent refuses them).
- Old helper builds stay in `~/.dad/bin`.
- Links in model output are copied, not opened. No agent editor, MCP or skills manager, model
  catalog screen, attachments, forking, macOS or ARM (architecture section 10).

**Tools installed for the work**: Go 1.24.4 on the Windows lab machine (go.dev zip, `C:\go-sdk`),
Node 22.23.5 on the Linux machine (nodejs.org tarball, `/opt/node22`; vitest 5's failure reporter
needs Node 21+), tcpdump on Linux (Debian package, for the WebKit stream investigation).

### 0.3 Milestone 1 — Fix what the review found (0.2.1)

Helper (`bridge/`), each with a test that failed on the old code:

- H1 `fetch`: unique `<out>.part-<random>`, `Sync`, hash from disk, rename; success when the
  target already has the hash or another process won the race. Tests: 4 concurrent downloads of
  one target (old: 2 failed with `chmod …part: no such file`), existing target not downloaded
  (old: downloaded).
- H2 the child gets real files (stderr = log file, stdout = `os.Pipe` closed after start), Wait at
  once. Test: fake runtime that exits after ready while a grandchild holds its output (old: no
  `runtime-exit` within 5 s).
- H3 Linux: child subreaper + `/proc` walk, SIGTERM all, SIGKILL after 5 s; SIGPIPE handled.
  Test `[[sleeper]]` (`setsid sleep … & sleep …` through the shell tool): old helper left 1
  `sleep`, new one none; on Windows (`Start-Sleep`, CI) passes.
- H4 lifelines before start: tests for stdin closed and host process gone during start-up (old:
  helper still running).
- H5 stall/cancel: tests for no bytes, no response headers, cancel, stdin end (old: hung). The
  app shows "The download stalled … retry".
- H6 config env `DOCKER_AGENT_AUTO_UPDATE` dropped (test; old: kept). H7 `runtime.log` 0600 in a
  0700 folder, rotation to the last 1 MB above 5 MB every 10 s (tests; old: 644/755, no
  rotation). H8 rename retried 5×, stale `.dad-private-*` removed (tests). H9 499 for a
  cancelled request (test; old: 200).
- Also covered now: SIGTERM and SIGHUP, host gone after ready, 30 s start-up timeout, https
  redirect (existing test).

App:

- A1 measured. Linux (WebKitWebProcess RSS, `[[big]]` = 2 MB and `[[big20]]` = 20 MB of shell
  output): 280 → peak 319 MB, and 277 → peak 951 MB (316 MB after the turn). Windows
  (largest `msedgewebview2` private memory): with XMLHttpRequest 55 → 89 MB and 92 → 433 MB
  (238 MB after); with `fetch()` streaming 57 → 82 MB and 86 → 321 MB (127 MB after). WebView2
  delivered the `[[write]]` approval through `fetch()` (approved, file written), so Windows now
  streams with `fetch()`; Linux keeps XMLHttpRequest. The Linux number is above 300 MB and is
  listed under "Open problems" in the roadmap.
- A2 `<file>.lock` (a folder, `createDirectory` fails when it exists; Neutralino 6.11 source
  checked), stale after 5 s, around every read-modify-write of `settings.json` and `chats.json`.
  Test with interleaved writers (without the lock one update is lost; with it none).
- A3 is milestone 5. A4 old helper builds (> 7 days, not in `ps -eo args`) are deleted at start;
  unit test of the selection. A5 the reopened chat shows the stored totals (`input_tokens`,
  `output_tokens`; cost from the messages); integration test that they equal the live report,
  component test of the label. A6 13 component tests (Composer, ApprovalPanel, SessionList,
  agent picker). A7 one test per catalog provider with a key variable.

Checks run:

- `npm run typecheck`, `npm test` (150 tests with the integration suites), `go vet` (Linux and
  `GOOS=windows`) and `go test` in `bridge/`, `npm run build`; CI on `ubuntu-latest` and
  `windows-latest` green, including all new Go and integration tests on Windows.
- Linux, built app under Xvfb: `[[sleeper]]` chat, window closed (`DAD_EXIT_AFTER_MS`, same code
  path, "closing with a running turn"): `sleep`, `docker-agent`, `dad-bridge` all gone 0.05 s
  later; same after `kill -9` of dad (0.06 s). Two windows started at once on an empty
  `DAD_HOME` (settings.json only, real docker-agent download): 5/5 rounds both running, hash
  equal to the lock, no temporary files. `runtime.log` mode 600, folder 700.
- Windows lab machine (desktop session, UI Automation): the same two-window first starts 5/5;
  `Start-Sleep` through the shell tool gone 0.1 s after closing the window (confirmation shown)
  and 0.4 s after ending `dad.exe`; saving a key while `[[slow]]` streamed: saved, runtime
  restarted, `.env` holds the variable, no `.dad-private-*` left.

Not verified: the Linux close through a window manager (Xvfb has none; `DAD_EXIT_AFTER_MS` uses
the same close handler). No real-model run: this milestone does not change what is sent to the
model.

Installed: dev dependencies `@testing-library/react`, `@testing-library/dom`, `jsdom` (npm).

Released 0.2.1 on 2026-12-03 (CI green on both systems, `update.json` reports 0.2.1). Installed
copies updated themselves 0.2.0 → 0.2.1 (`dad.log`): the Linux sandbox install
(`.work/reg/fresh-home`) started, downloaded the 0.2.1 helper and reached `agents:`; the Windows
lab install restarted on 0.2.1 and reached the provider setup of its scratch `DAD_HOME`.

### 0.3 Milestone 2 — Composer: model, permission mode, steering, attachments (0.2.2)

What was built:

- **Model per chat**: a "Model" menu in the chat header with "Default (<model from settings>)",
  the models docker-agent lists for the chat (after its first message), and a search field that
  also accepts a typed name (`evilbrain` → `endpoint/evilbrain`). Stored per chat in `chats.json`
  (now `{ "agent", "model" }`; the v0.2 string form is still read) and sent with every run.
- **Permission mode per chat**: a menu of docker-agent's safety policies replaces the
  auto-approve switch: Ask for everything (`strict`), Ask before changes (unset, the v0.2
  default), Allow safe commands (`balanced`), Safe only, never ask (`restricted`), Allow
  everything (`autonomous`). Facts verified with the mock and recorded **[run]**.
- **Steering and follow-up**: while a turn runs the box stays enabled; Queue (Enter) →
  `POST /followup`, Steer → `POST /steer`; both show as pending items until the turn picks them up.
- **Attachments**: paperclip (native dialog) and pasted images; text files as `document` parts,
  images as `image_url` data URLs; 10 MB per file, 32 MB per message; shown on the message in the
  timeline and in history.

Evidence:

- Integration tests (`test/integration/composer.test.ts`, 21 tests) on Linux and on both CI
  systems: model override reaches the mock as `other-model` and stays on the session; every
  policy against `[[write]]`, `[[shell]]`, `[[read]]` (15 combinations) plus the round trip back
  to the default; steering text in a later model request; follow-up runs after the turn in the
  same stream; text and image attachments in the model request (image only for a model that
  declares image input; dropped otherwise, also tested).
- Unit and component tests: attachments (6), chats.json and model references (5), Composer with
  Steer/Queue and a pasted image, both menus (18 component tests). `npm test` 151 tests without
  the runtime suites, CI green.
- Linux GUI (Xvfb, xdotool): model menu with "Default (mock-model)" and "Use endpoint/other-model",
  permission menu with the five modes, `notes.txt` chosen in the native file dialog and shown as a
  chip and on the sent message; the mock's request log shows `"model":"other-model"` and the file's
  text. Steer and Queue during `[[slow3]]`: both pending items shown, then answered in order;
  both texts in the mock's log. Narrow window (733×507, as on Windows at 150 %) checked.
- Real model (development endpoint, default `brain`): chat with `evilbrain` chosen; the turn
  finished and docker-agent stored the reply as coming from `endpoint/evilbrain` (message `model`
  field in `sessions.db`; the model itself said it does not know its name).
- Windows lab machine (desktop session, UI Automation, mock): model `other-model` chosen through
  the menu, "Ask for everything" set and a read-only `[[read]]` call then asked for approval;
  `my notes.txt` attached from `C:\dadwork\m2\proj with spaces` through the native dialog (file
  name set with `WM_SETTEXT`, Open with `BM_CLICK`) and its text reached the mock; Steer and Queue
  pending items shown, both reached the mock in order (mock log).

Not verified: pasting an image in the real webviews (tested in a component test only); an image
reaching a real vision model (the development endpoint is not declared as image-capable).

Released 0.2.2 on 2026-12-03 (CI green, `update.json` reports 0.2.2). The Linux sandbox install and
the Windows lab install updated themselves 0.2.1 → 0.2.2 and started (`dad.log`).

### 0.3 Milestone 3 — Agents screen (0.2.3)

What was built: the Agents view (robot button in the sidebar header) with the list (layer label,
description, default badge), a detail panel (file, model line, sub-agents from
`GET /api/agents/:id`, highlighted YAML) and the actions Customize, New agent, Edit, Open in
editor, Reveal folder, Delete, Make default and Default in this folder (`projects/<key>/project.json`).
New helper sub-commands `open` and `check-agent` (architecture 3.4, 3.5).

Evidence:

- Unit tests: names, both templates, customize targets, folder default (`test/agent-files.test.ts`);
  allowed-path check and stdin protocol of `open` (Go); `check-agent` against docker-agent (Go,
  good file and an unknown-field file with its message, no colour codes).
- Integration (`test/integration/agents.test.ts`, both CI systems): files written with both
  templates pass `check-agent` and are listed after a restart (team `multi: true`); an invalid
  file yields `unknown field "descripton"` from docker-agent while the running helper keeps its
  agents.
- Linux GUI: Customize the built-in `assistant` for the folder (confirmation names the file and
  says DAD creates `.dad` only here) → list shows `assistant` with "project"; Edit with a typo
  (`descripton:`) → docker-agent's message under the buttons, the text stays in the editor, the
  file and the runtime untouched; Edit of the description → Save → runtime restarted, the list
  shows "Customized assistant for this project" with the label "project" (screenshot). Open in
  editor started Kate with the file (on the test display); New agent `crew` (team, this folder) →
  listed with sub-agents `worker (auto), reviewer (auto)`.
- Windows lab machine (UI Automation, folder `C:\dadwork\m3\agent proj with spaces`):
  Customize → file created, label "project"; Edit and Save → file and list show the new
  description; Open in editor → the registered program for `.yaml` on that machine (VS Code)
  opened the file (its window was closed again). The Notepad path for a type without a registered
  program is tested by `TestSystemOpenFallsBackToNotepad` on the lab machine and on CI.

Not verified: Open in editor on a Windows machine where `.yaml` has no registered program, through
the GUI (only through the Go test of the same function). Delete and Reveal folder were not
clicked in a GUI check (both go through the same file and `open` code paths that were).

Released 0.2.3 on 2026-12-03 (CI green, `update.json` reports 0.2.3). The Linux sandbox install and
the Windows lab install updated themselves 0.2.2 → 0.2.3 and started (`dad.log`).

### 0.3 Milestone 4 — Chats: search, branch, export, links, folders (0.2.4)

What was built: search in the chat list (title as you type; "Messages" also searches message text
of the 200 most recent chats, loaded one at a time with progress and cached), "Branch from here"
on user messages, export to Markdown through the save dialog, links opened in the browser
(`dad-bridge open` with a URL; confirmation with the full address for the first link per host),
the folder menu (recent folders and "Open another folder…" in a new window), and "N files
changed" with a list after each turn (`dad-bridge git`).

Evidence:

- Unit tests (`test/m4.test.ts`): Markdown export (fences longer than backticks in the text,
  reasoning left out, attachments by name, safe file names), link rules and per-host trust, git
  status/numstat parsing (renames, quoted non-ASCII paths, binary files), message search. Go tests
  for URL rules, `open` with a URL, `git` status/numstat in a real repository, refusals and
  outside a repository.
- Integration (`test/integration/chats.test.ts`, both CI systems): fork at the second of three
  questions keeps only the first; `dad-bridge git` refuses command-line arguments, other queries,
  unknown fields and relative folders.
- Linux GUI (dev build, Git folder): "zebras" with Messages on → 1 of 3 chats, the right one;
  Branch from here at the second question → "Mock title hello (fork 1)" with the first question
  only and the second in the composer; `[[write]]` + approve → "1 file changed" (`approved.txt`,
  new); a `[[link]]` reply → click → "Open a link to example.com?" with the full address
  (cancelled on Linux, see below); export through the KDE save dialog wrote the Markdown file;
  folder menu → a recent folder → a second window started on it (`dad.log`).
- Windows lab machine (UI Automation): link → confirmation with the full address → Edge opened
  "Example Domain" (msedge processes 11 → 12); export → file written (UTF-8, through the save
  dialog with its suggested name in the folder); folder menu → recent folder → second `dad.exe`
  with its own window and runtime (`started (path=C:\dadwork\m4\other folder)`, second
  `agents:` line).

Not verified: opening a link on Linux (not clicked: `xdg-open` might hand the address to the
browser on the user's real desktop; the helper path is unit-tested and the same as for files,
which was checked). "Open another folder…" through the folder dialog (the menu's recent-folder
entry uses the same `openNewWindow`; the dialog itself is the one from v0.2). The Edge tab
"Example Domain" opened by the Windows check was left open on the lab machine.

Released 0.2.4 on 2026-12-03 (CI green, `update.json` reports 0.2.4). The Linux sandbox install and
the Windows lab install updated themselves 0.2.3 → 0.2.4 and started (`dad.log`).

### 0.3 Milestone 5 — Staying current: updates and the docker-agent pin (0.2.5)

What was built: update checks while running (every 6 hours, and on focus after more than an hour;
`DAD_UPDATE_CHECK_MS` shortens the interval for checks), the "Update available" button (restart
into the new version; refuses while a turn runs; explains when other windows are open), the
update applied when the last window closes; the About dialog (versions, paths, Open log folder,
Copy diagnostics with redaction; `dad-bridge open` now also opens a folder holding `dad.log` or
`runtime.log`); `.github/workflows/runtime-compat.yml`; `scripts/verify-facts.mjs`;
`scripts/sync-sdk.mjs` and `fetch-runtime.mjs --tag/--write-lock`; "Bumping the pin" in the facts
file.

Evidence:

- Unit tests: `checkDue` (6 h timer, focus after 1 h, custom interval) and `runningOffer` built on
  `planUpdate` (none for up-to-date and skipped, offer, offer blocked by other windows); the
  diagnostics text (last 50 lines, token and OAuth code redacted); `open` of a log folder (Go).
- Linux, built 0.2.4 copy with a local manifest that changed to 0.2.99 while it ran: "update:
  0.2.99 available while running (timer)" after 3 s, button "Update available: 0.2.99"
  (screenshot); click → "resources updated to 0.2.99, restarting" → "[0.2.99] started" and its
  runtime ran. Same copy, not clicked, window closed: "applying 0.2.99 while closing the last
  window", `resources.neu` 0.2.99 afterwards, "shutdown: clean".
- Windows lab machine, the same built-copy test through UI Automation: offer logged, button
  "Update to 0.2.99" present, invoked → restarted into 0.2.99 with its runtime.
- `runtime-compat.yml`: manual run → "pin is current: v1.168.1" (run 47170609905). A second
  manual run with `tag=v1.168.0` exercised the test and report jobs: both systems passed (Go
  tests, 45 integration tests) and it opened issue #1 "docker-agent v1.168.0: compatible", which
  was closed as a test run.
- `node scripts/verify-facts.mjs` against v1.168.1 on Linux: 34 server facts PASS, 41 suite tests
  passed. `sync-sdk.mjs` run against the v1.168.1 checkout reproduces `src/sdk/` and the event
  type list (only the generator comment differs).
- Step 5: the latest docker-agent release is v1.168.1 (GitHub API), the pin; no bump needed.

Not verified: the focus-triggered check (only the decision function is tested; the timer path
was run); the "other windows open" explanation and the installer path of the button (same
`planUpdate` outcomes as at start, tested as functions only); About on Windows.

Released 0.2.5 on 2026-12-03 (CI green, `update.json` reports 0.2.5). The Linux sandbox install and
the Windows lab install updated themselves 0.2.4 → 0.2.5 and started (`dad.log`).

### 0.3 Milestone 6 — Hardening and release (0.3.0), released 2026-12-03 — final report

**Regression on installed copies** (mock model, empty `DAD_HOME`, so real helper and docker-agent
downloads and provider setup through the UI each time):

- Linux, fresh install of 0.2.5 from `install.sh` (sandbox `HOME`, Xvfb, xdotool): downloads,
  custom endpoint saved; model `other-model` and "Ask for everything" (a read-only call then
  asked), `notes.txt` attached through the file dialog (its text and the model name in the mock
  log), Steer and Queue during `[[slow3]]` (both reached the model); Customize `assistant` for the
  folder; `[[write]]` in the Git folder → "2 files changed" (`approved.txt` and the new `.dad/`);
  message search → 1 of 2; Branch from here → fork with the earlier history and the message in the
  composer; About with versions and paths; closed and reopened: three chats, history, model and
  permission mode kept. The updated Linux copy (sandbox install, updated 0.2.0 → … → 0.3.0) ran
  the soak below and each update check.
- Windows lab machine (UI Automation, desktop session), the same list on the updated install
  (0.2.5), on a fresh install (`install.ps1` after uninstall; user PATH has only `<app>\bin`) and
  again on the install after it updated itself to 0.3.0: every line passed, attachment from
  `C:\dadwork\m6\reg … proj\my notes.txt`, close through the window → "shutdown: clean", no
  helper or docker-agent left, reopen with the chats and history.
- One defect found and fixed before the release (focus after an approval, above).

**Soak** (Linux, installed copy, 10 minutes, a turn every 15 s across three chats, every third a
`[[write]]` with approval; `.work/m6/soak.sh`), two runs:

| | app | WebKit | helper | docker-agent |
|---|---|---|---|---|
| run 1 start → end (MB) | 165 → 165 | 277 → 293 | 11.4 at start* | 108 → 84 |
| run 2 start → end (MB) | 165 → 166 | 269 → 291 | 11.7 → 13.6 | 105 → 116 |

43 turns finished per run (40 + 3 to create the chats), 13 approvals, 0 errors. *Run 1 sampled
the wrong process for the helper at the end; run 2 fixed that. No growth near 200 MB.

**Release**: 0.3.0 published (CI green on both systems, `update.json` reports 0.3.0). Updated
themselves to 0.3.0 and started: the Linux sandbox install (0.2.5 → 0.3.0, runtime running), the
Linux fresh install from this milestone (0.2.5 → 0.3.0, chat with approval), the Windows lab
install (0.2.5 → 0.3.0, then the full regression above).

**What is new in v0.3**
- Per chat: model menu (listed models or a typed name; Default from settings), permission mode
  (docker-agent safety policies; "Ask for everything" included), steering and queued follow-ups
  while a turn runs, attachments (text files and images; file dialog or paste).
- Agents screen: list with layer, model and sub-agents, YAML view, Customize, New agent (single or
  team template), Edit with a docker-agent check before saving and a revert when the restarted
  runtime rejects the file, Open in editor, Reveal folder, Delete, global and per-folder default.
- Chats: search by title or message text, Branch from here, export to Markdown, links opened in
  the browser (first link per host asks), "N files changed" in Git folders, folder menu with recent
  folders and "Open another folder…" in new windows.
- Staying current: update checks while running, Update button, update applied when the last window
  closes; About with versions, log paths, Open log folder and Copy diagnostics; daily
  docker-agent compatibility workflow, `verify-facts.mjs`, `sync-sdk.mjs` and a written bump
  procedure.
- New helper sub-commands `open`, `check-agent` and `git`, all taking their input on stdin.

**What was fixed** (milestone 1 and later): concurrent and stalled downloads, missed runtime exit
behind a grandchild's pipe, shell-tool processes surviving a stop on Linux, lifelines during
start-up, `DOCKER_AGENT_AUTO_UPDATE` from config, private and bounded `runtime.log`, key-file
rename retries and leftovers, 499 for cancelled requests, the same download race for the helper
in the app, lost updates to `settings.json`/`chats.json` across windows, old helper builds piling
up, "Usage unknown" after reopening, streaming memory on Windows (now `fetch()`), focus after an
approval.

**Not verified**
- Catalog providers with real keys (only the custom-endpoint path ran against a real model: the
  development endpoint with `brain`/`evilbrain`).
- An image reaching a real vision model; pasting an image in the real webviews (component test
  only).
- Opening a link on Linux (not clicked, to keep the address away from the user's real browser; the
  same helper path opened files on Linux and links on Windows).
- "Open another folder…" through the folder dialog (the recent-folder entry, same code after the
  dialog, was run on both systems); Delete and Reveal folder in the Agents screen by GUI; About on
  Windows beyond the versions text; the focus-triggered update check (timer path run) and the
  installer path of the Update button.
- Window layout on Windows only at 150 % on Windows Server 2022; no Windows 10/11 desktop. Linux
  only on Debian with WebKitGTK 4.1 under Xvfb (no window manager).
- Open in editor on a Windows machine where `.yaml` has no registered program, through the GUI
  (the fallback is tested by a Go test on the lab machine and on CI).

**Known limits**
- Linux: a turn that streams 20 MB of tool output raises WebKit to about 950 MB while it streams
  (WebKitGTK needs XMLHttpRequest streaming); it falls back afterwards. Listed under "Open
  problems" in milestone 1.
- Images are dropped by docker-agent for models it does not know to accept them (custom endpoints
  unless the agent file declares `capabilities: { image: true }`). PDFs and binary files cannot be
  attached.
- "Default" after another model sends the default once with the next message (docker-agent keeps
  a model on the session).
- `debug config` does not catch everything the runtime may reject later (for example an unknown
  toolset type fails only when a chat runs it).
- No visual agent editor, MCP or skills manager, file browser or diff viewer, macOS or ARM.

**Optional long tests still open** (outside the release path)
- The two-hour soak with the mock model on Linux and on Windows.
- A full repeat of every "Done when" and "Check on Windows" list against the released 0.3.0 (the
  regression above covered one chat per feature).
- The 20 MB stream memory measurement was done in milestone 1 (numbers there).

### 0.4 Milestone 1 — Test baseline and security (0.3.1), released 2026-12-03

- T1: Node 22.23.5 installed from nodejs.org on the development machine (checksum checked against
  `SHASUMS256.txt`); `engines.node` is jsdom's range and `pretest` stops older Node with a
  message. `npm test`: 22 files, 159 tests passed (component tests ran), 45 integration tests
  skipped without `DAD_BRIDGE`/`DAD_RUNTIME`.
- B1: `dad-bridge git` runs nothing configured in the repository (fsmonitor, hooks, external
  diff, textconv, filters; submodules left out). Go test plants all of them; with the old code
  fsmonitor and the clean filter ran (Linux, local), with the new code none. CI: passed on
  ubuntu-latest and windows-latest. Lab machine: the v0.3.0 helper wrote the `fsmonitor-old` and
  `clean-old` markers, the new helper none.
- B4: the installer address travels in `DAD_INSTALLER_URL`; unit test checks the command text has
  no URL and that the Linux inner script is single-quoted. Linux: a built 0.2.99 copy with a
  manifest forcing the installer path installed v0.3.0 from the real release into a sandbox
  `HOME` and relaunched it (`[0.3.0] agents:`). Windows: the Update button of a built 0.2.99 copy
  (manifest switched to 0.3.0 while running) ran `install.ps1` and the installed copy came up as
  `[0.3.0] agents:`.
- S2: a folder with `.dad/agents/*.yaml` asks once; the answer is stored as `projectAgents` in
  `project.json`; the Agents screen shows "This folder has its own agents (…): used / not used"
  with a switch; creating or customizing a project agent there sets "allow". Unit tests for the
  stored choice, when to ask and the name list. Linux GUI (Xvfb, driven through AT-SPI by
  accessible name): the question appeared; "Don't use them" staged the built-in `assistant`
  (no project text in the staged file) and the screen said "not used"; "Use them" restarted the
  runtime and listed `assistant` with the label "project".
- Integration suite: 45/45 locally (Linux) and on both CI systems. `go vet`/`go test`: passed.
  `npm run build`: passed.
- Release: `update.json` reports 0.3.1. A sandbox-installed 0.3.0 on Linux and the installed copy
  on the lab machine updated themselves to 0.3.1 (`resources updated to 0.3.1, restarting`, then
  `[0.3.1] agents:`).
- Not verified: the S2 question on Windows (only the Linux GUI ran it; the code path has no
  platform branch). Window layout not verified on Windows.

### 0.4 Milestone 2 — Turn and approval state, crash containment (0.3.2), released 2026-12-03

- U1, U13: the approval panel focuses once when it appears (not if another approval panel has the
  focus); Alt+Y/Alt+N act on the focused panel, else the first. Component tests with
  `@testing-library/user-event` (new dev dependency, 14.6.14): typing a reason keeps every
  character, a re-render does not take the focus from the message box, one Alt+Y with two
  approvals approves one, Alt+Y goes to the focused panel. All failed on the old panel.
- U2, U5, U12: `RunState` got `markFailed`, `markDisconnected`, `markUnknown`, `markCancelled`;
  `turn.ts` assigns no status (a test reads the source). A stream ending without `stream_stopped`
  closes approvals, the step limit and questions; panels render only while the turn runs; a slow
  cancel ends `unknown` and becomes `cancelled` once the runtime is idle; `lastError` resets on
  the root `stream_started`. Reducer and turn tests failed before.
- U9, U10, U11: hooks above the early return; a turn's callbacks check that its chat entry still
  holds it; `resetModel` is cleared only once the run is open. Store tests (with the native host
  mocked) failed before.
- U4: tool arguments are type-checked (`edit_file` with `edits:[null]`, `newText: 1`, wrong types
  for `write_file` and `shell`); `RowErrorBoundary` around each timeline row and the approval
  arguments; `AppErrorBoundary` around the window with "Copy diagnostics" and "Reload window"
  (stops the helper first, since it would outlive a page reload).
- U3: `restartRuntime(reason)` via `guardedRestart` for Reload agents, the Restart button, saving
  the provider and the Agents screen; the first start also tolerates rejected agent files. Unit
  test and an integration test (`[[slow3]]` turn against docker-agent: asked once, cancel keeps the
  turn, no restart; without a turn no question).
- Checks: typecheck, `npm test` (179 passed), `go vet`/`go test`, `npm run build`; integration suite
  on both CI systems (7 files). Linux GUI (Xvfb, AT-SPI + xdotool key strokes): a typed reason
  "not this file, thanks" stayed whole and reached docker-agent ("The user rejected the tool call.
  Reason: not this file, thanks"); Stop during a `[[write]]` approval closed the panel, the
  header showed "stopped" and the message box had the focus; Reload agents during `[[slow]]`
  asked "Restart the runtime?", Cancel kept the turn streaming and nothing restarted.
- Windows (lab machine, UI Automation, built copy, folder with spaces): reject with a reason (the
  field kept the focus while the reason was set one prefix at a time; the timeline showed the
  reason); Stop during an approval (cancelled, panel gone, "stopped", focus in the message box);
  Reload agents during a turn asked first and Cancel kept the turn. One of four runs failed on a
  UI Automation "Unrecognized error" while setting the message box; the reruns passed.
- Release: `update.json` reports 0.3.2; the sandbox-installed copy on Linux and the installed copy
  on the lab machine updated from 0.3.1 to 0.3.2 and reached `agents:`.
- Not verified: window layout on Windows; "Reload window" from the crash screen in the real
  webview (no way to make the real UI throw without a test build).

### 0.4 Milestone 3 — Shared files, small losses, memory (0.3.3), released 2026-12-03

- B2: the lock folder holds the owner id; a stale lock is renamed aside and removed only if it
  still has the owner that was seen (else put back); release removes only our own lock (same
  rename and check); the timeout is checked every round and every failed attempt sleeps. Tests:
  two writers that both see a stale lock (failed against the first implementation that read the
  owner after the age: one update lost), a holder whose lock was broken, a lock that cannot be
  removed (the old code spun forever and blocked the test worker).
- B3: `updateSettingsFile` fails on an unreadable or non-object `settings.json` and leaves it as
  it was; only a missing file means defaults (test with a half-written file, `[1]`, a read error).
- B5: on Windows agent names are merged without case (test). Lab machine: `Assistant.yaml` in
  `DAD_HOME\agents` next to the built-in `assistant` started normally (`agents: Assistant,team`).
- B6, B10: each window stages into `projects/<key>/agents-<host pid>`, removes it when it closes,
  and at start removes folders of windows that no longer run (Linux `/proc`, Windows
  `tasklist`), the shared `agents` of older versions and leftover copies; a failed staging run
  removes its copy. Unit tests for the selection and the `tasklist` parser.
- B7: after killing the helper, `stop()` waits up to 3 s for the exit event (test with a helper
  that ignores stdin; old code reported "stopped" before the exit).
- B8 (first half): SIGKILL only to pids whose `/proc/<pid>/stat` start time is unchanged since they
  were collected (Go test: a different start time is not killed). The second half is listed under
  "Open problems" in the roadmap.
- B9: on Linux only `/` separates; `a\b` is one name (tests, including distinct project keys).
- U6: a follow-up answered `queued_idle` stays as "goes with your next message" and rides with
  the next turn. U7: text and attachments are kept per chat in the store. U8: Branch from here
  matches by message id, else by position. U14: the New-agent form always leaves its busy state;
  "Runtime restarted" only when a restart happened (`'busy'` is reported as such). U15: a second
  confirmation cancels the first. U16: a finished turn drops its raw event log; after 10 turns the
  chat reloads its history instead of keeping every turn's live state; chats not shown for 30
  minutes are evicted (not the selected one or one with a running turn); the message-search cache
  belongs to one runtime connection. Store and component tests for each failed before.
- Two windows on one folder started 1 s apart, 5 rounds: Linux 10/10 reached `agents:
  assistant,team`, 10 clean shutdowns, no staged folder left; Windows (lab machine, folder with
  spaces) the same, 10/10.
- Draft across a chat switch: component test with real typing; lab machine through UI
  Automation (the new chat's box empty, the first chat's draft back).
- Soak, Linux, 10 minutes, same load as 0.3.0 (a turn every 15 s across three chats, every third a
  `[[write]]` approved with Alt+Y), both versions at the same time under the same conditions:

  | | app | WebKit | helper | docker-agent |
  |---|---|---|---|---|
  | 0.3.0 start → end (MB) | 168 → 168 | 272 → 300 (+28.9) | 13.0 → 13.3 | 113 → 121 |
  | 0.3.3 build start → end (MB) | 165 → 169 | 279 → 299 (+20.5) | 12.7 → 14.7 | 111 → 118 |

  43 turns finished and 13 approvals in each, 0 errors.
- Checks: typecheck, `npm test` (202 passed), `go vet`/`go test` (also with `DAD_RUNTIME`), the
  integration suite (46/46 locally, both CI systems), `npm run build`.
- Not verified: window layout on Windows.
- Release: `update.json` reports 0.3.3; the sandbox-installed copy on Linux and the installed copy
  on the lab machine updated from 0.3.2 to 0.3.3 and reached `agents:`. On Linux the first 0.3.3
  start removed the shared `agents` folder of 0.3.2 ("removed the staged folder agents of a window
  that is gone").

### 0.4 Milestone 4 — One runtime object per folder, no visible change (0.3.4), released 2026-12-03

- `ProjectRuntime` (`src/runtime/project-runtime.ts`) owns one folder's supervisor, busy flag,
  `projectDir`, staged agents, API client and state, with `start()`, `restart(reason)` (the
  guarded restart of 0.3.2) and `stop()`; listing and checking agents use `DockerAgentApi`. Its
  dependencies are injected, so it runs in Node: 7 unit tests with a fake supervisor (start, restart
  order, asking during a turn, strict and tolerant agent rejection, start failure, busy, a runtime
  dying while running). `main.tsx` keeps a map of runtimes and stops all of them in parallel on
  close, update and reload.
- Stores: `stores/runtime.ts` holds `projects: Record<folder, …>`; `stores/conversations.ts`
  keeps sessions, `chats.json` and changed files per folder, `selected` is `{ folder, sessionId }`,
  each open chat records its folder, `reset(folder)` touches only that folder, and one
  `anyTurnRunning(folder?)` replaces the three copies. New tests: two folders do not see each
  other's sessions and `reset(a)` keeps folder b's running turn; a stopped folder lists its chats
  from `chats.json`.
- `chats.json` entries gain `title` and `updated` (written on create, rename and turn end; titles
  docker-agent knows are copied in on refresh); the 0.2 and 0.3 shapes are still read (test); a
  file that cannot be parsed fails the update instead of being replaced.
- Existing tests: unchanged apart from the store shapes they set up (component tests set
  `folders`/`projects` instead of `sessions`/`agents`, and expect `select({folder, sessionId})`
  and `createSession(folder, agent)`). 212 passed.
- Linux GUI regression (0.3.0 list, dev bundle, empty `DAD_HOME`): provider setup, chat, model
  menu (`endpoint/other-model`), "Ask for everything", `[[write]]` approved with Alt+Y, "1 file
  changed", steer and queue, Agents screen Customize + Edit + Save (description shown, label
  "project"), Branch from here, message search, About, close (`shutdown: clean`), reopen (the
  staged folder of the killed earlier window removed).
- Windows regression (built copy, lab machine, the 0.3.0 script): every line passed (provider,
  model and policy, attachment, read approval in strict mode, steer and queue, Customize, write and
  "2 files changed", search, branch, About, close with no helper or docker-agent left, reopen with
  history, the mock saw the model, the attachment, the steer and the queue).
- Checks: typecheck, `npm test`, `go vet`/`go test`, `npm run build`, integration suite on both CI
  systems. Not verified: window layout on Windows.
- Release: `update.json` reports 0.3.4; the sandbox-installed copy on Linux and the installed copy
  on the lab machine updated from 0.3.3 to 0.3.4 and reached `agents:`.

### 0.4 Milestone 5 — Several folders in one window (0.4.0), released 2026-12-03 — final report

**What changed**
- Architecture sections 2, 4, 7, 8 and 10 (first commit of the milestone): one window = a list of
  folders, one helper and one docker-agent per folder in use.
- `settings.json` gains `workspace: { folders, collapsed }`; on the first 0.4 start the list is the
  opened folder (unit tests for migration, add, remove, collapse; seen in the update check below).
- Sidebar `ProjectTree` replaces the folder menu and chat list: "Add folder…" (dialog or recent
  folders), a header per folder (name, runtime dot, chevron, "+" with that folder's agent picker,
  menu with Agents, Reload agents, Reveal folder, Open in new window, Remove from sidebar), chats
  from the runtime or from `chats.json`, markers for a running turn and a waiting approval, search
  across folders. Rename and delete need the folder's runtime.
- A folder's runtime starts for the folder the window opens on, on expanding, on opening one of
  its chats, on "+" and on the Agents screen's folder picker; collapse keeps it; Remove from
  sidebar asks while a turn runs there and stops it (`src/runtime/folder-ops.ts`, unit tests).
  Close, provider save and update stop or restart all runtimes in parallel.
- The chat header shows the folder; the "runtime stopped" banner belongs to the chat's folder
  and also shows on its header with Restart; changed files are per folder; the Agents screen has a
  folder picker and per-folder default agent and own-agents choice.

**Evidence**
- Unit and component tests: 221 passed (workspace, folder-ops, ProjectTree: chats from the
  runtime and from `chats.json`, expand/collapse, folder menu, "+" per folder, search across
  folders, rename/delete rules, markers).
- Integration test (`test/integration/folders.test.ts`): two `ProjectRuntime`s in one process,
  `[[slow3]]` turns in both at the same time, each mock model saw only its own folder's
  `AGENTS.md` marker; stopping A left B running. Passed locally and on both CI systems.
- Linux GUI (Xvfb, AT-SPI): a 0.3-style `settings.json` became `workspace = [alpha]`; beta and
  "gamma dir" added from the recent list, each started; a `[[slow]]` turn in alpha ran while a
  `[[write]]` approval waited in beta (spinner and shield markers in the tree), Alt+Y approved it
  in its chat, and alpha's chat showed the complete output (tick0…tick199, finished). Gamma
  collapsed with its runtime kept. Reopen: same order, gamma still collapsed, beta's chat listed
  from `chats.json` with its runtime stopped; opening it started beta and loaded the history,
  expanding gamma started gamma. Closing with three runtimes: `shutdown: clean`, no helper or
  docker-agent 10 s later. Remove from sidebar took the folder off the list and stopped its
  processes.
- Windows (lab machine, built copy, UI Automation): three folders including `beta proj`; three
  docker-agent processes; turns in alpha and beta running at the same time (2 started, 0 ended),
  both finished; the chat header named `beta proj`; Remove from sidebar: docker-agent 3 → 2;
  closing through the window: `shutdown: clean`, 0 `dad-bridge` and 0 `docker-agent` after 10 s.
  Layout not verified on Windows.
- Memory (Linux, mock model): three folders after turns: app 167 MB, WebKit 307 MB, helpers
  15 MB each, docker-agent 106/107/88 MB, about 822 MB in total. Five folders at idle: 925 MB.
  Five used folders exceed 1 GB, so "stop idle runtimes" is listed under "Open problems" in the
  roadmap.
- Release: CI green on both systems; `update.json` reports 0.4.0; the sandbox-installed copy on
  Linux and the installed copy on the lab machine updated from 0.3.4 to 0.4.0 and reached
  `agents:`; the Linux one wrote `workspace = [its folder]`.

**Not verified**
- Window layout on Windows (UI Automation only).
- No real-model run in 0.3.1–0.4.0: none of these milestones changed what is sent to a model
  (the roadmap asks for one only then); every check used the mock model.
- "Reload window" from the crash screen in the real webview.

**Summary of 0.3.1–0.4.0**: every defect of `docs/REVIEW-0.3.md` assigned to milestones 1–3 is
fixed with a test (the accepted ones, B11, S3 and the second half of B8, are recorded); the runtime
handling is one `ProjectRuntime` per folder; one window holds several folders.

### 0.5 roadmap, milestone 1 — Models of an endpoint in the model menu (0.4.1)

**What changed**
- `dad-bridge list-models` (architecture section 3.4c): `GET <baseUrl>/models`, key read by the
  helper from `DAD_HOME/.env` only when `keyVar` is given, redirects to another host refused,
  10 s timeout, 1 MB limit, ids sorted and de-duplicated.
- `src/runtime/endpoint-models.ts`: the list per window, one helper run at a time per endpoint,
  refresh on demand.
- Model menu: "Default (<name>)", the endpoint's models, then docker-agent's models for the chat
  not already shown; works before the first run; refresh button; "Couldn't list models: …";
  current model marked; search over the whole list; typed names still work. The catalog note
  stays only for catalog providers.
- The "+" picker of a folder has "Model: …" with the same list; the chat is created with that
  model in `chats.json`.
- Mock model: lists `mock-model` and `mock-model-2`; `requireKey` / `MOCK_MODEL_KEY` makes every
  request need the key.

**Fact check** — nothing new in docker-agent was relied on: the run `model` override
(`endpoint/<id>`) was already **[run]** in `docs/DOCKER-AGENT-FACTS.md` ("Model per chat") and
held again in the integration test below.

**Evidence**
- Go: `TestListModels*` (list, key only with `keyVar`, key in no output line also on 401,
  redirect to another host refused without contacting it, timeout, oversized, non-JSON, bad input).
- Unit/component: `test/endpoint-models.test.ts`, `test/model-menu.test.tsx` (a chat that has not
  run lists the fake endpoint's models, chooses `endpoint/evilbrain`, the next run request carries
  it; search, mark, refresh, error, ordering without duplicates; "+" creates the chat on the chosen
  model). 231 unit tests pass.
- Integration (`test/integration/models.test.ts`, real helper and docker-agent): the helper lists
  the mock's two models; with a key-checking mock it fails (401) without `keyVar` and lists with
  it, the key in no output; a chat started on `endpoint/mock-model-2` reached the mock with
  `mock-model-2` only. Whole suite: 50 passed.
- Real check, development endpoint: the helper listed 8 models (key not in its output); a
  docker-agent chat with `model: endpoint/evilbrain` was answered by `evilbrain` (a logging proxy
  recorded the request and the answer's `model` field). Linux GUI on Xvfb with the endpoint as
  provider: "+" → "Model for the new chat" listed the 8 models, `endpoint/evilbrain` chosen,
  `dad.log`: `created … model=endpoint/evilbrain`, `turn started … model=endpoint/evilbrain`,
  reply "hi from the second model"; the key is in neither `dad.log` nor `runtime.log`.
- Windows (lab machine, built copy, UI Automation, mock with a key check): the "+" model list
  showed `endpoint/mock-model` and `endpoint/mock-model-2` through the real helper with no error;
  the chat created on `mock-model-2` finished and the mock saw `mock-model-2`; the header menu
  listed it too; the key is in neither `dad.log` nor `runtime.log`; clean shutdown, nothing left.


**Not verified**: window layout on Windows.
- Release: CI green on both systems (integration suite included); `update.json` reports 0.4.1;
  the sandbox-installed copy on Linux and the installed copy on the lab machine updated from
  0.4.0 to 0.4.1 and reached `agents:` (`dad.log`).

### 0.5 roadmap, milestone 2 — Several providers at once (0.4.2)

**What changed**
- Architecture sections 3.4c, 4 and 7 (first commit of the milestone; design change approved by
  the user on 2026-12-03): `settings.json` `providers` + `defaultModel` replace `provider`; one
  `config.yaml` block per custom endpoint; `DAD_KEY_<ID>` key variables.
- `src/runtime/providers.ts`: entry validation, ids (from the label, never a catalog name or
  `environment`, `-2` when taken, fixed once saved), migration of every 0.4 shape (the old field
  is dropped on the next write), add/edit/remove rules (the last provider and the default model's
  provider are not removed), "provider removed" marking.
- `engineSetup` builds `config.yaml` from the list; `.env` lines are set and removed in one
  `write-private` call (`updateKeys`).
- Providers screen (`src/ui/setup/Providers.tsx`, replaces the single-provider form; the first-run
  screen is its add form with a default-model field): list with kind and key state, Edit, Remove
  (asks; removes the key line), Add provider (catalog, custom endpoint with Test, environment),
  Default model menu built from all providers. Every save restarts the running runtimes (asking
  while a turn runs); the dialog stays open.
- Model menu: one group per provider (endpoint lists, the catalog default and docker-agent's list
  for catalog providers, "Other"), the trigger names the provider when it is not the default's.
- `dad-bridge list-models` also takes a typed key on stdin (Test before saving).

**Deviation, recorded here (rule 3):** none from the design. One addition the roadmap left open:
"Test" for a key that is typed but not saved yet needs the key in the helper; it travels on stdin
only (architecture 3.4c), never on a command line or in a log.

**Fact check** (`docs/DOCKER-AGENT-FACTS.md`, "Several providers", **[run]**): two custom
providers plus a catalog key load together; one session switched `local-a/m1` → `local-b/m2` →
(empty: override kept) → `local-a/m-default` with no restart, each request at the right mock, the
key only on `local-a`'s; an `.env` holding only an empty line does not stop the start.

**Evidence**
- Unit/component: migration of all 0.4 shapes (catalog, catalog without key, custom with and
  without key, environment, none/invalid, list wins); invalid entries left out; `engineSetup` with
  zero, one and three custom providers, with and without keys, YAML quoting; id rules (catalog
  name and `environment` refused, duplicates get `-2`); add/edit/remove including the key line
  removed from `.env`; Providers screen (list and key state, Remove → key removal, Add with Test
  using the typed key, default model, first run); grouped menu and trigger text. 258 passed.
- Integration (`test/integration/providers.test.ts`): the switch above against two mocks; whole
  suite 53 passed; `go vet`/`go test` passed.
- Linux GUI (Xvfb, AT-SPI, two mocks): a 0.4 `settings.json` became `providers: [endpoint]`,
  `defaultModel: endpoint/mock-model`, old field gone; "Mock B" added through Add provider (Test:
  "Found 2 models."), `config.yaml` got both blocks; default set to `mock-b/mock-model-2` from the
  Default model menu (two restarts logged); one chat: "first on default" reached mock B as
  `mock-model-2`, "second on endpoint" reached mock A as `mock-model`, "third on mock b" mock B as
  `mock-model`. After restarting the app: both providers, the default and the chat's
  `mock-b/mock-model` were kept.
- Real check (development endpoint as two providers `dev` and `dev-two`, each behind its own
  logging proxy): one chat ran `dev-two/evilbrain` → `dev/evilbrain` → `dev/brain`; each request
  went through the right provider with its key, and the answer's `model` field matched.
- Windows (lab machine, built copy, UI Automation, two key-checking mocks): the 0.4
  `settings.json` of the lab machine's test home (written by 0.4.1) migrated to
  `endpoint/custom/DAD_ENDPOINT_KEY`, default `endpoint/mock-model`, old field gone; "Mock B" with
  a key added in the UI (Test found 2 models); `.env` holds `DAD_ENDPOINT_KEY` and
  `DAD_KEY_MOCK_B` with the right values; one chat ran on `mock-b/mock-model-2` (mock B) and then
  `endpoint/mock-model` (mock A); neither key in `dad.log` or `runtime.log`; clean shutdown.


**Not verified**: window layout on Windows.
- Release: CI green on both systems; `update.json` reports 0.4.2; the sandbox-installed copy on
  Linux and the installed copy on the lab machine updated from 0.4.1 to 0.4.2 and reached
  `agents:`. The Linux copy's `settings.json` (0.4 `provider`, custom) became
  `providers: [endpoint]`, `defaultModel: endpoint/mock-model`, old field gone.

### 0.5 roadmap, milestone 3 — A model for each agent (0.4.3)

**What changed**
- Architecture sections 7 and 8: `settings.json` `agentModels`; the run-model rule (chat's own
  choice, else the agent's model, else `defaultModel`); a new chat stores the picked model or its
  agent's model when it is created.
- `src/runtime/models.ts`: `parseAgentModels`, `agentModel` (null when the provider was removed),
  `newChatModel`, `effectiveModel`. `createSession` and `setAgent` apply it.
- Agents screen: a "Model" menu per agent (grouped list plus "Default"), the note for a team
  ("Applies to the team lead. Its sub-agents keep `model: auto`"), and a note when the agent's
  provider was removed. No restart: the model travels as the run's `model`.
- Chat model menu: "Use for <agent> by default". "+" picker: each agent's model under its name;
  the model choice there starts as "each agent's own".

**Fact check** (`docs/DOCKER-AGENT-FACTS.md`, "Model per agent", **[run]**): with `[[delegate]]` and
`model: endpoint/mock-model-2`, every root request carried `mock-model-2` and every request of the
sub-agent `helper` the default `mock-model`. As the roadmap expected; nothing to change.

**Evidence**
- Unit/component (`test/agent-models.test.tsx`): the rule in all combinations (picked, null,
  agent's, default, environment), removed provider falls back; Agents-screen menu sets the agent's
  model, a new chat with that agent stores it and its first run request carries it, a chat created
  before keeps Default, "Default" clears it; removed-provider note; "Use for assistant by
  default"; "+" shows each agent's model and leaves the choice to the agent. 266 passed.
- Integration (`test/integration/agent-models.test.ts`): the fact above; two agents (`mock`,
  `limited`) with different models in one folder, each chat reached the mock with its agent's
  model. Whole suite 55 passed; `go vet`/`go test` passed.
- Linux GUI (Xvfb, AT-SPI, mock): `assistant` → `local/mock-model-2` from the list, `team` →
  typed `local/typed-for-team` on the Agents screen (team note shown); "+" showed both; a chat with
  each reached the mock with `mock-model-2` and `typed-for-team`; the team chat switched by hand
  to `local/mock-model` (mock saw it). After restarting the app: `agentModels` kept, the "+" list
  showed both models, the assistant chat showed `mock-model-2`, `chats.json` kept the team chat's
  `local/mock-model`.
- Windows (lab machine, built copy, UI Automation, mock): team's model set to
  `local/mock-model-2` on the Agents screen (team note shown); the "+" chat with team was created
  with it and the mock saw `mock-model-2`; after restarting the app `agentModels` and the chat's
  model were kept and the next message reached the mock as `mock-model-2`; clean shutdown. The
  header text could not be read by UI Automation (the button's accessible name is "Model").


**Not verified**: window layout on Windows.

### Planning — compact activity view (milestone 13, 0.6.1), 2026-12-04

Planning only; no production code. The user asked for a Kilo Desktop–style compact view of the
agent's work and approved it as a requirement. Written: `docs/ACTIVITY-VIEW.md` (spec),
milestone 13 in `docs/ROADMAP.md`, architecture section 8 ("Conversation rendering") and the
planned `chatView` setting in section 7, references in `CLAUDE.md`.

**Findings in DAD** (at `11c37dd`): every reasoning block, tool call, notice and delegation is its
own virtual row; open/closed state of tool cards, reasoning and delegations is component state,
lost on virtual remount and on "Reload history" (history item ids `h<n>` replace live ids);
approvals and the step limit are panels outside the timeline; history has no delegation, notice
or elicitation items. docker-agent v1.168.1 runs the tool calls of one model batch in parallel
(`pkg/runtime/toolexec/dispatcher.go` `Process`), every MCP tool has `category: "mcp"`, and
stored messages have `created_at`; there is no duration per tool or turn.

**Kilo Desktop** read at `ed1209e6ad4e96957326ae570c32f13ea4a55094` (source only, not built or
run). Licence: OCVSAL 1.0, source available, not open source, so **no code is copied**; only the
design is used (spec section 3). Taken: three disclosure levels, text-ends-a-group, order-based
keys, last-5 icon stack, live view of the active subgroup only, forward-only current activity,
1600 ms hold / 200 ms collapse, manual state that wins and survives remounts, "Worked for …"
fold. Different on purpose: DAD's own category table from docker-agent tool names and
categories, failures and waiting approvals visible on a collapsed group (Kilo shows none),
inline delegations, approvals in DAD's existing panel.

**Placement**: a new milestone 13 (0.6.1) after milestone 12 (0.6.0): it presents the tools whose
renderers milestones 4, 5, 11 and 12 add, and no approved version number moves. Its release is
not covered by the existing approval.

**Open** (step 1 of the milestone answers them with **[run]**): live `message_id` on every
assistant message; sub-agent messages in team history; meaning of `created_at`; event order of
a parallel batch. Kilo was not run locally, so its live behaviour was read from code and tests,
not observed.
- Release: CI green on both systems; `update.json` reports 0.4.3; the sandbox-installed copy on
  Linux and the installed copy on the lab machine updated from 0.4.2 to 0.4.3 and reached
  `agents:`.

### 0.5 roadmap, milestone 4 — Shared memory for the built-in agents (0.5.0)

**What changed**
- Architecture sections 3.4d, 4, 5 and 7: one memory file `DAD_HOME/memory/memory.db` for every
  folder and window; every runtime start sets `DAD_MEMORY_DB`; the built-in files (`assistant`,
  every member of `team`) have `- type: memory` with `path: ${env.DAD_MEMORY_DB}` and
  `permissions: { allow: [add_memory, update_memory] }` (the user's decision, CLAUDE.md rule 9);
  `delete_memory` still asks. Users' own agents are unchanged.
- `dad-bridge memory` (`bridge/memory.go`): `list` (newest first) and `delete` on the SQLite file,
  values on stdin, under docker-agent's own `memory.lock` (flock / LockFileEx), waiting up to 10 s;
  a missing file is an empty list and is not created.
- Timeline: memory calls are one line ("Remembered: …", "Updated memory: …", "Searched memory: …");
  the `delete_memory` approval card shows the entry's text (looked up through the helper).
- Agents screen: "Memory (N entries)" under the agent list, the entries newest first with
  category and date, Delete per entry (asks), refresh.
- README "Memory": what is remembered, where, how to delete, how a user's own agent can share it.

**Decision recorded here (rule 3):** `dad-bridge memory` must read SQLite, and the Go standard
library has no SQLite. The roadmap names the sub-command but no library, so the smallest change is
the driver family docker-agent itself uses, `modernc.org/sqlite` (pure Go, no cgo, builds for
Windows). docker-agent pins v1.64.0, which needs Go ≥ 1.26; this machine has Go 1.24.4, so the
helper uses v1.40.0 (same on-disk format, `go.mod` now says `go 1.24.0`; `golang.org/x/sys` moved
to v0.36.0). Cost: the helper grows from 6.9 MB to 10.5 MB (Linux), downloaded once per version.

**Wrong fact, found by the Windows CI run (rule 3).** The roadmap's fact check said "two
runtimes adding at the same time lose nothing", and the first integration test checked it with
five `add_memory` calls in one model batch per runtime. On Windows only 4 of 10 entries were
stored. Cause, reproduced on the lab machine (`.work/w50/memrace.mjs`): docker-agent v1.168.1
makes the memory id from `time.Now().UnixNano()` and runs one batch's calls in parallel; with
Windows' 100 ns clock, calls of one batch get the same id and fail with `UNIQUE constraint
failed: memories.id` — inside one runtime, not across runtimes (one add per turn in two runtimes
at once: 50 of 50, twice). The lock keeps the file safe and every failure is a visible tool error,
so the design holds. Smallest change: the integration test now checks the cross-runtime case
(one add per turn, two runtimes in parallel, all kept) and, for a batch, that every call either
stored its entry or returned that error (all five stored on Linux); the fact is corrected in
`docs/DOCKER-AGENT-FACTS.md`; the limit is listed under "Open problems" in the roadmap and in the
README. A fix belongs in docker-agent (a unique id), outside DAD's pin.

**Fact check** (`docs/DOCKER-AGENT-FACTS.md`, "Memory", **[run]**): `path: ${env.DAD_MEMORY_DB}`
created the file at that path; `check-agent` accepts both built-in files and creates no file;
`add_memory` ran without an approval in the default mode and in strict; `delete_memory` asked; an
entry stored in folder A was found by `search_memories` in folder B after restarting both
runtimes; two runtimes adding at the same time kept every entry (one add per turn; see the
batch problem above); `dad-bridge memory` listed and deleted while both runtimes ran.

**Evidence**
- Go (`bridge/memory_test.go`): list newest first (non-ASCII escaped), delete, missing file (empty
  list, nothing created), locked file (waits, then "in use by a running agent", entry kept),
  unknown id, bad input. `go vet` for Linux and Windows.
- Unit/component: `DAD_MEMORY_DB` under `DAD_HOME` also with spaces (`test/memory.test.ts`); the
  built-in files declare the toolset once per agent with that path and allow only add/update;
  `memorySummary` for every tool; compact timeline line; `delete_memory` approval shows the entry;
  memory list newest first, Delete asks and deletes through the helper, helper error shown.
  274 passed.
- Integration (`test/integration/memory.test.ts`): the fact check above, with the real helper and
  docker-agent. Whole suite 57 passed (one run hit `ETXTBSY` because I rebuilt the helper while it
  ran; `agents.test.ts` passed when run again). `go test` passed.
- Linux GUI (Xvfb, AT-SPI, mock, built-in `assistant`): `[[memory]]` in the default mode ran
  `add_memory` with no prompt and the timeline showed "Remembered: favourite editor is Helix
  (preference)"; the Agents screen showed "Memory (1 entry)" with it; Delete (confirmed) logged
  `memory: deleted …` and showed "Memory (0 entries)"; a new chat's `search_memories` returned
  nothing (`null`).
- Real check (development endpoint, the real built-in files, `DAD_MEMORY_DB`): `assistant` in
  "folder A", told "Please remember that my favourite editor is Helix.", called `search_memories`
  and `add_memory` with no approval; the file held "My favourite editor is Helix." (preference).
  After stopping that runtime, `team` in "folder B" was asked "Which editor do I like?", called
  `search_memories` and answered "You like Helix."
- Windows (lab machine, built copy, UI Automation, mock; `DAD_HOME` = `C:\dadwork\w50\dad home
  with spaces`): in "folder A" `[[memory]]` finished with no approval, the timeline row read
  "Remembered: favourite editor is Helix (preference)", the file was created under the home with
  spaces; after restarting the app on "folder B", `[[recall]]`'s tool result held the entry; on the
  Agents screen "Memory (1 entry)" listed it, Delete + confirm removed it ("Memory (0 entries)",
  helper list empty); clean shutdown.

- CI on `master` after the change (run 47229003424): build, bridge tests and the integration suite
  green on Linux and Windows, `memory.test.ts` included.

**Not verified**: window layout on Windows.

### Planning — generative UI in conversations (milestone 14, 0.7.0), 2026-12-04

Planning only; no production code, no dependency added, no agent file changed. The user approved
the product direction: DAD becomes generative UI-first with OpenUI. Written:
`docs/GENERATIVE-UI.md` (spec), milestone 14 in `docs/ROADMAP.md` (after milestone 13, version
0.7.0, release not yet approved), architecture section 8 ("Assistant responses") and the
rendering rule in section 9, `CLAUDE.md` (references, rule 8 exception for registered OpenUI
components, release gate).

**OpenUI** read at `thesysdev/openui` `54e8cac` and npm `@openuidev/lang-core` 1.2.0,
`react-lang` 1.2.0, `react-ui` 0.20.3, `react-headless` 0.20.3 (all MIT), installed only in a
scratch folder with `--ignore-scripts`. Decisive findings: `react-ui` requires `zustand ^4.5.5`
and `react-headless` as peers (ERESOLVE next to DAD's zustand 5.1.0), so the default plan is
`react-lang` + `lang-core` with DAD's own implementations under OpenUI's component names
(option B of the spec), unless step 1 finds a compatible `react-ui`; `lang-core`'s
**postinstall sends install telemetry to PostHog by default** (must be switched off for every
install); there is no official way to mix prose and UI (`stripFences` merges every code fence of
any language into the program), so DAD splits strictly on ```` ```openui-lang ```` fences itself;
no `eval`/`new Function`, devtools only with `NODE_ENV=development`; react-ui's Markdown is
unsanitized, its images and favicons are remote; the full library bundles to 3.3 MB minified and
its generated prompt is ~9 000 tokens.

**docker-agent** (v1.168.1 source): `instruction_file` reads relative files inside the config's
folder and excludes `instruction`; the agents folder loader ignores non-YAML files and
sub-folders; `add_prompt_files` only searches the working folder and home. So generated
instructions ship as `resources/agents/_dad/*.md`, are staged every start, and only the two
built-in user-facing agents reference them.

**Probe** with the development endpoint (`brain`, `evilbrain`; spec section 16): short replies
stayed plain; with the full reference `brain` ignored OpenUI, with a 41-component subset it used
it; errors were positional-argument errors, never unknown components; interfaces cost 2.5–3×
the output tokens; a reasoning model ran out of tokens before writing. One run each: indications,
not results.

**Not done / open**: Kilo-style live behaviour was not observed in a running OpenUI app; nothing
rendered in WebKitGTK or WebView2 yet; zustand 5 with react-ui untested; `zod/mini` acceptance;
form-state labels in `@ToAssistant` events. Note: the other session's commit `fd7604e` picked up
an early skeleton of `docs/GENERATIVE-UI.md`; this planning commit replaces it.

**Decision, 2026-12-04:** the user chose option B for milestone 14: DAD implements the selected
components itself under OpenUI's names and argument order, on `@openuidev/react-lang` and
`lang-core` only; `@openuidev/react-ui` is not used (its `zustand ^4.5.5` peer conflicts with DAD).
- Release: CI green on both systems; `update.json` reports 0.5.0; the sandbox-installed copy on
  Linux and the installed copy on the lab machine updated from 0.4.3 to 0.5.0 and reached
  `agents:` (Linux: `bridge: ready` with the new helper).

**Summary of 0.4.1–0.5.0** (released 2026-12-04): the model menu lists every model of a custom
endpoint (0.4.1); several providers at once with a default model and a Providers screen (0.4.2,
the user-approved settings change, 0.4 settings migrated); a model per agent (0.4.3); one shared
memory for the built-in agents with a list and Delete on the Agents screen (0.5.0). Open problem
carried forward: docker-agent's time-based memory ids collide for several `add_memory` calls in one
batch on Windows (visible tool errors, nothing lost across runtimes). Not verified anywhere in
this roadmap: window layout on Windows.

### Milestone 5 — Todo list of a chat (0.5.1), released 2026-12-04

**Done:** `src/client/todos.ts` (todo part of the old `plans/activity.ts`): one list per agent,
taken only from the `all_todos` / `todos` of tool results or the result meta; calls without a
result count as pending and change nothing; `not_found` ids are named; rejected calls ignored.
`TodoChip` in the chat header ("Todo 1/3", opens the list with each item's state, labelled per
agent in a team). Mock scenarios `[[todo]]` (with pauses between steps) and `[[todobad]]`; the
mock's tool steps accept `delayMs`. README paragraph; facts in `docs/DOCKER-AGENT-FACTS.md` "Todo
list".

**Evidence**
- Unit/component (`test/todos.test.tsx`, 13): every tool shape, pending call, unknown list before a
  result, rejected and `not_found` errors (also partly unknown ids), meta fallback live and history,
  one list per agent, history reload equals live; chip absent without todo calls, opens the list,
  updates on new items, labels per agent in a team. Whole suite 287 passed.
- Integration (`test/integration/todos.test.ts`, real docker-agent): no approval in the default
  mode; live list = list from the reloaded history; only-unknown ids give an error with
  `not_found` and leave the list. CI green on Linux and Windows (run 47232705961).
- Linux GUI (Xvfb, AT-SPI, mock, built-in `assistant`): the chip read "Todo 0/3" and then
  "Todo 1/3" during the turn (sampled every 0.6 s); after restarting the app and reopening the
  chat it read "Todo 1/3" and the list showed completed / in progress / pending and
  "Not found: todo_9".
- Windows (lab machine, built copy, UI Automation): chip 0/3 during and 1/3 after the turn; after
  restarting and reopening, 1/3 with each item's state and "Not found: todo_9". The first run found
  "Not found" split into two text nodes; fixed (one string) and run again.
- Release: CI green; `update.json` reports 0.5.1; the Linux sandbox copy and the lab machine's
  installed copy updated from 0.5.0 to 0.5.1 (`dad.log`).

**Not verified:** window layout on Windows. A `shared: true` todo toolset shows the same list under
each agent that used it (DAD cannot see `shared` in the events).

### Milestone 6 — Agent slash commands (0.5.2 label), done 2026-12-04 (ships in 0.7.0)

**Done:** `src/client/commands.ts` (port of the old `commands.ts`): commands of an agent from
`GET /api/agents/:id`, resolution as upstream `ResolveCommand` without its JavaScript engine —
DAD evaluates `${args}`, `${args[N]}`, `${args.join("…")}`, `${args.length}` itself (JavaScript
semantics, upstream tokenizer), appends the arguments otherwise, sends `agent:` commands as typed
for the server, opens `url:` commands through the link opener (http/https only), and refuses
other `${…}` and `!tool(…)` with the reason. Palette in `Composer.tsx` (`/` lists, arrows, Enter
runs, Tab adds arguments, Esc closes). README paragraph; facts "Slash commands".

**Wrong assumption, found by the Linux GUI check (rule 3):** the first version took the chat's
current agent from the timeline (the agent of the latest root-session item), because an agent
command switches the session's agent for later turns. After restarting the app the palette still
showed the helper's commands, but the chat ran on the root agent again. Cause, reproduced with a
runtime restart on the same session database: docker-agent keeps the switched agent in memory
only; the stored session has no field for it. Change: DAD remembers a switch per chat together
with the runtime instance it was sent to (the api object, replaced on every restart); the
history-based guess is gone. Facts, README and the integration test say so.

**Evidence**
- Unit/component (`test/commands.test.tsx`, 16): agent lookup, plain/appended, every supported
  `${args…}` form (quoted arguments, missing index → `undefined`, upstream's no-space rule),
  agent switch, url (escaped session id, non-http refused), unsupported JS and `!tool`, not a
  command, tokenizer, palette prefix; palette lists, arrows + Enter, Tab + arguments, Esc, refusal
  message, url opens and sends nothing, switch → helper's commands, new runtime → root's again.
  Whole suite 303 passed.
- Integration (`test/integration/commands.test.ts`, real docker-agent): the facts above; DAD's
  resolution reaches the mock; `/review the diff` reaches the helper (system prompt) as
  `[[hello]] Review this: the diff`; the switch lasts for the next turn and is gone after a
  runtime restart.
- Linux GUI (Xvfb, AT-SPI, mock, global `cmd` agent): `/` showed the palette; `/re` + Tab +
  "the diff" + Enter was answered by `helper`; after a restart the palette listed `/review`, after
  `/ask-helper` it listed `/only-helper`; `/js` showed the refusal and sent nothing.
- Windows (lab machine, built copy, UI Automation, project agent file in "folder C", "Use them"):
  palette listed `/fix` and `/review`; `/fix 7 "a b.go"` reached the mock as `Fix issue 7 in a
  b.go.`; `/review the diff` reached the helper; the palette then listed `/only-helper`. The first
  run hit a UI Automation error setting the box right after a turn (driver timing); with a pause
  and retry it passed.
- CI (last run before CI was limited to release tags): green on Linux and Windows for 46a81ed,
  after the memory test fix below.
- Fixed in passing: Windows CI lost one of ten parallel cross-runtime `add_memory` calls to
  docker-agent's time-based ids (milestone 4's open problem, now seen across runtimes too); the
  integration test checks that each add either stored or returned the visible UNIQUE error.

**Not verified:** window layout on Windows.

### Milestone 7 — Chat actions (0.5.3 label), done 2026-12-04 (ships in 0.7.0)

**Done.** Regenerate title (new `dad-bridge title` sub-command running `docker-agent debug title`
with the folder runtime's binary, folders, `.env` and variables, no shell, 60 s limit, `.env`
values redacted; the title is stored with `PATCH /title`), Edit and run again (branch before the
message, edited text sent at once), Clear (new chat with the same folder, agent, model and
permission mode), Add without running (`POST /messages`), Delete several chats (sidebar
selection, one confirmation, `POST /sessions/batch/delete`; chats with a running turn are skipped
and named in a toast), favourites and tags in `chats.json` with a favourites filter and `#tag` in
the search. `bridge/debugrun.go` holds the engine fields and the runner for the later one-shot
sub-commands (doctor, toolsets, skills). Architecture 3.4e, the `chats.json` format, facts
("Chat actions") and README updated.

**Problem found in the GUI check.** On Linux with the AT-SPI driver attached, submitting an inline
sidebar form (the new tags form, and the existing rename form too) froze the page and WebKitGTK's
web process later aborted (core dump, SIGABRT). It did not happen without the accessibility bridge
(`NO_AT_BRIDGE=1`), and the title was saved before the freeze, so the hang came from removing the
focused input while AT-SPI tracked it. Change: both forms move focus off the input before React
removes it (`blurActive()` in `ProjectTree.tsx`); with that, rename and tags work with the driver
attached. Not seen on Windows (WebView2).

**Evidence**
- Go (`bridge/title_test.go` with the test binary as a fake engine): argument order, `--` before
  the file and a text starting with `--`, failure stderr redacted and without colour codes, no key
  in stdout, time limit, bad input; `go vet` for Linux and Windows.
- Unit/component (`test/chat-actions.test.tsx`, 16): tag cleaning, `#tag`/favourite search;
  store actions with a fake API (append; refused during a turn; batch delete with a running chat
  skipped and a refused id kept; clear copies agent, model and permission mode; edit and run;
  regenerate gives the last three user messages, the staged agent file and the chat's model to
  the helper and is refused during a turn; favourite and tags written); the buttons of the message,
  composer, header and sidebar. Whole suite 319 passed, typecheck clean.
- Integration (`test/integration/chat-actions.test.ts`, real docker-agent and helper): title via
  the helper with another model and a text starting with `-`; PATCH title; bad agent file →
  docker-agent's error; added message seen by the next run; 409 during a turn; batch delete.
  Whole integration suite 64 passed.
- Linux GUI (Xvfb, AT-SPI, mock): regenerate replaced the title; Add without running showed the
  note in the history; Edit made "(fork 1)" with the edited text and ran it; Clear opened an empty
  chat with the same agent and model; star, tags (`#rust #lifetimes` on its own line), `#rust`
  search (1 of 3), favourites filter; Delete 2 chats with one turn running → "Deleted 1 chat",
  the running one named; favourite still marked after a restart.
- Windows (lab machine, built copy, UI Automation): rename then Regenerate title → "Mock title
  hello" again (the mock got a second title request; the script's own request counter failed on
  PowerShell 5.1's JSON parsing, the mock log shows it); favourite; Delete 2 chats with one turn
  running → "deleted 1 chats, skipped 1 with a running turn", skipped chat still listed; after a
  restart the favourite is kept, the deleted chat is gone and the favourites filter hides the rest.

**Not verified:** window layout on Windows.

### Milestone 8 — Usage and activity panel (0.5.4 label), done 2026-12-04 (ships in 0.7.0)

**Done.** An **Activity** button in the chat header opens a side panel with four tabs, ported in
part from the old Inspector: **Usage** (responses, tokens and cost per agent and per model from
the stored session, read again after every turn; context fill per session from the latest live
`token_usage`), **Agents** (delegation tree of the latest turn, who works now, who waits for
approval or input; the agents that answered in the chat), **Queue** (steered and queued
messages, waiting approvals and questions), **Events** (the latest turn's raw events, filter,
redacted detail, Copy). Fact check first (facts "Usage of a chat"): every stored response carries
agent, answering model and usage; the session's counters are a snapshot, not a sum; an unpriced
model reports $0 and an unknown limit 0. The mock model got a `rate-limited` model (429) for the
fallback check.

**Changes beyond the panel.** (1) The raw event log of a turn was dropped when the turn ended
(review U16); it is now kept for the latest turn and dropped when the next one starts, so the
Events tab works after a failed turn (the U16 test was changed to say so). (2) The header showed
`$0.0000` for an unpriced model while the panel said unknown; the header now uses the reducer's
"cost known" rule too (test written first, failed before the fix). (3) In a narrow window (the
Windows lab window is about 540 px) the panel squeezed the chat column to nothing; below 1024 px
it now opens over the chat, and the chat column clips its overflow.

**Evidence**
- Unit/component (`test/usage.test.tsx`, 11): sums per agent and model for a team with a sub-agent
  and a fallback model, responses without usage, cost only where reported, one agent on two
  models, empty input, context fill with limit 0; each tab (usage rows, unknown cost, context per
  session; tree, working and waiting markers; queue; events filter and redaction of an `api_key`
  field); panel tabs and close; header cost. Whole suite 330 passed, typecheck clean.
- Integration (`test/integration/usage.test.ts`, real docker-agent): the facts above; DAD's sums
  give root ×2 on `endpoint/mock-model` (fallback) and helper ×1 on `endpoint/mock-model-2`.
  Whole integration suite 65 passed.
- Linux GUI (Xvfb, AT-SPI, mock, project agent `usage`): `[[delegate]] go` with approvals; Usage
  showed 3 responses, 308 in · 13 out, cost unknown, root and helper rows with their models,
  context 106 and 108 with limit unknown; Agents showed root → helper; Events listed 53 events
  including `model_fallback`. At 760 px the panel opened over the chat.
- Windows (lab machine, built copy, UI Automation, folder agents "Use them"): the team turn
  finished; the panel showed the root and helper rows with their models, cost unknown and the
  helper's context; screenshot shows "root 2 responses" (the UIA text match failed only because
  the text is part of a longer node). The first run failed to type into the message box (the
  known UIA timing error); with the retrying setter it passed.

**Not verified:** window layout on Windows beyond the screenshot.

## 0.5 milestone 9 — Logs and doctor (2026-12-04, ships in 0.7.0)

**Done.** A "Logs and doctor" dialog, opened from About ("Logs and doctor…", `dad.log` first) and
from each folder's menu (that folder's runtime log). **Logs**: the last 500 lines of `dad.log` or of
a folder's `runtime.log`, redacted with the diagnostics redaction, an "Only problems" filter (slog
and JSON levels WARN/ERROR, error words, panics; colour codes removed), Copy, the file path, and a
note that docker-agent runs without `--debug`. **Doctor**: a new `dad-bridge doctor` (architecture
3.4f) runs `docker-agent doctor` with the runtime's folders and `DAD_HOME/.env`, plus the folder
default agent as staged, with a 60 s limit; exit 1 ("issues") is a result, not an error. Facts
checked first (facts "Doctor").

**Changes beyond the milestone.** `engineRun()` now builds the engine fields for both `title` and
`doctor`; `appLogPath` moved to the dialog module (About imports it). The dialog first overflowed
on long doctor lines (fixed with `min-w-0`), and About first opened the focused folder's runtime
log instead of `dad.log` (fixed: About opens `dad.log`; component test added).

**Evidence**
- Go (`bridge/doctor_test.go`): arguments with and without a file, issues (exit 1) as a result,
  failure output redacted, no key value in output, time limit, bad input. `go test` passed; `go vet`
  for Windows clean.
- Unit/component (`test/logs-doctor.test.tsx`, 7): a key in a log line is redacted, problems
  filter, last n lines, Logs tab (runtime log, --debug note, filter), Logs from About (dad.log,
  redacted, path), Doctor tab (folder, staged agent file, status, report) and its issue and helper
  failure states. Whole suite 337 passed, typecheck clean.
- Integration (`test/integration/doctor.test.ts`, real docker-agent): a key from the env file is
  found and its value never printed; a missing key gives exit 1 with the issue. Whole integration
  suite 67 passed.
- Linux GUI (Xvfb, AT-SPI): About → Logs and doctor showed dad.log lines; a folder's runtime log
  with the note; Doctor ran and showed the report and "No issues found."
- Windows (lab machine, built copy in `C:\dadwork\w55\app dir`, a path with a space): About showed
  the path `C:\dadwork\w55\app dir\dad.log` and its lines (screenshot); the runtime log showed
  docker-agent's start lines (screenshot); Doctor finished with no issues, "openai found … env-file"
  in the report, the key value absent (UIA). The UIA text reads of the log contents returned false
  because the text is inside one long node; screenshots confirm them.

**Not verified:** window layout on Windows beyond the screenshots.

## 0.5 milestone 10 — File browser and diff viewer (2026-12-04, ships in 0.7.0)

**Done.** A read-only "Files and changes" dialog per workspace folder (folder menu; a file in the
header's changed-files list opens it on that file's diff). **Files**: a lazy tree; dot names and
what git ignores are hidden until "Hidden and ignored" is ticked; previews of text (1 MB,
highlighted up to 256 KB, CRLF shown), Markdown (the reply renderer, Rendered/Source) and images
(10 MB, `data:` URL); binary and too-large files are said so. **Open in editor** (asks first) and
**Reveal**. **Changes**: the `git status` list and the diff of one file with line numbers, binary
files and the 1 MB cut said so. `dad-bridge git` got the queries `diff` (path, rename, untracked;
literal pathspecs; the repository's configuration never runs) and `ignored` (architecture 3.4b).

**Changes beyond the milestone.** (1) `dad-bridge open` accepted only agent files and agents/log
folders, so the folder menu's existing "Reveal folder" failed for an ordinary workspace folder.
`open` now takes `{"path","root"}` for anything inside a workspace folder (architecture 3.4a2):
symbolic links resolved and kept inside the root, folders opened, files opened unless their type
runs code (list in `bridge/open.go`) or they are executable on Linux. "Reveal folder" uses it.
(2) `parseStatus` keeps a rename's old path (the m4 test expectation was updated for it).

**Evidence**
- Go: `TestGitDiff` (staged and unstaged, CRLF kept, a name with a space, binary, rename,
  untracked, a glob taken literally, from a subfolder), `TestGitDiffRefusesPathsOutside` (`..`,
  `\..\`, absolute, drive letter, empty, bad oldPath, untracked with oldPath, a path on another
  query), `TestGitDiffRunsNothingFromTheRepository` (fsmonitor, external diff, textconv, filter
  clean/process: no marker written), `TestGitDiffWithoutACommit`, `TestGitIgnored`,
  `TestGitDiffIsLimited` (1 MB, `truncated`), `TestOpenWorkspacePaths` (inside, sibling with a
  longer name, `.EXE`, `.sh`, `.desktop`, executable bit, a link out of the root, unclean, relative;
  through stdin). `go test` passed; `go vet` for Windows clean.
- Unit (`test/files.test.ts`, 8): path handling on Linux (sibling prefix, case, backslash in a
  name, `..`) and Windows (drive letter and case, both separators, spaces, another drive), hidden
  and ignored, order, preview kinds, binary sniffing, CRLF, the diff parser, renames in status.
  Component (`test/files-dialog.test.tsx`, 3). Whole suite 348 passed, typecheck clean;
  integration suite 67 passed.
- Linux GUI (Xvfb, AT-SPI, repository in `my proj`): tree without `.git`, `.gitignore`,
  `node_modules`, `run.log` until ticked; `src/a b.txt` shown with "23 B · CRLF"; README rendered;
  PNG shown; binary file said so; Changes: the CRLF file's diff with line numbers, the rename
  (`old.txt → new.txt`), the untracked file as one added line; from a chat header "3 files
  changed" → a file → the dialog on its diff. (The AT-SPI extents of the list rows are wrong under
  WebKitGTK, so those rows were clicked by screen position.)
- Windows (lab machine, built copy, git 2.56, folder `C:\dadwork\w55\my proj`): tree with `src`
  and `README.md`, `.git` and `node_modules` hidden; `src\a b.txt` previewed with "CRLF"
  (screenshot); Reveal opened Explorer on `my proj\src` (log line and Shell window found);
  Changes listed `src/a b.txt` and showed its diff with line numbers and "modified · CRLF"
  (screenshot).

**Not verified:** "Open in editor" with a real program on either system (the check in the helper
is unit-tested; starting an editor was left out); layout on Windows beyond the screenshots.

## 0.5 milestone 11 — MCP servers (2026-12-04, ships in 0.7.0)

**Done.** A section "MCP servers" under each agent on the Agents screen: the servers of the
resolved file (local command, remote address, catalog ref; names of env variables and headers,
never their values), **Show tools** (starts them through the new `dad-bridge toolsets`, which runs
`docker-agent debug toolsets --json`; tools grouped by the `<name>_` prefix, read-only and
destructive badges), sign-in state and **Sign in**/**Sign out** for remote servers through the new
`dad-bridge oauth` (list without any token text, remove, login), **Restart servers** (the runtime;
docker-agent has no restart of one server), and **Add a server**: the form inserts a block-style
toolset into the agent file as text (comments and CRLF kept, flow style refused), saves it through
the screen's check-then-replace path and restarts. A secret goes to `DAD_HOME/.env` through
`write-private`; the YAML refers to `${NAME}` (env of a local server, `Authorization: Bearer` of a
remote one). Built-in agents say to customize first. Architecture 3.4g and section 8; facts
"MCP servers".

**Problems found.** (1) Listing sign-ins opens the system keyring. On the private test D-Bus,
`debug oauth list` started kwalletd, whose dialog appeared on the test display and caught typed
text. Only that process (on the private bus) was stopped. DAD now lists sign-ins only when the
user asks ("Show tools and sign-ins", after sign-in/out), never when the screen opens; the
integration test runs the helper without a session bus. (2) The `tools:` filter takes prefixed
names (`["echo"]` on a toolset named `filt` keeps nothing); the form writes the prefix.
(3) `AgentsScreen` save was split into `saveText(next, reason)` so the panel reuses the
check-write-restart-rollback path.

**Evidence**
- Go (`bridge/mcp_test.go`): argument order with `--`, failure text redacted, time limit, list
  drops the token, remove refuses non-http and "-", login argument checks. `go test` passed,
  `go vet` for Windows clean.
- Unit (`test/mcp.test.ts`, 8; `test/mcp-panel.test.tsx`, 3). Whole suite 359 passed, typecheck
  clean. Integration (real docker-agent, fixture MCP server): toolsets lists `fixture_*` without
  the secret; the resolved config names the env variables; a chat calls `fixture_write_note` only
  after approval; `oauth list` gives `[]` and remove of an unknown address succeeds. Suite 70
  passed.
- Linux GUI (Xvfb, AT-SPI): customized the built-in assistant, added server `fixture` (node and
  the bundled fixture, secret `FIXTURE_TOKEN`), restart, Show tools listed the 4 tools with
  read-only badges, a chat with the approval and "note stored: from DAD"; the secret is in neither
  `dad.log` nor `runtime.log`, the YAML has `${FIXTURE_TOKEN}`, `.env` has the value.
- Windows (lab machine, built copy, server path with a space): customized, added, restarted;
  the YAML names the secret without its value; tools listed (4); approval asked, turn finished,
  note written (screenshot); the secret absent from both logs.

**Not verified:** sign-in with a real OAuth server (needs an account at a hosted MCP server);
layout on Windows beyond the screenshots.

## 0.5 milestone 12 — Skills (2026-12-04, ships in 0.7.0)

**Done.** A section "Skills" under each agent on the Agents screen: which team member uses which
skills (the resolved config's `skills` field: local, remote addresses, name filters, inline
skills), **Show skills** through the new `dad-bridge skills` (`docker-agent debug skills --json`,
run in the chat folder), a skill's SKILL.md with its frontmatter split as docker-agent does
(unknown keys shown) and its body through the sanitized Markdown renderer, **Edit** for a local
SKILL.md (line ends kept, written through a temporary file and a rename, then listed again with a
toast saying how docker-agent reads it), **New skill** in the folder's `.agents/skills`,
`~/.agents/skills` or a local folder a listed skill lives in, and the `read_skill`,
`read_skill_file` and `run_skill` calls of the folder's open chats. Remote skills (in the engine
cache) and inline skills are shown, not edited. Architecture 3.4g, sections 4 and 8; facts
"Skills"; README.

**Decision.** The roadmap says "New skill only inside a skill folder the runtime reported". With no
skill yet there is no reported folder, so DAD also offers the two standard folders docker-agent
always searches for the chat folder (`<folder>/.agents/skills`, `~/.agents/skills`, from the
source and checked with the real binary). Names are limited to letters, digits, `.`, `-`, `_` (no
leading dot: docker-agent skips hidden folders; Windows device names refused).

**Evidence**
- Go: `TestSkillsArgs` (argument order, relative file refused); the toolsets tests run through the
  shared code. `go test` passed, `go vet` for Windows clean.
- Unit (`test/skills.test.ts`, 9): frontmatter (order, quotes, `: ` in values, indented lines,
  unknown keys, CRLF, missing end), the `skills` field forms, editable paths on Linux (project,
  parent, home flat/recursive, hidden, `..`, sibling prefix, cache, inline) and Windows (case,
  either separator, spaces, another drive), name checks, the new file read back, skill tool calls
  in chats. Component (`test/skills-panel.test.tsx`, 4): list, frontmatter and Markdown, remote
  read-only, edit keeps CRLF, create in the project folder, a taken name, an agent without skills.
  Whole suite 372 passed, typecheck clean. Integration (`test/integration/skills.test.ts`, real
  docker-agent, HOME and USERPROFILE in the test folder): no skill, then a CRLF SKILL.md is listed
  with its path (scope "project"), and a chat's `read_skill` returns its body without a runtime
  restart. Suite 71 passed.
- Linux GUI (Xvfb, AT-SPI, HOME set to a test folder): "deploy" listed as "this folder", its
  frontmatter (with `x-owner`) and Markdown shown; edited and saved (bytes checked: CRLF kept;
  toast "docker-agent reads it as deploy"); "it-notes" created through the form and shown; a chat
  with the agent called `read_skill` and finished; "Used in open chats: it-notes read … done".
- Windows (lab machine, built copy, USERPROFILE set to a test folder, folder `folder S`, skill
  folder `my deploy` with a CRLF SKILL.md): listed (1), shown, edited (new text, CRLF only),
  listed again, new skill created and listed (2), a chat read it and finished, the use listed
  (UIA), screenshots.

**Not verified:** a remote skill source (needs a published skills repository) and `run_skill`
(fork) with a real model; layout on Windows (the lab window is small; screenshots only).

## 0.5 milestone 13 — Compact activity view (2026-12-04, ships in 0.7.0)

**Done.** The conversation shows the agent's work compactly by default (`docs/ACTIVITY-VIEW.md`):
`projectActivity()` in `src/client/activity.ts` turns the timeline items into rows. Consecutive
reasoning, tool calls, delegations and info notices of one session and agent become a group, with
subgroups per kind of work and then the single calls, which open to the existing tool card. While
a step runs, the label says what happens now. A finished group holds its last label for 1600 ms and
then folds. Failed calls and waiting approvals stay visible. Delegations project their child items
inside them. Groups or calls the user opens or closes stay that way (`src/stores/activity-view.ts`,
per chat, dropped when the chat leaves the window). The header's **View** menu holds Compact or
Detailed, "Collapse finished activity" and "Fold finished turns" ("Worked for 1m 19s"), saved as
`chatView` in `settings.json`. Detailed mode is the old timeline, unchanged. README "Compact and
detailed view"; architecture section 8; facts "Activity view".

**Design change (facts).** docker-agent reports a failing shell command with `is_error` false and
the text "Error executing command: exit status N" (or a timeout or cancel notice). A group would
therefore never show "1 failed" for a failed command. The view counts such a result as failed
(`shellFailed`, spec section 6). Its badge says "failed", not "done". This was found in the GUI
check; a test came first. Also from the facts: `transfer_task` runs without approval. An unknown
tool name gives only a response event, shown as a tool with status error.

**Scenario.** `[[activity]]` has 21 model steps (18 for the root agent, 3 for `helper`) and 20
tool calls instead of the roadmap's "about 40" steps. It still has every element the roadmap
lists:
- reasoning;
- `read_file` ×8, search, list, edit and write;
- a passing and a failing shell command;
- a parallel batch of 3;
- an unknown tool;
- `transfer_task` to a sub-agent that reads two files;
- text between steps and a final answer.

**Measurements** (Linux, Xvfb 1280×860, mock model, "Allow everything", a fresh chat per run,
probe `DAD_PERF=1` in `src/ui/perf.ts`, logged 3 s after the turn ends; frames are counted while
the turn runs):

| Mode | Rows | Rows rendered | DOM elements | Height | Longest frame | Frames > 50 ms |
|---|---|---|---|---|---|---|
| Detailed (3 runs) | 27 | 14 | 305 | 1888 px | 92 / 51 / 49 ms | 2 / 1 / 0 |
| Compact (2 runs) | 11 | 11 | 244 | 593 px (one screen) | 26 / 47 ms | 0 / 0 |
| Compact, fold on | 3 | 3 | 48 | 589 px | 35 ms | 0 |

- Height: the virtualizer's total size; rows it has not rendered count at the 80 px estimate.
- Compact uses 59 % fewer rows, 20 % fewer DOM elements and less than a third of the height.
- The DOM count is close in both modes because the virtualizer renders only about 14 rows. In
  detailed mode the rest of the turn is off screen, while compact shows the whole turn.
- Frame times are noisy on Xvfb (software rendering). Neither mode had more than 2 frames over
  50 ms in a run of about 340 frames.
- The first run, with four manual approvals in the default mode, logged compact 11 rows, 244 DOM
  elements, longest frame 93 ms and 4 frames over 50 ms over 5056 frames. The longer frames
  happened while the approval panel opened and closed.
- `projectActivity` on 5 000 tool items takes a median of 2.45 ms over 20 runs (test 24).

Scrolling (25):
- In a compact chat with three earlier turns (33 rows), a fourth turn was sent and the view was
  scrolled to the top while it streamed.
- Screenshots 0.5 s, 2 s and 7 s later have identical pixels in the conversation area (ImageMagick
  `compare -metric AE` = 0): no jump.
- "Jump to latest" then showed the new turn's end.

**Evidence**
- Unit and component tests:
  - `test/activity.test.ts` (68): classification, projection cases 1–13, 17–19, 23, 24 and 27,
    labels, and the fold.
  - `test/activity-view.test.tsx` (8): 14–16, 20–22, 28, and the "failed" member line.
  - `test/settings.test.ts`: `chatView` defaults and fallbacks; a 0.6.0 `settings.json` loads.
  - Whole suite 449 passed; typecheck clean.
- Integration tests, `test/integration/activity.test.ts` (real docker-agent, 5):
  - The facts.
  - Approvals in the default mode are asked for `edit_file`, `write_file` and both `shell` calls.
  - Compact rows: 27 items become 11 rows, every item exactly once. The failed shell is counted.
    After a history reload the root groups have the same keys and the tool keys agree.
  - Export contains every call.
  - Search, Branch from here and usage read the stored session and the user item, which the rows
    hand on unchanged.
  - Integration suite 75 passed; Go tests passed.
- Linux GUI (Xvfb, AT-SPI, mock, worker agent with a `helper` sub-agent):
  - Screenshots: a live group during an approval ("10 tools used", then the `edit_file` card and
    the approval panel); the four approvals answered from the panel; the settled turn ("10 tools
    used", "4 tools used · 1 failed", "5 tools used · 1 failed", the delegation); the failed group
    opened down to the `exit 3` card; the delegation opened with "Read 2 files"; the folded turn;
    Detailed mode.
  - `chatView` was saved and still in effect after a restart.
  - Repeat runs show "2 failed" because `edit_file` finds f1.txt already changed. That is a real
    tool error and is shown as one.
- Windows (lab machine, built copy, folder `folder A`, USERPROFILE set to a test folder):
  - `[[activity]]` in the default mode: first group shown, 4 approvals answered from the panel,
    turn finished, f1.txt edited.
  - "4 tools used · 1 failed" shown; opened, the call line reads "shell exit 3, failed".
  - "Delegated to helper (3 items) completed".
  - Reload history: both groups and the opened call kept.
  - View → Detailed saved (`chatView.mode` detailed) and in effect after a restart.
  - Screenshots taken.
  - Through UIA the View menu opens only with ExpandCollapse, and its items react only to a real
    mouse click; UIA Invoke and keys do not select them. The script clicks at the item's bounding
    rectangle.

**Not verified:**
- The layout on Windows: the lab window is partly off screen; screenshots only.
- Reduced motion in a real webview; it is checked only through the classes in a jsdom test.
- Frame times on real hardware.

## 0.5 milestone 14 — Generative UI in conversations (2026-12-04, ships in 0.7.0)

**Done.** Replies of the built-in agents can contain ```` ```openui-lang ```` blocks, which DAD
renders with its own registered OpenUI components inside the normal conversation
(`docs/GENERATIVE-UI.md`):
- `src/client/openui-split.ts` splits a reply into Markdown and blocks; `src/openui/` holds the
  registry, the components (SVG charts, form fields) and the block renderer with its Source
  toggle, limits, error notes and plain mode.
- Actions: `@ToAssistant` sends one user message with the form's values (labels, not field
  names) to the block's own chat; a double click sends once and the block shows "Sent". An older
  reply, or one loaded from history, puts the text into the composer instead. `@OpenUrl` goes
  through DAD's link check. Form values and "Sent" live in `src/stores/openui-state.ts`, per
  chat, until the chat leaves the window.
- Search and export use the block's text projection; the export adds the original fence inside
  `<details>`. A text row with an action block is never folded away.
- Instructions: `resources/agents/_dad/openui-lang.md` is generated from the registry
  (`npm run gen:openui`; a stale file fails `npm test`), `presentation.md` holds the policy. The
  built-in YAML files load them with `instruction_file`. Settings `genUi`: View → "Interfaces:
  Rich/Plain", and the Agents screen switch "Built-in agents use generated interfaces", which
  stages the plain policy instead and restarts the runtimes (asking first while a turn runs).
- The release bundle has OpenUI's telemetry module replaced by a stub; the build fails if
  PostHog, a `phc_` key or devtools code appear in it.

**Deviation (recorded in GENERATIVE-UI section 8).** The generated reference is written without
OpenUI's `inlineMode`, because DAD frames blocks itself with the fence; the inline-mode text
told the model to answer without fences.

**Bug found in the GUI check and fixed** (`46c7dc6`): after View → Plain and back to Rich the
form lost its values ("Sent" was kept). The block read the stored values only on its first
mount; the renderer it re-creates after Plain got the old ones. A test of the same tree with only
`plain` changing failed first; the block now reads them again whenever the renderer is created.

**Measurements (40)** (Linux, WebKitGTK on Xvfb, release bundle):
- Bundle `main.js` 1 036 123 → 1 404 094 bytes (+367 971); `resources.neu` 1 100 616 →
  1 490 097 bytes (+389 481). `resources.neu` contains the `_dad/` texts, no PostHog host, no
  `phc_` key, and the unchanged CSP.
- Prompt: `openui-lang.md` + `presentation.md` = 15 946 characters, about 3 987 tokens
  (chars/4; budget 4 000).
- Opening a chat of 200 replies (100 Markdown, 100 with a table and a chart), a fresh app run per
  case, `DAD_PERF=1`:

  | Case | Paint | DOM elements | Webview RSS before → after open → after scrolling |
  |---|---|---|---|
  | Rich | 334 ms | 1 071 | 255 → 345 → 462 MB |
  | Plain (View → Plain) | 321 ms | 276 | 255 → 320 → 388 MB |
  | Blocks as code fences | 307 ms | 691 | 257 → 326 → 393 MB |

- Scrolling to the top and back (longest frame, frames over 50 ms): Rich 57 ms / 1, then
  38 ms / 0; Plain 41 ms / 0, then 32 ms / 0; code 38 ms / 0, then 31 ms / 0.
- Streaming the large table and chart (`[[uibig]]`, in view): Rich longest frame 89 ms with 3
  frames over 50 ms, a second run 121 ms with 2, DOM 2 101–3 707, RSS 462–465 MB; Plain 36 ms
  with 0, DOM 271, 380 MB; as code 72 ms / 2 and 71 ms / 2.
- Frame times on Xvfb use software rendering and are noisy; rich blocks cost a few long frames
  while a big block streams, none of them over 125 ms.

**Real models (26).** `.work/m14/real/real.test.ts`; raw replies and `summary.json` in
`.work/m14/real/out/`. The endpoint offers only `brain` and `evilbrain` (plus `-direct` and
`-long` variants of the same two), so no third family was tried. Each prompt went straight to the
chat-completions API with the three instruction files of the built-in assistant, joined as
docker-agent joins them, as the system prompt; no tools were offered.

| | brain | evilbrain |
|---|---|---|
| Replies with a block, of the 9 that should have one | 7 | 7 |
| Blocks / blocks without any error | 8 / 6 | 7 / 3 |
| Blocks that render (root present) | 8 / 8 | 7 / 7 |
| Unknown components | 0 | 0 |
| Prop errors (dropped props or args) | 5 in 2 blocks | 28 in 4 blocks |
| "Thanks" answered in plain Markdown | yes | yes |
| Latency median (min–max) | 59.9 s (4.8–92.0) | 18.1 s (2.2–45.0) |
| Output tokens median | 2 158 | 535 |

- The errors are positional arguments in the wrong place (`Card` given a direction as its
  variant, extra `TextContent` arguments, `KeyValue` given loose items), a `Finding` severity
  "warning" (allowed: info … critical) and `Col` types. The renderer drops those props and shows
  the rest, so every block rendered.
- Replies without a block where one was expected: brain answered "what changed" as a Markdown
  list and "repository review" with a tool call it could not make (no tools here); evilbrain
  started a tool call for "architecture" and sent an empty reply for "options". Through
  docker-agent with tools these prompts would behave differently; not measured.

**Evidence**
- Unit and component tests (`npm test`): 518 passed, 84 skipped (the integration files without
  their environment); typecheck clean. OpenUI files: `openui-split`, `openui-components`,
  `openui-renderer`, `openui-actions`, `openui-instructions`, `openui-conversation`,
  `openui-security` (acceptance numbers 1–25, 28–30, 32, 35, 36 as listed in the roadmap).
- Integration tests with the real docker-agent: `test/integration/openui.test.ts` (19, 31, the
  form message reaching the mock, 33, 34, the instruction-file facts). Full suite: 21 files, 84 tests passed.
- Go tests passed.
- Linux GUI (Xvfb, AT-SPI, mock), screenshots in `.work/m14/`: ordinary Markdown, a technical
  report, a dashboard with metrics, a table and a chart, an approval waiting before a block (31),
  text + table + form with the compact activity row, an invalid form with field errors, the form
  sent once ("Sent"), broken blocks with the error list, Plain mode, form values kept after Plain
  → Rich and "Reload history" (after the fix), the Agents screen switch off (toast "Runtimes
  restarted", staged `openui-lang.md` empty, `presentation.md` the 59-byte plain policy) and on
  again (14 639 and 1 417 bytes), the restart question while a `[[slow]]` turn ran (Cancel left
  the setting on).
- Network (28 GUI part): the app ran under `strace -f -e connect,sendto` for the GUI session;
  872 lines, every IP connect to 127.0.0.1 (mock, helper, runtime, Neutralino), the rest unix
  sockets; no IPv6, no DNS.
- Network off (27): app and mock in `unshare -n` with only `lo` up (no route); the `[[uireply]]`
  dashboard, table and chart rendered.
- Windows (38, 39; lab machine, built copy, Node removed from the app's `PATH`): the dashboard
  (table, chart visible in the screenshot) and the `[[openui]]` reply after an approval; the form
  filled through UIA and "Create job" sent "Create the backup job / - Job name: winjob" as the
  next user message, the block showed "Sent"; View → Plain saved `genUi.render` plain and showed
  the table as text, Rich again restored it; the instructions switch restarted the runtime and
  staged the plain policy, then the full files again. The chart's labels are SVG text that UIA
  does not expose, so the chart was checked on the screenshot.

**Not verified:**
- The layout on Windows (screenshots only).
- Real models through docker-agent with tools (the check above calls the API directly).
- Frame times on real hardware.

**Release 0.7.0** (the only release after 0.5.1; milestones 6–14 ship in it):
- `npm run release -- 0.7.0` tagged `v0.7.0`; the workflow built and published the assets, and
  `update.json` reports 0.7.0.
- The workflow's integration tests failed on both systems. They had not run in CI since the
  tag-only rule, and the publish job does not wait for them:
  - Linux, `activity.test.ts`: the test asserted that all `tool_call` events of a parallel batch come
    before any response. On the runner a response came earlier. The order depends on timing and DAD
    does not rely on it; the test now checks the batch's three calls and three responses, and the
    facts in `DOCKER-AGENT-FACTS.md` and `ACTIVITY-VIEW.md` are corrected.
  - Windows, `skills.test.ts`: the skill was classed "other" instead of "project". The platform
    helpers read Neutralino's `NL_OS`, which plain Node lacks, so the test handled Windows paths
    with Linux rules. The app always has `NL_OS`; the harness now sets it from the platform.
  - Both fixes change tests and docs only, so the published build is unchanged. An on-demand run of
    the same workflow on `master` then passed on both systems (run 47264448657: both test jobs and
    the build).
- Self-update: the Linux sandbox copy (`.work/rel`) and the lab machine's installed copy updated
  from 0.5.1 to 0.7.0, restarted and logged `[0.7.0] update: Up to date (latest release 0.7.0)`
  (`dad.log`).
- Rule broken: the release went out before its CI tests had passed. The cause was the
  release workflow publishing without waiting for the test jobs. Fixed afterwards with the user's
  approval (2026-12-04): the `build` job, which publishes, now `needs: bridge-tests`, so a failing
  test on either system stops the release.

## Milestone 15 — Every built-in provider, ChatGPT sign-in (0.7.1)

Done on 2026-12-04 at the user's request ("Yes, build it"); released the same day after the
user's go-ahead ("Push and release").

**What was done:**
- `dad-bridge chatgpt` (`bridge/chatgpt.go`, architecture 3.4h): `login`, `status`, `logout`.
  A standard-library port of upstream `pkg/chatgpt` (Apache-2.0): PKCE S256, `state`, the fixed
  callback `127.0.0.1:1455`, a 10-minute limit, the upstream file shape, written owner-only by the
  same writer as `.env`. A callback with a wrong state is refused without ending the sign-in. A
  port in use gives a clear error. The token endpoint's response body is never shown. Test-only
  variables (`DAD_TEST_CHATGPT_*`) accept loopback addresses only.
- Providers: `scripts/gen-providers.mjs` regenerates `providers.generated.ts` from the pinned
  catalog: 38 providers, adding `xai`, `requesty`, `minimax`, `nebius` and `nvidia`. `defaultModel`
  may be null, and the form then asks for a model. Left out: `azure`, `ollama`, `dmr` and both
  Cloudflare entries (their base URL needs an account id).
- `chatgpt` has no key variable. The edit form shows the account state with "Sign in with ChatGPT",
  "Cancel sign-in" and "Sign out", plus a line saying the sign-in imitates Codex CLI. Saving
  removes a stale `CHATGPT_OAUTH_TOKEN` from `.env`. Removing the provider signs out.
- Excluded: the Claude subscription. docker-agent's only route is the Claude Code harness, which
  runs `--dangerously-skip-permissions` (rule 9).

**Evidence (all run on 2026-12-04):**
- `npm run typecheck`. `npm test`: 61 files, 530 tests passed.
- `go vet ./...`; `go test ./...` with and without `DAD_RUNTIME`.
- Integration suite on Linux: 22 files, 87 tests passed, including the new `chatgpt.test.ts`. It
  signs in through a fake auth server and runs one turn on a mock Codex endpoint, with no restart
  (Bearer token, `chatgpt-account-id`, `originator: codex_cli_rs`). After logout the run is refused.
- `docker-agent doctor --json` reports `chatgpt` found through `chatgpt-login` with the file, and
  not found without it. Its output holds no token.
- `npm run build` succeeded.
- Linux GUI (Xvfb, scratch `DAD_HOME`):
  - Added ChatGPT and signed in against the fake server. The file was written with mode 0600.
  - The row shows "signed in as gui@example.com, plus plan", and the model menu lists
    `chatgpt/gpt-5.6`.
  - Added `xai` with a key and a typed model.
  - Signed out from the edit form, and the file was removed.
  - `dad.log` and `runtime.log` hold no token.
- Windows lab machine:
  - `chatgpt.test.ts` and the providers integration test passed (6/6) with the Windows bridge and
    runtime. The port-in-use error and status without a sign-in were checked separately.
  - Built copy (`C:\dadwork\w15`), driven through UIA:
    - Not signed in, then signed in, the file written, the state shown.
    - Saved, which removed a stale `CHATGPT_OAUTH_TOKEN` from `.env` after the restart.
    - Signed out, and the file was removed.
    - `dad.log` holds no token or code, and the app closed cleanly.
  - ACL: inside the user profile only SYSTEM, Administrators and the owner can read the file, as for
    `.env`. Under `C:\dadwork` it also inherits Users:RX from the folder, again as for `.env`.

**Not verified:**
- A real sign-in with the user's ChatGPT account, a reply from `chatgpt/gpt-5.6`, and the token
  refresh against auth.openai.com. All need the user present.
- The real browser opening. The GUI checks on both systems used the test "browser" (an HTTP fetch
  of the sign-in address), so they never opened the user's browser.
- Layout not verified on Windows.

**Noted:**
- docker-agent's not-signed-in error tells the user to run `docker agent setup`, and DAD shows it
  unchanged.
- The `dad.log` line `removed=CHATGPT_OAUTH_TOKEN` also appears when no such line was in `.env`.

**Release 0.7.1:**
- `npm run release -- patch` tagged `v0.7.1`. Workflow run 47282969059 passed: `bridge-tests` on
  Linux and Windows, then `build`, which published the assets. `update.json` reports 0.7.1.
- Self-update: the Linux sandbox copy (`.work/rel`) and the lab machine's installed copy updated
  from 0.7.0 to 0.7.1, restarted and logged `[0.7.1] update: Up to date (latest release 0.7.1)`
  (`dad.log`).
- Open: the real-account check (sign-in, one reply, refresh) and an Apache-2.0 notices file in
  the release (DAD ships none; the ported code credits upstream in its source header).

**After 0.7.1: the ChatGPT model list** (2026-12-04, at the user's request "Yes, build it"; not
released):
- Cause: the user's real sign-in worked, but the first message failed with "HTTP 400: The
  'gpt-5.6' model is not supported when using Codex with a ChatGPT account". The default came from
  docker-agent's catalog. The automated checks used a fake backend, which accepts any model.
- Change: `dad-bridge chatgpt models` reads the account's models from the Codex backend
  (`GET …/codex/models?client_version=0.174.0`, as in openai/codex `endpoint/models.rs`) and
  prints the names, never the token. An expired token gives `expired`, with no request and no
  refresh. The model menu and the default-model menu show the list instead of the catalog default.
  A new ChatGPT provider takes the first listed model, and the sign-in block names the plan's
  models and warns when the saved default is not among them.
- Evidence:
  - `go vet`; `go test ./...` (new: request and headers, Codex's order and visibility, all models
    when none is listed, expired, 401/403 without the body, loopback-only override).
  - `npm run typecheck`; `npm test`: 532 passed. Two new UI tests: a saved default the plan does
    not offer is pointed out, and the menu lists the plan's models; a failed list says why. The
    first-run test now saves `chatgpt/gpt-5.6-terra`.
  - Linux integration suite: 22 files, 88 tests passed (new: the model list against the mock
    Codex backend).
  - Windows lab machine: `chatgpt.test.ts` and `providers.test.ts` passed (7/7) with the new
    Windows bridge.
  - Linux GUI (Xvfb, scratch home with `chatgpt/gpt-5.6` saved as the default):
    - After signing in against the fake server, the block shows "Models of your plan:
      gpt-5.6-terra, gpt-5.6-luna" and the warning about `gpt-5.6`.
    - The default-model menu lists both models under ChatGPT. Picking `gpt-5.6-terra` saved it.
    - No token or code is in the logs.
- Real backend (the user ran the new bridge with their own sign-in): HTTP 200 with
  `client_version=0.174.0`, eight models, first `gpt-6.2-sol`, last `gpt-5.6-luna`, no `gpt-5.6`.
  Only model names were printed.
- Not verified: one reply with the user's account. Both need the user. Windows GUI
  not run for this change; layout not verified on Windows.

**No hard-coded ChatGPT model** (2026-12-04, at the user's request: "this model list shouldn't be
hard coded … the first thing should be this check"):
- The list was already read from the account after each sign-in. Two places still fell back to
  docker-agent's catalog default (`gpt-5.6`): the new-provider form before the sign-in, and the
  model menu when no list was available. Both now use `catalogDefaultModel`, which is null for a
  sign-in provider. Without a list the menu shows no ChatGPT model and says why. A refused saved
  default gets a "Use <first model>" button.
- Evidence:
  - `npm run typecheck`; `npm test`: 534 passed. New tests: the one-click replacement, and a menu
    without a list offering no ChatGPT model. The first-run test now expects an empty model before
    the sign-in. Twice under full-suite load (load average 58), the OpenUI fuzz test hit vitest's 5 s
    default limit for the whole test (210 renders). It passed alone. Its own check, under 1 s for
    each render, never failed. The test now has a 60 s overall limit; the check for each render
    is unchanged.
  - `go vet`, `go test ./...`.
  - Linux integration suite: 22 files, 88 passed.
  - Linux GUI: the fake server listed `gpt-7-nova` and `gpt-7-mini`, names DAD has never seen.
    The form showed exactly those and "Use gpt-7-nova". The click saved `chatgpt/gpt-7-nova`, and
    the default-model menu listed only the two.
  - Windows lab machine: typecheck clean; `providers-chatgpt`, `provider` and the ChatGPT
    integration test passed (62/62).
- Not verified: one reply with the user's account; layout not verified on Windows (no Windows GUI
  run for this UI-only change).

**Release 0.7.2** (the user: "Figure that one out, and then you can push and release"):
- `npm run release -- patch` tagged `v0.7.2`. Workflow run 47287187613 passed: `bridge-tests` on
  Linux and Windows, then `build`, which published the assets. `update.json` reports 0.7.2.
- Self-update: the Linux sandbox copy (`.work/rel`) and the lab machine's installed copy updated
  from 0.7.1 to 0.7.2, restarted and logged `[0.7.2] update: Up to date (latest release 0.7.2)`.

## Milestones 16 and 17 — The builder, the Agents overview and script tools (2026-12-04, ships in 0.8.0)

Done: the built-in `builder` agent with DAD's own MCP server (`dad-mcp agent-tools`), staging in
`projects/<key>/builder-<host pid>/pending/` and the Apply card; the Agents screen as an overview
(team tree with tool chips, MCP servers, skills, Change with builder in a drawer, Edit YAML in a
modal window that asks where a built-in copy goes); script tools as uv scripts served by
`dad-mcp script-tools --group <name>`, uv 0.13.12 pinned in `src/tools.lock.json`, and the Script
tools section of the Agents screen.

Design changes (rule 3):

- **`command: ${env.DAD_BRIDGE}` does not work.** docker-agent v1.168.1 does not expand `${env.…}`
  in an MCP `command` (run: the server did not start). It finds a bare name on the `PATH` of its
  own environment (run: `command: factnode` started a server from a folder put first on `PATH`).
  So DAD copies its helper to `DAD_HOME/bin/mcp-<sha12>/dad-mcp[.exe]` and puts that folder on
  docker-agent's `PATH` (`DAD_MCP_DIR`); agent files say `command: dad-mcp`. Milestone 18's
  `${env.DAD_AGENT_BROWSER}` commands need the same change. Recorded in
  `docs/DOCKER-AGENT-FACTS.md` and architecture section 3.4i.
- **uv blocks must not touch.** uv reads `# /// script` directly followed by `# /// dad-tool` as one
  block and fails; the tool format needs an empty line between them, and the bridge refuses
  adjacent blocks with that explanation.
- **uv lock in its own file** (`src/tools.lock.json`), because `scripts/fetch-runtime.mjs
  --write-lock` rewrites `src/runtime.lock.json`.

Bugs found by the real checks and fixed with a failing test first: `try_tool` failed before the
first group existed, because uv is installed only then (the builder config now carries the pinned
uv asset and the bridge downloads and checks it on first use); the Script tools section stayed
stale after Apply (it now reads the tools folder again when the runtime restarts).

Evidence: `go test ./...`; `npm run typecheck`; `npm test` (554 passed); the integration suite on
Linux (94 passed, 23 files), including `builder.test.ts` (6 tests: staging an MCP server, key,
skill, group and tool without approvals; a rejected file explained to the model; Apply writing the
files and the agent listing its MCP tools with the key absent from every output; the tool through
`dad-mcp script-tools`; a deferred group found, added and run after approval in a new chat).
Linux GUI check with the dev model (`.work/gui-m16/*.png`): the `team` overview with its tree and
chips; Edit YAML on a built-in asks "In this folder / In all folders"; New agent opened a builder
chat that staged a `haiku` team, Apply wrote it, the runtime restarted, the overview showed it and
a new chat with it delegated to the poet and answered; New tool with builder staged group `text`,
`word_count` and an `assistant` copy, `try_tool` asked and returned 7, Apply published it, a new
`assistant` chat found it with `search_tool`, asked before the call and answered 7 words; the
Script tools section shows the script, "used by assistant", and Delete asks.

Not verified yet: the "Check on Windows" lists (run with the 0.8.0 candidate on the lab machine);
a changed global agent reaches other folders' runtimes only at their next restart.

## Milestone 18 — Browser use and computer use (2026-12-04, ships in 0.8.0)

Done: agent-browser v0.45.0 and agent-desktop v1.4.0 pinned in `src/tools.lock.json` (sha256 of
both systems' assets; agent-desktop's archive unpacked with `fetch --extract a,b`), downloaded at a
window's first runtime start into `DAD_HOME/runtime/<tool>-<tag>/`, then Chrome for Testing in the
background (`dad-bridge browser-install`). Both serve MCP tools to `assistant` and the team's
`coder` (browser and desktop) and `researcher` (browser), deferred, with DAD's rules in
`_dad/computer-use.md`, the inline skills `browser-use` and `computer-use`, the look-only tools in
`permissions.allow` and deny rules for the arguments that would fetch or write. The bridge closes
the folder's browser session when its runtime stops. Screenshots show as thumbnails in tool
details; the doctor has "Browser use" and "Computer use" lines; the overview has Browser and
Computer chips; the builder knows both entries. The `team` members' role texts moved from inline
`instruction` into `_dad/coder.md`, `reviewer.md` and `researcher.md`, because docker-agent refuses
`instruction` next to `instruction_file`.

Design changes (rule 3), each recorded in `docs/DOCKER-AGENT-FACTS.md` and architecture 3.4j:

- **Bare commands on PATH**, as for `dad-mcp` (milestones 16 and 17): `command: agent-browser`, not
  `${env.DAD_AGENT_BROWSER}`. agent-browser's `mcp` has no `--session` flag; the session comes from
  `AGENT_BROWSER_SESSION`, which DAD sets per window and folder.
- **No shared profile.** `DAD_HOME/engine/browser/profile` would be one profile for every session,
  and parallel folders would fight over it. Each session runs with agent-browser's temporary
  profile; `HOME` under `DAD_HOME/engine/browser` keeps Chrome for Testing and Chrome's own files
  out of the user's home folder.
- **Skills are not taken from the binaries.** agent-browser's program does not contain its skills
  ("Skills directory not found"), so DAD ships an inline `browser-use` skill adapted from its
  `core` skill (Apache-2.0, credited). agent-desktop serves its own version-matched guides through
  the `desktop_skills_get` tool (look-only); the inline `computer-use` skill points there.
- **Deny rules next to the allow list.** `agent_browser_read` with a `url` fetches without opening
  (like `fetch`, which asks), and screenshot `path`/`screenshotDir`/`output_path` write files where
  the model chooses. docker-agent's patterns cannot say "without this argument", so those calls are
  refused. They are written `arg=[^<]*`: the GUI check showed models send unused arguments as
  `null`, which docker-agent matches as `<nil>`, and `arg=*` refused a plain screenshot.
- **docker-agent's own installer.** With a command missing from `PATH`, docker-agent downloads the
  package of that name from the aqua registry into `~/.cagent/tools` (seen in the fact check). The
  entries carry `version: "false"`, and DAD sets `DOCKER_AGENT_TOOLS_DIR` under
  `DAD_HOME/engine/tools` for other agents.
- **No toolset `name`.** A `name` prefixes every tool name (`browser_agent_browser_open`), which
  broke the allow list; the entries have none.
- **Text is not passed with `--stdin`.** Through MCP the text travels in the JSON-RPC request, not
  on a command line, so rule 6 holds without it.
- The Linux test display needs a window manager (openbox, installed from Debian packages):
  without one agent-desktop reports "native window type could not be proven".

Found by the GUI check with the dev model, and changed in the instructions: the model filled every
optional argument (`allowedDomains: []`, `restore: "false"`, `session: "default"`), which agent-browser
rejects or which made later opens fail; `search_tool` found nothing for sentence-long queries
(fuzzy subsequence match). `_dad/computer-use.md` and both skills now say to pass only the needed
arguments, to add tools by exact name, and not to work around a refused call with the shell.

A mistake in the check: one approval loop approved every card, including ten `shell` calls the
model made after `agent_browser_open` failed. I read all of them afterwards in `sessions.db`: they
only read (`env | grep`, `ps`, `ls`/`find` of `.work/gui-m18` and a listing of the home folder,
`cat` of the builder config) and ran `agent-browser open/screenshot/close` in the test folder;
nothing was changed or deleted. Their output went to the dev model. Later loops approved only the
expected browser tools and rejected the rest.

Evidence: `go test ./...` (doctor lines, browser close, browser-install, extract); `npm run
typecheck`; `npm test` (573 passed: allow and deny lists, entries, chips, thumbnails, tool
images, environment); the Linux integration suite (98 passed, 24 files), with
`computer-use.test.ts`: deferred tools found and added, open and click asked, snapshot and
`get_text` not asked, the click changed the page, `read` with a URL refused, a screenshot with null
arguments ran and returned a PNG while one with a path was refused, a rejected open never reached
the page server, no process of the session left after the runtime stopped, and on the private
display the GTK button found by snapshot and pressed after approval. GUI with the dev model:
`.work/gui-m18/a4.png` (form filled and read back), `b4.png`/`b5.png` (thumbnail and full size),
`c2.png` (windows listed), `d2.png` (doctor), `e1.png` (chips).

Not verified yet: the "Check on Windows" list (with the 0.8.0 candidate; Chrome for Testing's
folder layout on Windows, Notepad snapshot and typing, no process left after DAD quits); Wayland.

## Milestone 19 — Web search through the user's SearXNG (2026-12-04, ships in 0.8.0)

Done: `dad-mcp web-search` (`bridge/websearch.go`), a stdio MCP server with one read-only tool,
`web_search`, that calls the SearXNG JSON API at `DAD_SEARCH_URL` with Go's HTTP client (query in
`url.Values`, 15 s limit) and returns answers, an infobox, at most 10 results and suggestions as
plain text; `dad-bridge search-test` for the Settings Test button. `settings.searchUrl` (empty by
default; no user name, password, `?` or `#`), edited under "Web search" in the Settings dialog with
Test and Save (Save restarts the runtimes, asking first while a turn runs); every runtime start
sets `DAD_SEARCH_URL`. `assistant`, `coder` and `researcher` have the toolset and one instruction
line; `web_search` is in the built-in files' `permissions.allow` (the user's decision of
2026-12-04); the builder's guide has the entry. Fact check: a real SearXNG answer (local instance,
commit 44427d4, installed from its GitHub source into `.work/searxng-venv` with uv) trimmed into
`bridge/testdata/searxng.json`; the 403 without `json` in `search.formats`
(`docs/DOCKER-AGENT-FACTS.md`).

Design changes (rule 3):

- **`dad-mcp web-search`, not `${env.DAD_BRIDGE} web-search`.** docker-agent does not expand
  variables in an MCP `command` (milestone 16), so the entry uses the bare `dad-mcp` on `PATH`,
  like the builder's and the script tools' servers.
- **Where the section lives.** The roadmap says "Settings"; in a running window that is the
  Settings dialog (the sidebar's gear), which shows the provider list. The Web search section sits
  in that list, above Close. The first attempt put it on the start screen, which a running window
  never shows; the GUI check found it.

Evidence: see the milestone's "Evidence" paragraph in `docs/ROADMAP.md` (Go tests, 593 unit tests,
100 integration tests in 25 files with `websearch.test.ts`, GUI screenshots
`.work/gui-m19/s2.png`–`s5.png`, `c1.png`, `c2.png`).

Real check with the user's own SearXNG (address given by the user on 2026-12-04): Test got 20
results; the dev model answered "search for the docker-agent release notes and give me the link"
with `https://github.com/docker/docker-agent/releases` after one `web_search` call without a card
(`.work/gui-m19/u1.png`–`u4.png`).

Not verified yet: the "Check on Windows" list (with the 0.8.0 candidate; layout not verified on Windows).

## Milestone 20 — Document canvas (2026-12-04, ships in 0.8.0)

Done: `dad-mcp canvas-tools` (`bridge/canvastools.go`) with `list_canvas` and
`read_canvas_file` (read-only, no card) and `write_canvas_file` and `delete_canvas_file` (ask);
`dad-bridge canvas-read` for the screen, with the same path checks (no `..` out, no absolute path
or drive letter, no symbolic link below the layer folder). Every runtime start sets
`DAD_CANVAS_DIRS`; the project layer is empty while the folder's own agents are not allowed.
The Canvas screen (the sidebar's canvas button): both layers, a document view with back,
forward, breadcrumb, a file tree, images, `openui-lang` blocks without data actions, refused
links with a note, Change with agent, Open in editor, Reveal folder, Delete, and a 2 s poll.
`canvas:` links in replies open the screen; react-markdown's URL transform and the sanitizer's
protocol list are extended by `canvas` only. Approval cards of canvas writes show layer, canvas,
path and a line diff (`src/client/line-diff.ts`). `assistant` and the team lead have the toolset
and an instruction line; the builder knows the entry.

Design changes (rule 3):

- **`dad-mcp canvas-tools`, not `${env.DAD_BRIDGE} canvas-tools`**, for the reason of
  milestone 19.
- **Other files show in the canvas view**, not in milestone 10's Files dialog, which is bound to
  a chat's working folder; the view uses the same rules (text, images as `data:` URLs, 10 MB).
- **Lenient `canvas:` links.** The dev model wrote `canvas:onboarding/project-overview`; a link
  without a layer now finds the canvas by name, and a document path without an extension means
  its `.md` file. The instruction lines now ask for relative links between documents.
- **Stricter write arguments.** The dev model once sent a cut-off call with `content` and no
  `text`; `write_canvas_file` refuses unknown arguments and a missing text, and the approval
  card says "This call has no text, so it will fail."

Evidence: see the milestone's "Evidence" paragraph in `docs/ROADMAP.md`.

A mistake during the GUI check: I pressed the approve shortcut four times in a row without
reading each card. The screenshots (`.work/gui-m20/loop1.png`–`loop4.png`) show what was
approved: three `write_canvas_file` calls (global `onboarding`: `project-overview.md`,
`getting-started.md`, `CANVAS.md`), all into the test home under `.work/`; the fourth press met
no card. Nothing outside the test home was written. From now on each card is read before it is
approved.

Housekeeping: the test app, the two local SearXNG servers of milestone 19 and the docker-agent
runtime were stopped by executable path under `.work/`.

Not verified yet: the "Check on Windows" list (with the 0.8.0 candidate; layout not verified on Windows).

## Milestone 21 — App canvas (2026-12-04, ships in 0.8.0)

Done: `dad-bridge canvas-call` (`bridge/canvascall.go`) runs one tool of a script-tool group
with the milestone 17 runner, or `web/web_search` through the user's SearXNG, and prints
`{"event":"done","output":…}`. `src/runtime/app-canvas.ts` reads which tools an app uses from
the parse result, hashes the tool list and source, and builds OpenUI's tool provider: unlisted
tools refused, reads throttled, changes asked. `src/stores/app-canvas.ts` keeps grants in
`DAD_HOME/canvas-grants.json` and state in `DAD_HOME/engine/canvas-state/`. The Canvas screen
shows a `kind: app` canvas in an App tab (grant card, problem list with Fix with agent) and an
About tab. OpenUI blocks in replies have a Save as canvas button. The app canvas guide is
generated from OpenUI's prompt sections (`npm run gen:openui` writes `bridge/canvasapp.md`).

Design changes (rule 3):

- **The guide is a tool, `app_canvas_guide` in `dad-mcp canvas-tools`**, not a `_dad/` file: the
  Query, Mutation and Action sections are about 1,700 tokens, which would push the root agents'
  instructions past milestone 14's 4,000-token budget on every turn. The tool also lists the
  tool groups an app can use now. Two lines in `assistant.md` and `team-lead.md` say when to
  call it.
- **The builder writes the canvas on its own card**, not in the same Apply as a staged tool:
  the builder got `canvas-tools` (writes ask, as for the other agents) instead of a new staged
  change kind. Apply stays for agent files, skills and `.env`.
- **Refresh below 10 s**: OpenUI's interval cannot be changed from outside, so the provider makes
  a read of the same tool and arguments wait until 10 s after the last one and while the window
  is hidden. A successful change lets the next read through.
- **`toolProvider` shape**: the fact check found a function map or an MCP client, not
  `{ callTool(name, args) }`; the roadmap fact is corrected.
- **Integration split**: vitest's jsdom AbortSignal breaks Node's streaming fetch ("HTTP 0"),
  so the model test runs in the node environment and the view test in jsdom with the real
  helper and uv but no runtime.

GUI findings, each fixed and pinned: the dev model typed counts into a document canvas and
tried to read `app_canvas_guide` as a file (instruction line, `test/openui-instructions.test.ts`);
"Also run changes without asking" showed for a mutation on an unlisted tool
(`test/app-canvas-view.test.tsx`).

Evidence: see the milestone's "Evidence" paragraph in `docs/ROADMAP.md`.

Not verified yet: a Mutation dialog in the GUI with a real model (covered by the integration
test); the "Check on Windows" list (with the 0.8.0 candidate; layout not verified on Windows).

## Canvas, not canvases (2026-12-04, ships in 0.8.0)

The user asked before the release to stop using the plural. Renamed everywhere: the folders
(`DAD_HOME/canvas/`, `<folder>/.dad/canvas/`), the tool `list_canvas`, the screen and its button,
the files (`src/runtime/canvas.ts`, `src/stores/canvas.ts`, `src/ui/canvas/CanvasScreen.tsx` and
the tests), log lines, agent files and docs; sentences were reworded where a verb followed the
plural. No migration: the plural names were never released. Evidence: `go test ./...` ok,
`npm run typecheck` clean, the canvas unit tests 48/48 in 5 files, the canvas integration tests
5/5 in 3 files on the real runtime; the full gate runs with milestone 22.

## Milestone 23 — Every provider, easy to choose and set up (2026-12-04, ships in 0.8.0)

Done: the codegen keeps all 43 catalog providers (`CATALOG_PROVIDERS`), and
`src/runtime/provider-info.ts` gives each a group, setup kind, list API and fields, plus the
routes Vertex, LM Studio, vLLM and LocalAI. Settings → Providers has a searchable gallery grouped
by kind, setup forms by kind (key, fields, sign-in, cloud credentials, local server), Test and
Test with a request, a model list, and "Find servers on this computer". `engineSetup` writes one
`config.yaml` block per provider with `base_url`, `token_key` and `provider_opts` (Azure
`api_version`, Bedrock `region`/`profile`, Vertex `project`/`location`). `docs/PROVIDERS.md`
lists every entry.

Design changes (rule 3):

- **`dad-bridge list-models` was extended** (API shape, timeout, one test request, cloud-login
  check) instead of a new `providers test` command: it already had the key handling, the
  scrubbing and the tests.
- **Cloudflare's base URL is filled in from the catalog template** with the account and gateway
  ids and written to `config.yaml`, not kept as an env variable: the ids are not secrets, the
  form already has them, and a run showed the filled-in `base_url` is all the block needs
  (`docs/DOCKER-AGENT-FACTS.md`, "Provider blocks").
- **Vertex is a route id** (`vertex` → `provider: google` with project and location), since the
  catalog has no separate entry.
- **Local servers become custom endpoints** with no key; the key falls back to the env variable
  when the env file has none.

GUI findings, each fixed and pinned in `test/provider-gallery.test.tsx`: searching "on this
computer" matched Advanced through its group; the found server's tile had the same accessible
name as the regular tile; testing before a key was entered said "the key file could not be read"
(now "Enter the API key first.", and the helper says "no saved key NAME").

Evidence: see the milestone's "Evidence" paragraph in `docs/ROADMAP.md`.

Not verified yet: the real check with a key of the user's and a local Ollama (not installed on
this machine); the "Check on Windows" list (with the 0.8.0 candidate; layout not verified on
Windows).

## Milestone 24 — Instruction files and where things are saved (2026-12-04, ships in 0.8.0)

Done: `src/runtime/instructions.ts` resolves the four layers (Everywhere, DAD everywhere, This
project, DAD in this project) for a folder at every runtime start and leaves out switched-off,
missing, empty and too large files, the same file, the same text and an import-only `CLAUDE.md`.
The result goes to `projects/<key>/instructions.json`. The built-in agents (and those "New agent"
writes) read it on every turn through the `turn_start` hook `dad-mcp instructions`
(`bridge/instructions.go`), which also records what it loaded. Settings → Instructions shows every
source with its state, a switch, Open and an editor for DAD's own files. `stage_instruction`
stages a standing rule; the Apply card shows the file and the diff, offers another layer, and
Apply appends the rule (shared files in a section marked `<!-- added by DAD -->`). The tool
reports a rule that is already loaded instead of staging it.

Design changes (rule 3):

- **A hook instead of `add_prompt_files` names.** The fact check found that docker-agent joins
  each name to the working folder and to the real home only: `DAD_HOME/AGENTS.md` cannot be named
  (unless DAD_HOME is `~/.dad`), one name always loads both its project and its home match (no
  switch for one of them, no skipping a copy), and `DOCKER_AGENT_KIT_DIR`, which would move the
  home lookup, also hides every skill outside the kit. A `turn_start` command hook can answer with
  the same per-file `instruction_context` as the builtin (verified in source and with the real
  runtime), so DAD keeps the design (it resolves the stack, docker-agent re-reads each turn).
- **The walk-up stops below the user's home**, so `~/.claude/CLAUDE.md` is a layer 1 file only and
  never also "the closest project file".
- **Loaded files are shown in Settings → Instructions**, from the hook's record, not in a chat
  details panel (there is none) and not from docker-agent's context breakdown (it lists only
  `add_prompt_files` names).
- **Duplicates by text, not real path**: Neutralino has no real-path call; a link to a loaded
  file has the same text and is left out by the text check. Paths are compared case-insensitively
  on Windows.
- **`stage_instruction` reuses the builder's pending folder and Apply card** (kind
  `instruction`), served alone by `dad-mcp instruction-tools` for the assistant and the team lead.
  The card now refreshes after any agent's turn.
- **Saving a file that was not loaded at the start restarts the runtimes**, as a new file does
  (GUI finding F3 below).

GUI findings, each fixed and pinned: F1 a rule's long path wrapped in the Apply card
(`test/instructions-ui.test.tsx`); F2 Save created an empty new file (Save stays off until there
is text; same file); F3 an edit to a file that was empty at the start did not restart, so the
hook's list missed it (`loadedEverywhere`, `test/instructions.test.ts`). A note repeating the
"no file" badge was removed before the GUI check (component test).

Evidence: see the milestone's "Evidence" paragraph in `docs/ROADMAP.md`.

Not verified yet: the real check with the user's own global file and a real model; the "Check on
Windows" list (with the 0.8.0 candidate: the hook through PowerShell, a folder with spaces, CRLF
copies; layout not verified on Windows).

Housekeeping: `bridge/dad-bridge`, a helper binary committed by mistake with milestone 19, is
removed from git and ignored.

Approval: the plan said `stage_instruction` runs without asking, but the user never decided that
exception (CLAUDE.md rule 9), so it asks for `assistant` and the `team` lead like any tool (the
integration test approves the call). In the builder it is one of the builder's own tools, which
run without asking by the user's decision of 2026-12-04. Whether it should run without asking for
the other agents is a question for the user.

## Milestone 22 — Interface polish and accent colour (2026-12-04, ships in 0.8.0)

Done: `docs/UI-REVIEW.md` (16 screens before and after, light and dark; 12 findings, 8 must, all
closed). The tokens in `src/ui/styles.css` are written on `--accent-h`/`--accent-c`; eight
presets (`src/runtime/accent.ts`) with chart hues kept apart from the accent; `settings.json` gets
`accent`; Settings opens with **Appearance** (System/Light/Dark and the swatches), and every
window repaints at once (`src/ui/appearance.ts`, the `DAD_HOME` watch in `src/main.tsx`). Polish:
the Settings dialog is titled Settings with `h3` sections; the chat header is two fixed rows;
the agent list steps aside for the builder drawer on narrow panes; sidebar titles keep the full
width; the message-search toggle is an icon; About paths truncate; the Agents empty state uses
`EmptyState`; native controls follow the theme; the horizontal bar chart is readable.

Design changes (rule 3): the UI rules went into architecture section 8, not 9 (Security). The
theme setting was never applied and there was no settings watch; both were added because the
design relies on them. Input borders were darkened to 3:1, the one visible change of `blue`. The
screenshots stay out of git (size, local paths); `docs/UI-REVIEW.md` names each file.

Evidence: see the milestone's "Evidence" paragraph in `docs/ROADMAP.md`.

Not verified yet: two real DAD windows side by side (simulated by an outside write to
`settings.json`); the "Check on Windows" list with the 0.8.0 candidate (the folder watcher on
Windows, the setting after a restart, the contrast test there; layout and colours not verified on
Windows).

## 0.8.0 Windows checks for milestones 16–24 (2026-12-04)

Done: every "Check on Windows" list of milestones 16–24 on the lab machine, with a built
candidate of the 0.8 code (`dad.exe` and `resources.neu`; the helper rebuilt from the current
source), the pinned runtime and a test `DAD_HOME`, user home and project folders whose paths have
spaces. The app was driven through UI Automation in the logged-on desktop session; screenshots
were read. The evidence is under each list in `docs/ROADMAP.md`. Commands and counts:

- The 0.8 integration tests on Windows (instructions, builder, web search, app canvas, provider
  setup, canvas, browser use) from a source folder with a space: 7 files, 22 passed, 2 skipped
  (the Linux-only desktop tests); `app-canvas-view.test.tsx` 1/1, twice.
- The helper's Go tests as a Windows test binary (temp folder and uv in paths with spaces): all
  passed apart from 5 lifecycle tests that build fakes with `go`, which is not installed on the
  lab (they run in the release CI on windows-latest).
- `test/accent.test.ts` 28/28 on Windows.
- Built candidate, four scripted runs (`.work/w80/w1.ps1`, `w2.ps1`, `w4.ps1`, `w5.ps1`, plus
  the Notepad step `w3.ps1`): instruction files, appearance, canvas, pinned downloads, script
  tools, browser and Notepad, a search through the user's SearXNG, app canvas grants, the provider
  gallery's discovery and Bedrock profile check. No process of ours was left after each run.

Findings and changes:

1. agent-desktop exited with 0xC0000135 (STATUS_DLL_NOT_FOUND) on the lab: it imports
   `VCRUNTIME140.dll`, and the Visual C++ Redistributable was not installed, so computer use
   failed in every chat. Change: the doctor's "Computer use" line names the missing
   redistributable and links Microsoft's installer (`startFailureHint`, Go test with both exit
   code forms); README and architecture 3.4j say so. DAD does not install it. Installed on the lab
   for the check: the Microsoft Visual C++ 2015–2022 Redistributable (x64) from Microsoft's
   download (`aka.ms/vs/17/release/vc_redist.x64.exe`, signature checked); after it,
   `agent-desktop status` was ok.
2. The roadmap asked for `type --stdin` into Notepad. On Windows agent-desktop refuses `type`
   without headed mode (`POLICY_DENIED`), and DAD never turns headed mode on; agent-desktop's own
   Windows guide names the semantic `set-value` for this. The check now uses `set-value --stdin`
   (roadmap and architecture 3.4j corrected); it wrote the text.
3. `builder.test.ts` expected `"4\n"` from a Python tool; Python prints `"4\r\n"` on Windows.
   The test accepts both (the product passes the output through unchanged).
4. `app-canvas-view.test.tsx` failed in its cleanup on Windows: a query's refetch still ran
   Python while `afterAll` deleted the folder (`ENOTEMPTY`, "No module named 'encodings'"). The
   test now waits for running helper calls before deleting.
5. The GUI mock model got a `search` scenario (one `web_search` call) for the milestone 19 check.

Not verified on Windows: layout and colours (the lab window is narrower than 900 px at the
desktop's scaling and partly off the screen); the Apply card and adding a key provider clicked in
the built app (the same functions ran in the integration tests there).

Still open before the release: the real checks of milestones 23 (a key provider from the gallery
end to end, with a key of the user's) and 24 (the user's own global instruction file with a real
model), which need the user.

**Release 0.8.0** (milestones 16–24; the user: "Release now", with the real checks of milestones
23 and 24 open, and `stage_instruction` running without asking, both decided 2026-12-04):
- Before the tag: `npm run typecheck` clean; `go test ./...` ok; unit and component tests 783/783
  in 87 files; the Linux integration suite 113/113 in 30 files (run again after the
  `stage_instruction` change).
- `npm run release -- minor` tagged `v0.8.0`. Workflow run 47392717701 passed: `bridge-tests` on
  Linux and Windows, then `build`, which published the assets. `update.json` reports 0.8.0.
- Self-update: the Linux sandbox copy (`.work/rel`) updated from 0.7.2 to 0.8.0, restarted,
  logged `[0.8.0] update: Up to date (latest release 0.8.0)`, fetched its new helper and started
  the runtime (`agents: assistant,builder,team`); the lab machine's installed copy updated from
  0.7.2 to 0.8.0, restarted and logged the same "Up to date" line.
- Open: the real checks of milestones 23 (a key provider with the user's key) and 24 (the user's
  own global instruction file with a real model); layout not verified on Windows.

## Milestone 25 — Self-contained, checked app canvas (2026-12-04, ships in 0.8.1)

Approved by the user on 2026-12-04 ("Yes, build 25"; `check_canvas` without asking: "Yes, no
asking"). Commits `9031432`…`7460e66` plus this report, pushed to `master`; no release.

Done: a canvas carries its own Python backend (`tools/<name>.py`, used as `canvas/<name>`, run by
`dad-bridge canvas-call` from the canvas folder); the grant covers the scripts' text; `check_canvas`
runs the Query scripts once and answers ok with their real output or exact problems; the guide
starts with the glue rule, the steps and a complete example; `write_canvas_file` refuses a tools
list naming a tool DAD does not have; `canvas` is a reserved group; the runtime gets a POSIX shell
on Linux.

Findings of the real runs with the dev model (six app requests in the GUI, each read from the chat
record and screenshots), each fixed and pinned by a test:

1. F1: the model ran its script with `shell` to see the output. `check_canvas` now always shows
   the outputs, also next to problems; a missing `app.openui` says the check runs the script; the
   guide says not to run it.
2. F2: "app" was read as a web app for the project. The instruction line names app, dashboard,
   monitor and widget, "not code for the project in this folder".
3. F3: `write_file` into `.dad/canvas`. Deny rules in the built-in agent files (no card).
4. F4: `shell` with `cd …/.dad/canvas/… && python3 …`. A `shell:cmd` deny rule.
5. F5: the model wrote to the project layer while it was off, which cost a card. The guide's answer
   now says which layer works.
6. F6: `check_canvas` said ok while the window showed `Card variant "column"`. It now names
   unknown components and wrong literal choices from `bridge/openui-components.json`, generated
   from the registry with the guide (a test fails when it is stale).
7. F7: with an app open, a script changed on disk ran under the old grant (the open view keeps its
   decision; reopening asked again). The window now sends the allowed script's SHA-256 with each
   call and `canvas-call` refuses a different file.
8. F8: the model fixed a `check_canvas` problem with `edit_file` on "global/<name>/app.openui"
   (a path without `.dad/canvas`). `write_file`/`edit_file` on any `app.openui` are refused, and
   the problem list says to fix with `write_canvas_file`.

Design changes and why:

- The runtime shell on Linux is `/bin/bash` when it exists, else `/bin/sh` (the roadmap said
  `/bin/sh`): any POSIX shell meets the goal, and bash also runs the bash forms models often
  write. Windows is unchanged (docker-agent picks PowerShell and names it).
- The deny rules (F3, F4, F8) and the component check (F6) were not in the milestone's design;
  they are the smallest changes that keep a weak model on `write_canvas_file` and `check_canvas`.
  The full grammar check stays in the window.
- The grant check at call time (F7) adds `scriptSha256` to `canvas-call`.

Evidence: `go vet`, `go test ./...` ok; typecheck clean; `npm test` 789 passed, 116 skipped
(integration files without a runtime); the Linux integration suite 116/116 in 31 files (real
runtime, mock model, real uv). Real check: run 6 built a working app unaided in 2 minutes with
three approved writes and `check_canvas` ok; the project folder stayed empty. GUI screenshots in
(read, then deleted with the test home): grant card, data and Refresh, refused writes, a
failing script's error, the grant asked again, a changed script refused in an open app. Windows
lab: the helper's Go tests (temp folder with a space) pass apart from the 4 lifecycle tests that
need `go`; the milestone's tests 14 passed, 1 skipped (symbolic links); the two canvas
integration tests 3 passed, 1 skipped (Linux-only shell test).

Not verified: layout on Windows; the real check on Windows (no model there); the step 1 facts
were checked with the real runtime in the integration test, not saved as a separate trimmed
fixture; the Windows integration tests used the lab's Chocolatey uv 0.13.9, not the pinned
0.13.12 the app downloads. Model quality left as is: run 5's script labelled MB as "GB", and
run 6 defined a Refresh button it did not place (the app refreshes every 10 s).

## Milestone 26 — Canvas agent team (2026-12-04, ships in 0.8.1)

Approved by the user on 2026-12-04 ("Yes, build 26"). Then the user asked to stop polishing and to
push and publish ("make it work simple way and then push it and publish it"), so milestones 25 and
26 ship together as 0.8.1. Commits `006bbef`, `630cf85`, `825a355` and this report.

Done: three built-in agents generated from `src/runtime/canvas-team.ts` (`npm run gen:agents`) into
`assistant.yaml` and `team.yaml`: `canvas` (lead: CANVAS.md, the spec with a sample JSON, the two
transfers, the final `check_canvas` and the link), `canvas-backend` (the script) and
`canvas-frontend` (app.openui, then `check_canvas`), each with only `dad-mcp canvas-tools`.
`assistant` and the `team` lead transfer app requests to `canvas`; "Fix with agent" asks the
folder's agent to hand the fix to `canvas`.

Facts (pinned docker-agent source, confirmed by the integration test on the real runtime): a
transferred agent starts a fresh session whose system text carries the `<task>` and expected
output and whose only user message is "Please proceed."; it uses its own toolsets; it inherits the
parent's approvals; `transfer_task` itself runs without asking; several transfers in one batch run
in parallel; the stream's `stream_started` carries no parent session id.

Design changes, each the smallest that keeps the design:

1. Contract first: `check_canvas` runs only scripts a Query uses (the user's choice for milestone
   25), so the backend cannot check its script before app.openui exists. Both specialists work to
   the lead's sample; the frontend's check compares with the real output.
2. "Fix with agent" keeps the folder's agent and names `canvas` in the text (a per-chat team
   member as target is a larger change).
3. No memory toolset for the canvas agents; `test/memory.test.ts` counts them apart.

GUI findings with the dev model:

- G1: two parallel transfers showed the second specialist inside the first one's delegation
  (a new session took the top of the stack as its parent). Fixed in `src/client/reducer.ts`: a
  new sub-session claims the running `transfer_task` call naming its agent. Test in
  `test/reducer.test.ts`; seen fixed in the GUI (run 3: both specialists side by side under
  `canvas`).
- G2: `check_canvas` said ok while app.openui called `@String`, which the window evaluates to null
  (the write card already warned). Fixed: `check_canvas` names unknown `@functions`, from a list
  generated from the parser (`bridge/openui-calls.json`, `builtinCalls()`); Go test and a test
  that the list is fresh.
- G3 (open): in run 3 `canvas-backend` also tried to write app.openui; the user rejected the card
  with a reason and the run went on. Not fixed by the user's decision to ship.

Real runs, same request as milestone 25 ("an app I can refresh any time to see the current RAM
and processor use of this machine"):

| Run | Through | Time | Cards | Requests | Context at end per agent |
|---|---|---|---|---|---|
| M25 run 6 | single agent | about 2:02 | 3 | about 7 | about 38k |
| 1 | `assistant` | about 2:10 | 3 | 14 | root 27.7k, lead 9.5k, backend 8.4k, frontend 12.3k |
| 2 | `team` lead | about 5:47 | 3 | 17 | root 25.2k, lead 18.2k, backend 14.6k, frontend 18.6k |

Runs 1 and 2 gave working apps with live data. Choice: keep the team. Each agent works with a
smaller context, the user approves the same three cards, and time through `assistant` is the
same. Run 3 checked G1 and G2 and was stopped after the frontend's card.

Checks: typecheck clean; unit tests 89 files, 804 passed; Go tests passed; integration suite on
Linux 32 files, 117 passed (real runtime); the release CI runs both systems.

Not verified: a separate Windows real check (no model there) and layout on Windows; G3; the
team lead's own chat answer in run 2 embedded an OpenUI block of which 3 parts could not be shown
(not looked into).
