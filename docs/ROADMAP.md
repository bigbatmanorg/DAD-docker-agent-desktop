# Roadmap: v0.1.0 → v0.2.0

v0.1.0 is released: a Neutralino shell that installs per user on Linux and Windows and updates
itself from GitHub Releases. v0.2.0 is the first version the user works with every day:

> Open any folder from the command line or the app, choose a provider, and chat with the default
> agent or the default team in that folder. Tool calls wait for approval. Old chats can be reopened.
> Global agents live in `~/.dad/agents`, project agents in `<folder>/.dad/agents`.

Read first: `CLAUDE.md`, `docs/ARCHITECTURE.md`, `docs/DOCKER-AGENT-FACTS.md`, `docs/PORTING.md`.

## How to work through this file

- Do the milestones in order. Finish one before starting the next.
- Inside a milestone do the steps in order. Commit after each step that leaves the checks green.
- A milestone is finished only when every line under "Done when" is true and you have shown the
  evidence (command output, log lines, a screenshot). Say plainly which lines you could not check.
- Then release as described in `CLAUDE.md`, "Releasing", write the milestone report, and go on
  to the next milestone. The user does not review in between.
- If a step cannot be done as written, follow `CLAUDE.md` rule 3: smallest change that keeps the
  design, recorded in `docs/PROGRESS.md`.
- Update the status table below when a milestone is released.

| Milestone | Version | Status |
|---|---|---|
| 1. Fix the shell | 0.1.1 | released 2026-12-03 |
| 2. Helper process | 0.1.2 | released 2026-12-03 |
| 3. Foundation: UI stack, downloads, runtime start | 0.1.3 | released 2026-12-03 |
| 4. Settings, providers, agent layers | 0.1.4 | released 2026-12-03 |
| 5. Chat with tool approval | 0.1.5 | released 2026-12-03 |
| 6. Teams and chat management | 0.1.6 | released 2026-12-03 |
| 7. Hardening | 0.1.7 | released 2026-12-03 |
| 8. Release | 0.2.0 | released 2026-12-03 |

## Checks used in every milestone

```bash
npm run typecheck
npm test
npm run build
```

### Scratch folder

All scratch files go under `.work/` (gitignored from milestone 1). Never use `.tmp/`: `neu build`
stages into `.tmp/`, packs everything found there into `resources.neu`, then deletes the folder.

### GUI check on Linux

The machine is headless but has `xvfb-run`, `import` (ImageMagick) and `xdotool`.

```bash
npm run bundle
mkdir -p .work/home .work/proj
env -u WAYLAND_DISPLAY GDK_BACKEND=x11 \
  DAD_NO_UPDATE=1 DAD_HOME="$PWD/.work/home" DAD_EXIT_AFTER_MS=15000 \
  xvfb-run -a sh -c 'npx neu run -- "$PWD/.work/proj" & sleep 10; import -window root .work/shot.png; wait'
cat dad.log
```

- `DAD_EXIT_AFTER_MS` (added in milestone 1) makes the app close itself through the same code
  path as closing the window, so the run ends cleanly without a window manager.
- Under `neu run` the app log is `./dad.log` in the repository root.
- From milestone 3 on, also set `DAD_BRIDGE="$PWD/dist/bridge/dad-bridge-linux_x64"` and
  `DAD_RUNTIME=<path printed by node scripts/fetch-runtime.mjs>` unless a check says otherwise.
- Read the screenshot and the log. Every milestone adds log lines for its key states, so results
  are checked with `grep`, not by eye alone.

### Mock model for GUI checks (from milestone 5)

`npm run mock-model` starts the deterministic model server on a fixed port and prints its URL.
Point DAD at it with a prepared `.work/home/settings.json` using the custom provider. A scenario
is chosen by a marker in the user message, for example `[[hello]] hi` or `[[write]] go`.

### Windows

A Windows lab machine is reachable with `ssh administrator@windev`. Read
`docs/WINDOWS-TESTING.md` before the first check. Run every "Check on Windows" line there
yourself; they are part of "Done when". Checks there are by log lines and process lists. While
the user is logged on through RDP, `scripts/win/run.sh --desktop` runs a check on the visible
desktop and screenshots are possible; otherwise window layout is verified on Linux only. Helper
and client tests also run on `windows-latest` in CI.

---

## Milestone 1 — Fix the shell (0.1.1)

Goal: repair defects found in 0.1.0 before anything is built on it. No new dependencies.

Findings in 0.1.0 (`src/updater.ts`, `installers/`, `resources/index.html`, `package.json`):

| # | Defect | Why it matters |
|---|---|---|
| A | The version is recorded as "attempted" before the download. A failed download (network down) blocks that version forever with "already attempted". | Users get stuck on an old version. |
| B | An update is applied while other DAD windows are open. Neutralino reads `resources.neu` on demand using file offsets it loaded at start, so swapping the file breaks the other windows; the installers also kill every DAD process. | From v0.2 several windows are normal. |
| C | `curl` is called without `-q`, so a user's `~/.curlrc` can change the update download. | Unpredictable behaviour. |
| D | The manifest fetch can block start-up for about 45 s when offline (`--connect-timeout 15 --retry 2`, no total limit). | The app must start quickly offline. |
| E | No Content-Security-Policy. | Required before any model output is rendered. |
| F | `dad.log` grows without limit. | Disk use. |
| G | The folder argument is not checked. | A file path or a missing folder is accepted. |
| H | Only `semver.ts` has tests; the update decision has none. | Regressions in the updater break every installed copy. |
| I | The test script compiles into `.tmp/test`, and `neu build` packs `.tmp/` into `resources.neu`: the published 0.1.0 `resources.neu` contains `/test/semver.test.mjs`. The source map is shipped too. | Anything placed in `.tmp/` is published. |

Steps:

0. If `git status` shows `CLAUDE.md` and `docs/` as untracked, commit them first
   ("Add roadmap and architecture documents"). The release script refuses a dirty tree.
1. **I.** Add `.work/` to `.gitignore`. Change the `test` script to compile into `.work/test`.
   Split bundling: `bundle` keeps `--sourcemap` (development); add `bundle:release` with
   `--minify --define:process.env.NODE_ENV=\"production\"`, no source map, and a step that deletes
   a stale `resources/js/main.js.map`. `build` uses `bundle:release`.
2. **H, A.** In `src/updater.ts` extract a pure function with no Neutralino calls:

   ```ts
   export type UpdatePlan =
     | { kind: 'up-to-date'; latest: string }
     | { kind: 'skipped'; reason: string }
     | { kind: 'deferred'; to: string }          // other windows are open
     | { kind: 'resources'; to: string }
     | { kind: 'installer'; to: string };
   export function planUpdate(i: {
     current: string; hostVersion: string; manifest: UpdateManifest;
     attempted: string | null; otherWindows: number;
   }): UpdatePlan
   ```

   Order of decisions: not newer → `up-to-date`; `attempted === manifest.version` → `skipped`;
   `otherWindows > 0` → `deferred`; same Neutralino version → `resources`; else `installer`.
   Call `writeAttempted()` only after `applyResourcesUpdate()` succeeded (just before the restart)
   and just before starting the installer. Never before a download.
   Add `test/updater.test.ts` covering every branch.
3. **B.** Add `countOtherWindows(): Promise<number>` in `src/updater.ts`, called only when a newer
   version exists. Count processes running the same executable file as this process, then
   subtract one and never return less than 0. Only the numeric `NL_PID` goes into the command.
   - Linux (`os.execCommand`):
     `self=$(readlink /proc/<NL_PID>/exe); n=0; for p in /proc/[0-9]*; do [ "$(readlink $p/exe 2>/dev/null)" = "$self" ] && n=$((n+1)); done; echo $n`
   - Windows:
     `powershell -NoProfile -Command "$s=(Get-Process -Id <NL_PID>).Path; @(Get-Process | Where-Object { $_.Path -eq $s }).Count"`
   - If the command fails or prints no number, log it and return 0 (same behaviour as 0.1.0).
   Add the `deferred` status to `UpdateStatus` and `describe()` in `src/main.ts`:
   "Update <version> is ready. Close the other DAD windows and start DAD again."
4. **C, D.** Make `-q` the first option of every `curl` call in `src/updater.ts` and in
   `installers/install.sh` (including the `curl ... | sh` line that starts the installer).
   Manifest fetch: `--connect-timeout 5 --max-time 10 --retry 1`. Downloads keep no total limit.
5. **E.** Add the Content-Security-Policy meta tag from `docs/ARCHITECTURE.md` section 9 to
   `resources/index.html`. Confirm the app still starts and the Neutralino API still works.
6. **F.** In `src/log.ts`: at start-up, if `dad.log` is larger than 1 MB, move it to `dad.log.1`
   (replacing an older one).
7. **G.** In `src/main.ts` after resolving the folder: if it is a file, use its parent folder; if it
   does not exist, show "Folder not found: <path>" and treat it as no folder given.
8. `DAD_EXIT_AFTER_MS=<n>`: when set, after `n` milliseconds run the same function the
   `windowClose` handler runs. Used only by checks.
9. Update `README.md`: "How auto-update works" for A and B; replace `.tmp` advice if any.

How to check B and A with a built copy (the binary under `neu run` cannot be used for this):

```bash
npm run build
mkdir -p .work/app && cp dist/dad/dad-linux_x64 .work/app/dad && cp dist/dad/resources.neu .work/app/
# write .work/update.json: a copy of dist/release/update.json with "version" raised
# window 1: DAD_NO_UPDATE=1 .work/app/dad            (keep it running)
# window 2: DAD_UPDATE_URL="file://$PWD/.work/update.json" .work/app/dad
# both under xvfb-run with DAD_EXIT_AFTER_MS; then read .work/app/dad.log
```

Done when:

- [ ] `npm run typecheck`, `npm test`, `npm run build` pass.
- [ ] `test/updater.test.ts` covers all five `UpdatePlan` kinds.
- [ ] `grep -n "curl" src/updater.ts installers/install.sh` shows `-q` first in every call.
- [ ] `npx asar list dist/release/resources.neu` shows only `/neutralino.config.json` and entries
      under `/resources`, and no `.map` file.
- [ ] GUI check: the window shows version, folder and update status; `dad.log` has the start line.
- [ ] Built copy, one window, manifest with a higher version and an unreachable `resourcesURL`:
      two consecutive starts both log a download attempt (no "already attempted").
- [ ] Built copy, two windows, newer manifest: the second window logs `deferred`.

Check on Windows:

- 0.1.0 updates itself to 0.1.1 and reopens.
- `dad <folder>` typed in cmd.exe and in PowerShell from a different directory opens the window,
  and `dad.log` is written in the install folder, not in the current directory. (Neutralino takes
  its app folder from the first program argument; if it is empty it uses the current directory.
  If this fails, it is a 0.1.0 defect: report it before continuing.)
- With two windows open, starting a third shows the "close the other DAD windows" text when a
  newer release exists (can be tested with `DAD_UPDATE_URL`).

---

## Milestone 2 — Helper process (0.1.2)

Goal: `dad-bridge` exists, is tested on both systems, and is published as a release asset.
The app does not use it yet. Specification: `docs/ARCHITECTURE.md` section 3.

Prerequisite: Go 1.22 or newer. Go 1.24.4 is installed on the Linux development machine.

Steps:

1. `src/runtime.lock.json`, with the full hashes from `docs/ARCHITECTURE.md` section 6:

   ```json
   { "tag": "v1.168.1",
     "assets": {
       "linux_x64": { "name": "docker-agent-linux-amd64",
                      "url": "https://github.com/docker/docker-agent/releases/download/v1.168.1/docker-agent-linux-amd64",
                      "sha256": "<full hash>", "size": 162372904 },
       "win_x64":   { "name": "docker-agent-windows-amd64.exe",
                      "url": "https://github.com/docker/docker-agent/releases/download/v1.168.1/docker-agent-windows-amd64.exe",
                      "sha256": "<full hash>", "size": 140083752 } } }
   ```

2. `scripts/fetch-runtime.mjs`: downloads the asset for the current platform into
   `.work/runtime/<tag>/`, verifies the SHA-256, makes it executable, prints the path. Skips the
   download when the file is already there with the right hash. On this machine a copy is at
   `/home/toor/projects/docker-agent-desktop/.cache/upstream/bin/docker-agent-linux-amd64`; the
   script may copy it instead of downloading when its hash matches.
3. `bridge/` Go module. `go.mod`: `module dad-bridge`, `go 1.22`, no `toolchain` line, and a
   `golang.org/x/sys` version that builds with the installed Go.
   Files: `main.go` (sub-commands `serve`, `fetch`, `write-private`, `version`), `proxy.go`,
   `runtime.go`, `proc_unix.go`, `proc_windows.go` (build tags), `fetch.go`. Implement exactly the
   behaviour in architecture section 3.
4. Unit tests (`bridge/*_test.go`) with a fake upstream (`httptest.Server`), one test per row of
   the proxy rules table, plus:
   - a streamed upstream response reaches the client chunk by chunk (assert the first chunk
     arrives before the upstream has finished);
   - when the client disconnects, the upstream handler's request context is cancelled;
   - `fetch`: correct hash succeeds; wrong hash fails and leaves no file; `http://` URL is refused;
   - `write-private`: file content and, on Linux, mode 0600.
5. Integration test `bridge/integration_test.go`, skipped unless `DAD_RUNTIME` is set. It starts an
   OpenAI-compatible mock model inside the test (`httptest.Server` answering
   `POST /v1/chat/completions` with a stream). The mock has two modes chosen by the last user
   message: default = the chunks `Hello`, `, `, `naïve `, `wörld `, `🚀`, `!` 150 ms apart; a
   message containing `[[slow]]` = 200 chunks 100 ms apart (20 s). Each stream ends with a
   `finish_reason: "stop"` chunk and `data: [DONE]`. The mock records whether a request's
   context was cancelled before it finished sending.
   The test writes a temporary agents folder with one agent using `model: auto`, a temporary
   config folder with the `endpoint` provider (architecture section 7), sets
   `DOCKER_AGENT_DEFAULT_MODEL=endpoint/mock-model`, starts `dad-bridge serve` as a child process,
   reads `pid` and `runtimePid` from the `ready` line, and checks:
   1. `GET /api/agents` through the helper returns the agent.
   2. A run returns `agent_choice` events whose concatenated `content` is `Hello, naïve wörld 🚀!`
      and ends with `stream_stopped`.
   3. A `[[slow]]` run aborted after the first `agent_choice`: within 3 s
      `GET /api/sessions/:id/status` reports `"streaming": false` and the mock recorded a
      cancelled request.
   4. A request without the token gets 401; with a foreign `Origin` gets 403.
   5. Closing the helper's stdin: both `pid` and `runtimePid` are gone within 10 s.
   6. Killing the helper hard (SIGKILL / `TerminateProcess`): `runtimePid` is gone within 10 s.
      Windows relies on the Job Object. On Linux set `Pdeathsig: SIGKILL` on the child.
   7. Sending the helper SIGINT (Linux only): both processes are gone within 10 s.
6. `scripts/build-bridge.mjs`: builds both targets with
   `CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=<package.json version>"` into
   `dist/bridge/dad-bridge-linux_x64` and `dist/bridge/dad-bridge-win_x64.exe`, then writes
   `resources/bridge.lock.json`:

   ```json
   { "version": "<package.json version>",
     "assets": {
       "linux_x64": { "name": "dad-bridge-linux_x64", "sha256": "…", "size": 0,
                      "url": "https://github.com/<repo>/releases/download/v<version>/dad-bridge-linux_x64" },
       "win_x64":   { "name": "dad-bridge-win_x64.exe", "sha256": "…", "size": 0,
                      "url": "https://github.com/<repo>/releases/download/v<version>/dad-bridge-win_x64.exe" } } }
   ```

   Add `resources/bridge.lock.json` to `.gitignore`. `bundle` and `bundle:release` run this script
   first. `typecheck` and `test` must not need it (the app fetches the file at run time).
7. `scripts/package.mjs`: copy both helper binaries into `dist/release/` and include them in
   `SHA256SUMS`. Do not change `update.json` or the installers.
8. `.github/workflows/release.yml`: add `actions/setup-go` with `go-version-file: bridge/go.mod`
   to the build job before `npm run build`; add a job matrix (`ubuntu-latest`, `windows-latest`)
   that runs `node scripts/fetch-runtime.mjs` (cache `.work/runtime` with `actions/cache`, key =
   the tag) and then `go test ./...` in `bridge/` with `DAD_RUNTIME` set. Leave the publishing
   steps as they are.

Done when:

- [ ] `go vet ./... && go test ./...` pass in `bridge/` on Linux with `DAD_RUNTIME` set.
- [ ] The CI matrix job passes on `ubuntu-latest` and `windows-latest`. The workflow runs on pull
      requests, pushes to `master` and tags only: push a branch and open a pull request, or
      push to `master`. Do not tag before the milestone is done.
- [ ] `npm run build` produces both helper binaries in `dist/release/` and lists them in
      `SHA256SUMS`; `dad-bridge version` prints the package version.
- [ ] The integration test output shows checks 1–7 passing, or names the ones that do not.

---

## Milestone 3 — Foundation: UI stack, downloads, runtime start (0.1.3)

Goal: starting `dad <folder>` downloads what is missing, starts docker-agent through the helper,
and shows "Runtime ready" with the list of agents. No chat yet.

Steps:

1. Tooling.
   - Dependencies: `react`, `react-dom`, `zustand`, `clsx`, `tailwind-merge`,
     `class-variance-authority`, `lucide-react`, `@radix-ui/react-dialog`,
     `@radix-ui/react-dropdown-menu`, `@radix-ui/react-select`, `@radix-ui/react-slot`,
     `@radix-ui/react-switch`, `@radix-ui/react-tabs`, `@radix-ui/react-tooltip`.
     Dev: `@types/react`, `@types/react-dom`, `@types/node`, `tailwindcss`, `@tailwindcss/cli`
     (same version as `tailwindcss`), `vitest`.
     Versions: as in `/home/toor/projects/docker-agent-desktop/apps/desktop/package.json`; `vitest`
     as in `/home/toor/projects/docker-agent-desktop/package.json`.
   - `tsconfig.json`: `"lib": ["ES2023", "DOM", "DOM.Iterable"]`, `"jsx": "react-jsx"`,
     `"allowImportingTsExtensions": true`, `"resolveJsonModule": true`; include `src` and `test`.
   - `vitest.config.ts` with `test.include: ['test/**/*.test.{ts,tsx}']` and
     `environment: 'node'`. `test` script = `vitest run`. Convert `test/semver.test.ts` and
     `test/updater.test.ts` to vitest.
   - `bundle` and `bundle:release`: sync version → `scripts/build-bridge.mjs` → Tailwind
     (`tailwindcss -i src/ui/styles.css -o resources/styles.css --minify`) → esbuild
     `src/main.tsx` with `--jsx=automatic` (release: also `--minify` and the production define
     from milestone 1).
   - Rename `src/main.ts` to `src/main.tsx`; `resources/index.html` gets `<div id="root">`.
   - Add `resources/styles.css` to `.gitignore` (generated now) and remove it from git.
2. `src/platform/` (see architecture section 8 for which files may import `@neutralinojs/lib`):
   - `paths.ts`: `isWindows()`, `join()`, `dirname()`, `basename()`, `isAbsolute()` handling both
     `/` and `\`; `canonicalFolder(path)`; `dadHome()` (`DAD_HOME`, else `HOME`/`USERPROFILE` +
     `.dad`); `projectKey(folder)`; all exactly as in architecture section 4. Unit-test them with
     Linux and Windows style paths.
   - `shell.ts`: `quotePath()` as in architecture section 3.5. Make `src/updater.ts` use it
     instead of its private `q()`.
   - `fs.ts`: `exists`, `readText`, `writeText` (temp file + rename), `mkdirp`, `list`, `remove`,
     `copyFile`, `sha256File` (for files up to 20 MB only).
   - `proc.ts`: `spawnHelper(path, args)` returning `{ onLine(cb), stderrText(), writeLine(s),
     closeStdin(), kill(), exited: Promise<number|null> }`. Subscribe to `spawnedProcess` before
     spawning and buffer events until the id is known. Split stdout into lines yourself: chunks
     do not end at line boundaries. Reference:
     `/home/toor/projects/docker-agent-desktop/packages/platform-neutralino/src/process.ts`
     (`ProcessRouter`).
   - `env.ts`, `dialogs.ts` (`pickFolder`), `clipboard.ts`, `app.ts` (exit, window close handler).
3. `src/provision/`:
   - `bridge.ts`: resolve the helper path as in architecture section 6 step 3 (honour `DAD_BRIDGE`
     and `DAD_BRIDGE_BASE_URL`).
   - `runtime.ts`: resolve the docker-agent path as in step 4 (honour `DAD_RUNTIME`), running
     `dad-bridge fetch` and reporting progress.
4. `src/runtime/`:
   - Move the agent files: `git mv docs/reference/agents resources/agents` and update every
     place that names the old location (`grep -rn "reference/agents" docs CLAUDE.md`). They are committed files, not build output.
   - `staging.ts`: built-ins only for now. Read them with `fetch('/agents/<name>.yaml')` (check
     `response.ok`; a missing file answers 404) and write them into `projects/<key>/agents/` after
     emptying that folder. Keep the list of built-in names in one constant.
   - `engine-config.ts`: write `engine/config/config.yaml` containing `version: v1`.
   - `supervisor.ts`: builds the helper config (architecture section 3.1; `allowedOrigin` =
     `window.location.origin`; `hostPid` = `Number(window.NL_PID)`, `NL_PID` is a string;
     `envFile` = the `.env` path only if that file exists, else `""`), starts the helper, waits
     for `ready`, exposes `{ state, endpoint: { baseUrl, token } | null, start(), stop(),
     restart() }` with states `stopped | starting | running | stopping | failed`.
5. `src/main.tsx`: the start-up sequence of architecture section 6 with a simple React status
   screen: current step, download progress bar, error text with a Retry button, and when running:
   the folder, the runtime tag and the agent list from `GET /api/agents` (plain `fetch` with the
   helper token for now). With no folder argument: show an "Open folder…" button (native dialog)
   and continue with the chosen folder. Skip the provider step in this milestone.
6. `neutralino.config.json`: set `exitProcessOnClose` to `false`; add `clipboard.writeText` to
   `nativeAllowList`. On `windowClose` (and `DAD_EXIT_AFTER_MS`) stop the supervisor (8 s limit),
   then exit.
7. Log lines (exact text, used by the checks): `bridge: ready port=<n> pid=<pid> runtimePid=<pid>`,
   `runtime: running tag=<tag>`, `agents: <comma-separated names>`, `shutdown: clean`.

Done when:

- [ ] Checks pass; `npm test` runs under vitest including the new path tests.
- [ ] GUI check: the log contains `bridge: ready`, `runtime: running tag=v1.168.1`,
      `agents: assistant,team`, and after the timed exit `shutdown: clean`; the screenshot shows
      the agent list.
- [ ] After that run, `kill -0 <pid>` and `kill -0 <runtimePid>` (from the log line) both fail.
- [ ] A run where the Neutralino process is killed with `kill -9` instead of exiting: both pids
      are gone within 10 s.
- [ ] Helper download path: with `DAD_BRIDGE` unset, `DAD_BRIDGE_BASE_URL="file://$PWD/dist/bridge"`,
      `DAD_RUNTIME` set and an empty `DAD_HOME`: the helper appears in `DAD_HOME/bin/`, its hash
      matches the lock, and the runtime starts.
- [ ] Runtime download path: with `DAD_BRIDGE` set, `DAD_RUNTIME` unset and an empty `DAD_HOME`:
      the runtime is downloaded with visible progress and verified; a second start skips the
      download. (162 MB; run this once, and keep `DAD_EXIT_AFTER_MS` long enough.)
- [ ] `dist/release/resources.neu` is smaller than 1.5 MB.

Check on Windows:

- First start downloads helper and runtime and reaches "Runtime ready".
- No console window flashes or stays open.
- After closing the window, Task Manager shows no `dad-bridge.exe` or `docker-agent.exe`.
- Ending `dad.exe` from Task Manager also ends both within 10 s.
- An install path or project folder containing spaces works.

---

## Milestone 4 — Settings, providers, agent layers (0.1.4)

Goal: first-run provider setup, global and project agents, recent folders.

Steps:

1. `src/stores/settings.ts`: load and save `DAD_HOME/settings.json` (shape in architecture
   section 7). Unknown fields are kept. A missing or unreadable file means defaults.
2. Provider setup screen (`src/ui/setup/ProviderSetup.tsx`), shown at start-up step 5 when
   `provider` is `null` and reachable later from a gear button:
   - Choice 1: a provider from `src/runtime/providers.generated.ts` (port, see `docs/PORTING.md`),
     a model field pre-filled with that provider's default model, and an API key field
     (`type="password"`) when the provider has a key variable.
   - Choice 2: custom OpenAI-compatible endpoint: base URL, model name, optional key.
   - Choice 3 (labelled "Advanced"): use keys already in the environment.
   - Validation: copy only these rules from `validateStarter` in the old
     `packages/agent-client/src/starter/index.ts`: URL must parse, be `http:` or `https:`, and
     carry no user name or password; model name matches `^[\w./:@+-]{1,200}$`; key contains no
     whitespace, quotes, `` ` ``, `$` or `\`. Do not copy the folder check.
   - Save: write `.env` through `dad-bridge write-private` (replace only the line for that
     variable, keep other lines), save `settings.json`, restart the supervisor.
   - Never log the key. Never keep it in a store after saving.
3. `src/runtime/engine-config.ts`: produce `config.yaml`, the `DOCKER_AGENT_DEFAULT_MODEL` value
   and the `envFile` path from the provider setting (table in architecture section 7).
   Unit-test all three provider kinds, with and without a key, and a base URL containing a quote.
4. `src/runtime/staging.ts`: all three layers (architecture section 5). Return for each agent
   `{ name, source: 'built-in' | 'global' | 'project', path }`. Unit-test the merge with an
   in-memory file list: project beats global beats built-in; `.yml` and `.yaml` both accepted;
   other files ignored.
5. Folder chooser: add the recent folders from settings below the "Open folder…" button (most
   recent first, at most 10, missing folders hidden). Record every opened folder in
   `recentFolders`.
6. Status screen: show each agent with its source label; add "Reload agents" (restarts the
   supervisor) and the gear button.

Done when (GUI checks set `DAD_BRIDGE` and `DAD_RUNTIME`):

- [ ] Checks pass, including the new unit tests.
- [ ] With an empty `DAD_HOME`: the screenshot shows the provider setup screen.
- [ ] With a prepared `settings.json` (custom provider) in `DAD_HOME`, the log shows the runtime
      running and `DAD_HOME/engine/config/config.yaml` contains the `endpoint` provider.
- [ ] A file `DAD_HOME/agents/assistant.yaml` with a different description is what the log line
      `agents:` and `GET /api/agents` report, and a file `<folder>/.dad/agents/local.yaml`
      appears as a third agent.
- [ ] After saving a test key through the screen (drive it with `xdotool`, or call the save
      function from a test): `grep -r "<the test key>" .work/home dad.log` finds it only in
      `.work/home/.env`.
- [ ] On Linux `stat -c %a .work/home/.env` prints `600`.

Check on Windows: provider setup saves and the runtime restarts; the folder dialog
opens; recent folders reopen.

---

## Milestone 5 — Chat with tool approval (0.1.5)

Goal: chat with streaming, history, cancel, tool cards and approvals. The ported conversation
components contain tool rendering and the approval panel already, so they come in together.

Steps:

1. Dependencies: `react-markdown`, `remark-gfm`, `rehype-sanitize`, `highlight.js`,
   `@tanstack/react-virtual` (versions from the old `apps/desktop/package.json`).
2. Port `src/sdk/` and `src/client/` with their tests, following `docs/PORTING.md` (transport,
   API client, turn controller with the cancel fixes).
3. Test fixtures:
   - `test/integration/mock-model-server.ts` (port). Scenarios are selected by a `[[name]]`
     marker in the last user message.
   - `test/integration/fixtures/agents/mock.yaml`:

     ```yaml
     agents:
       root:
         model: auto
         description: Test agent
         instruction: You are a test agent.
         sub_agents: [helper]
         toolsets:
           - type: filesystem
           - type: shell
           - type: user_prompt
       helper:
         model: auto
         description: Test helper
         instruction: You are a test helper.
     ```

   - `scripts/mock-model.mjs` and the script `mock-model`: bundle the server with esbuild into
     `.work/mock-model.mjs` (`--bundle --platform=node --format=esm`), start it on port 18765 and
     print the URL. Used by GUI checks.
4. `test/integration/harness.ts` (vitest, Node): starts the mock model server, a temporary
   `DAD_HOME` under `.work/`, a temporary project folder, and `dad-bridge serve` with the real
   runtime (`DAD_BRIDGE`, `DAD_RUNTIME`; skip the suite when unset), `agentsDir` = a copy of the
   fixture folder, provider = the mock endpoint. Tests through `src/client` only:
   - `[[hello]]`: timeline ends with one assistant item with the full text, non-ASCII intact;
   - cancel during `[[slow]]`: turn ends `cancelled`, status is not streaming;
   - cancel immediately after `start()` (before the stream opens): ends `cancelled`, no hang
     (test timeout 5 s);
   - a second `send` while streaming is refused cleanly;
   - history: after a finished turn, `getSession` + `historyToItems` gives the same user and
     assistant text;
   - `[[write]]` + approve: the file exists in the project folder; before approval the turn is in
     `waiting-approval` and the file does not exist;
   - `[[write]]` + reject: the file does not exist and the turn ends without hanging;
   - `[[shell]]` + approve: the marker file exists (the command `echo shell-ran > shell-marker.txt`
     works in PowerShell and in sh);
   - `[[ask]]` + answer: the turn completes.
   Add this suite to the CI matrix job from milestone 2 on both systems.
5. `src/stores/runtime.ts` (wraps the supervisor, holds the API client and agent list),
   `src/stores/toasts.ts` (port) and `src/stores/conversations.ts` (port, reduced; see
   `docs/PORTING.md`). The session list shows every session of this folder's `sessions.db`;
   there is no filtering by folder string.
6. `src/runtime/chats.ts`: read and write `projects/<key>/chats.json` (architecture section 5).
7. UI (`src/ui/chat/`, port per `docs/PORTING.md`): session list with "New chat" (agent picker:
   name, description, source label; default from settings), conversation view with Markdown,
   tool cards, approval panel (Approve, Always allow this tool, Reject with optional reason;
   Alt+Y / Alt+N), question card, composer with Send (Enter) / newline (Shift+Enter) / Stop.
8. Creating a chat: `POST /api/sessions` with `working_dir` = the canonical folder string; store
   the chosen agent in `chats.json`. A chat without an entry (or whose agent is gone) shows the
   agent picker in place of the composer until the user chooses.
9. Errors: an `error` event or a failed request shows as a red item in the timeline with the
   message; the composer becomes usable again.
10. Log lines: `chat: turn started session=<id> agent=<name>`, `chat: turn ended status=<status>`,
    `chat: approval requested tool=<name>`.

Done when:

- [ ] Checks pass; the integration suite passes locally and on both CI systems.
- [ ] GUI check against `npm run mock-model` (type `[[hello]] hi` with `xdotool`): the screenshot
      shows the user message and the streamed reply with `naïve wörld 🚀` intact; the log has both
      chat lines.
- [ ] GUI check with `[[write]] go`: the screenshot shows the approval panel; after Alt+Y the file
      exists in the project folder.
- [ ] A second run on the same folder lists the chat with its generated title, shows its history,
      and sends a follow-up message with the agent recorded in `chats.json`.
- [ ] Open folder A, create a chat; open folder B: A's chat is absent in B and still present in A.
- [ ] A mock reply containing `<script>` and `<img onerror>` renders as text or is removed and
      nothing executes (add the scenario to the mock and keep a test for the Markdown component).

Check on Windows: send a message to the mock model and get a streamed reply (check by log lines and by the session history through the API);
Stop works; non-ASCII text is intact; approve a file write and a shell command.

---

## Milestone 6 — Teams and chat management (0.1.6)

Goal: the default team is usable, and chats can be managed.

Steps:

1. Per-chat "Auto-approve tools" switch (`POST /api/sessions/:id/tools/toggle`), off by default,
   with a clear warning text. Its state is shown in the chat header.
2. `max_iterations_reached`: show "The agent reached its step limit" with Continue (`approve`)
   and Stop (`reject`).
3. Teams: items produced by a sub-agent show the sub-agent's name; a delegation
   (`transfer_task`) is shown as one collapsible group. Approvals requested by a sub-agent appear
   in the same panel and are answered on the root session (the ported turn controller does this).
4. Session list: rename and delete (with confirmation; also remove the entry from `chats.json`).
5. Token usage in the chat header: input, output and cost from the latest `token_usage` event of
   the root session; show "unknown" when no event has arrived, never zero.
6. Integration tests: `[[delegate]]` (the sub-agent `helper` produces text attributed to it);
   auto-approve on + `[[write]]` (file exists without an approval call); auto-approve off again
   (turn waits); rename and delete through the client.

Done when:

- [ ] Checks pass; the new integration tests pass on both CI systems.
- [ ] GUI check with `[[delegate]] go` on the fixture agent: the screenshot shows the sub-agent's
      name on its output.
- [ ] With auto-approve off, no tool runs without a click or key press (covered by the
      `waiting-approval` test from milestone 5 still passing).

Check on Windows: the fixture agent delegates to `helper` against the mock
model and the history shows the sub-agent's output; rename and delete a chat.

---

## Milestone 7 — Hardening (0.1.7)

Goal: nothing new; make daily use safe.

Steps:

1. Runtime stopped unexpectedly (`runtime-exit` or helper exit): chats show "The runtime stopped"
   with a Restart button; a turn that was running is marked `disconnected`; after restart the
   history is reloaded from the server.
2. Start-up failures each have a specific message and a Retry button: no network for a download,
   checksum mismatch, helper cannot start, runtime did not become ready in 30 s (show the last
   20 lines of `runtime.log`), agent file invalid (docker-agent's error text and the file name).
3. Closing the window while a turn is running asks for confirmation.
4. Two windows on the same folder: allowed; both use the same `sessions.db`. Add an integration
   test that runs two helpers on one database, runs a turn in each, and checks both sessions are
   listed by both. If it fails with database-busy errors, record it in `docs/PROGRESS.md` and switch to one window per folder (the second window shows "This folder is already open in another DAD window").
5. Long streams: run the `[[flood]]` mock scenario (1,000 deltas) and a 5,000-delta variant in an
   integration test; assert the turn completes and the reducer's retained raw event count stays
   at or below its cap.
6. Folder edge cases, each with a test or a recorded manual check: path with spaces, path with
   non-ASCII characters, a folder name containing `..` (docker-agent refuses it: show a clear
   message), a read-only folder.
7. Update safety with the helper: confirm an available update is deferred while another window is
   open (milestone 1), and that after an update the new app version fetches its new helper build.
8. `README.md`: what DAD is, install, first run, where files live (`~/.dad` layout), how to add a
   global or project agent, known limits (architecture section 10), development and release.
9. Review every file under `src/` for leftovers: unused ported code, `console.log`, TODO comments.

Done when:

- [ ] Checks pass on both CI systems.
- [ ] Each item above has a test or a recorded manual result in the milestone report.
- [ ] `grep -rn "TODO\|FIXME\|console.log" src/` is empty or every hit is justified in the report.

Check on Windows: a scripted session against the mock model (several chats,
approvals through the API, close and reopen), and the update from 0.1.6 to 0.1.7.

---

## Milestone 8 — Release (0.2.0)

1. Run the whole of milestones 1–7 "Done when" and "Check on Windows" lists once more against
   0.1.7 installed from the release (fresh install and updated install, both systems). Fix what
   fails as 0.1.x releases.
2. Update `README.md` and the status table.
3. Release with `npm run release -- 0.2.0`.
4. Confirm a fresh install of 0.2.0 on both systems reaches a working chat against the mock
   model, and write the final report in `docs/PROGRESS.md`: what works, what was not verified
   (window layout on Windows, real providers), known limits.

## After 0.2

Not planned here. Candidates, in the order the user described: port further functions of the old
project (agent editor, model management, MCP, skills), then close gaps found in real use, then a
public release.
