# Roadmap: v0.2.0 → v0.3.0

v0.2.0 is released and in daily use: one window per folder, provider setup, chat with the default
agent or team, tool approval, history. The finished plan is kept in `docs/ROADMAP-0.2.md`; its
section "Checks used in every milestone" (GUI check, mock model, scratch folder) still applies.

v0.3.0 makes DAD comfortable for a full working day:

> Fix what the 0.2 review found. Give the composer the controls a working session needs (model,
> attachments, steering, permission mode). Manage agents from the app instead of a file manager.
> Find, branch and export chats. Keep docker-agent and DAD itself up to date without surprises.

Read first: `CLAUDE.md`, `docs/ARCHITECTURE.md`, `docs/DOCKER-AGENT-FACTS.md`, `docs/PORTING.md`,
`docs/WINDOWS-TESTING.md`. The working rules, the release procedure and the autonomous mode in
`CLAUDE.md` apply; the user approved the 0.2.x and 0.3.0 releases in advance on 2026-12-03.

`docs/ARCHITECTURE.md` section 10 lists what was out of scope for v0.2. This roadmap brings these
items in: attachments, steering and follow-up queues, session forking, a light agent manager
(not a visual editor). Everything else in that list stays out. When a milestone changes the
design (new helper sub-command, new file in `DAD_HOME`), update `docs/ARCHITECTURE.md` in the
same commit.

| Milestone | Version | Status |
|---|---|---|
| 1. Fix what the review found | 0.2.1 | released 2026-12-03 |
| 2. Composer: model, permission mode, steering, attachments | 0.2.2 | released 2026-12-03 |
| 3. Agents screen | 0.2.3 | released 2026-12-03 |
| 4. Chats: search, branch, export, links, folders | 0.2.4 | released 2026-12-03 |
| 5. Staying current: updates and the docker-agent pin | 0.2.5 | released 2026-12-03 |
| 6. Hardening and release | 0.3.0 | released 2026-12-03 |

Testing must not slow development down. Per milestone: tests for the code that changed, the
automated suites, and one GUI pass on each system for the new features. No long-running tests in
the release path; anything that takes more than about 10 minutes is optional and runs separately
(see "Optional, outside the release path" at the end).

Every milestone ends with: `npm run typecheck`, `npm test`, `go vet ./... && go test ./...` in
`bridge/`, `npm run build`, the integration suite on both CI systems, the Linux GUI check, and
its "Check on Windows" list on the lab machine.

Real-model checks: besides the mock model, use the user's development endpoint
(`.work/dev-llm.env`, custom provider) for one end-to-end run per milestone where the milestone
changes what is sent to the model.

---

## Milestone 1 — Fix what the review found (0.2.1)

Goal: no new features. Each item gets a failing test first where a test is possible.

### Helper (`bridge/`)

| # | Defect | Fix |
|---|---|---|
| H1 | `fetch` writes to the fixed name `<out>.part` with truncate and hashes the network stream, not the file. Two windows downloading docker-agent on first run corrupt each other's file, and a damaged file can be renamed into place as "verified" (`fetch.go:84-108, 142-152`). | Write to a unique temporary file in the same folder, `Sync`, re-hash the file from disk, then rename. If `<out>` already exists with the right hash, succeed without downloading. Update architecture section 3.2. |
| H2 | After docker-agent dies, the helper may never notice: `cmd.Wait()` and the stdout scan block while any grandchild still holds the inherited pipe (`runtime.go:157-189`). The app then shows "running" and every request fails. | Give the child real files: stderr straight to the log file, stdout through an `os.Pipe` whose write end is closed after `Start`; call `Wait` immediately; scan stdout in its own goroutine. |
| H3 | Linux: stopping kills only docker-agent's process group. Shell-tool commands and background jobs run in their own groups and survive (`proc_unix.go:31-43`). Hard-killing the helper orphans them too. | Before signalling, collect all descendants by walking `/proc` (parent pid chain), then SIGTERM, wait 5 s, SIGKILL every collected pid. Ignore SIGPIPE so the helper always reaches its cleanup. Test with an agent run that starts `sleep 300` through the shell tool: after stop, no `sleep` is left. Same test on Windows (Job Object should already cover it). |
| H4 | The stdin and `hostPid` lifelines start only after `ready`. Closing the window during the up-to-30 s start leaves helper and docker-agent running (`runtime.go:263-330`). | Start both watchers before starting docker-agent and include them in the start-up `select`. |
| H5 | `fetch` has no timeout, no stall detection and ignores signals and stdin; a stalled download hangs forever. | Response-header timeout, cancel after 30 s without bytes, cancel on signal or stdin end, remove the temporary file on every exit path. The app shows "The download stalled" with Retry. |
| H6 | `DOCKER_AGENT_AUTO_UPDATE` passed in the config `env` is not removed (`runtime.go:92-104`). | Drop it from the merged environment, case-insensitive on Windows. |
| H7 | `runtime.log` is created world-readable (0644) and is truncated only at start; it holds prompts and paths. | Create with 0600 in a 0700 folder. While running, when it passes 5 MB keep the last 1 MB. |
| H8 | `write-private`: no retry when the rename fails on Windows; a killed run leaves `.dad-private-*` files with keys. | Retry the rename 5 times, 100 ms apart; delete stale `.dad-private-*` files older than one minute at start. |
| H9 | A cancelled upstream request is answered with an implicit 200 and empty body (`proxy.go:46-49`). | Write status 499. |

Add the missing tests named in the review: `hostPid` disappearing, SIGTERM and SIGHUP, stop
during start-up, the 30 s start-up timeout, `runtime-exit` after `ready`, concurrent `fetch` to
one target, a stalled download, an https redirect.

### App (`src/`)

| # | Defect | Fix |
|---|---|---|
| A1 | The webview stream keeps the whole response of a turn as one growing string (`XMLHttpRequest.responseText` in `src/client/transport.ts`). A long turn with large tool output stays in memory until the turn ends. | Measure first: run the `[[big]]` scenario and a 20 MB variant in the GUI and record the peak memory of the WebKit process (Linux) and `msedgewebview2` (Windows). Then test whether WebView2 delivers `fetch` streams correctly (the `[[write]]` approval case that failed on WebKitGTK); if it does, use `fetch` streaming on Windows and keep `XMLHttpRequest` only on WebKitGTK. Record the numbers in `docs/PROGRESS.md`; if Linux exceeds 300 MB for the 20 MB stream, list it under "Open problems". |
| A2 | `chats.json` and `settings.json` are read-modify-write without a lock. Two windows changing them at the same moment lose one change. | A lock file per target (`<file>.lock`, created with exclusive create through a new helper sub-command or `filesystem.createDirectory` as an atomic primitive), held only for the read-modify-write, stale after 5 s. Unit-test with two interleaved writers. |
| A3 | Updates are only checked at start. A window left open for days never updates, and with several windows open the update is always deferred. | Milestone 5. |
| A4 | Old helper builds accumulate in `~/.dad/bin` (about 6.5 MB per release). | At start, after the current helper is resolved, delete other `dad-bridge-*` files older than 7 days that no running process uses (ignore delete errors). |
| A5 | Token usage shows "unknown" after reopening a chat. | The session object from `GET /api/sessions/:id` carries `input_tokens`, `output_tokens` and cost fields; show those until a live usage event arrives. Verify the field names in `src/sdk/` first. |
| A6 | There are no automated tests of React components except Markdown. | Add component tests (vitest + `react-dom/server` render or `@testing-library/react` with `jsdom`) for: Composer (send, stop, disabled states), ApprovalPanel (three actions, keyboard), SessionList (select, rename, delete confirm), AgentPicker. New dev dependencies allowed: `@testing-library/react`, `jsdom`. |
| A7 | Catalog providers were never run with a real key. | Cannot be closed without a key. Add a unit test that the generated config and environment for every catalog provider with a key variable are well-formed, and keep the limit in the README. |

Done when:

- [x] Every row above has a test that failed before the fix and passes after, or a written reason
      why no test is possible.
- [x] Linux: a chat that runs `sleep 300` through the shell tool, then the window is closed: no
      `sleep`, `docker-agent` or `dad-bridge` process is left within 10 s. Same after `kill -9` of
      the app.
- [x] Two windows started at the same moment with an empty `DAD_HOME` both reach "running" and
      the docker-agent binary's hash matches the lock (run 5 times).
- [x] `stat -c %a` of `runtime.log` prints `600`.

Open problems:

- A1, Linux: streaming 20 MB of tool output in one turn raised the WebKitWebProcess RSS from
  277 MB to a peak of 951 MB (2 MB: 280 → 319 MB); it fell back to 316 MB after the turn.
  WebKitGTK withholds `fetch()` stream data, so the webview keeps reading with XMLHttpRequest,
  whose `responseText` holds the whole response. Not blocking: the app stays usable and the memory
  is returned. Windows uses `fetch()` streaming since 0.2.1.

Check on Windows: the `sleep`-equivalent (`Start-Sleep 300` through the shell tool) is gone after
close and after ending `dad.exe`; two simultaneous first starts; saving a key while a chat is
streaming (H8).

---

## Milestone 2 — Composer: model, permission mode, steering, attachments (0.2.2)

Goal: the controls needed during a working session. All four exist in docker-agent's API; the
old project has code for each (see `docs/PORTING.md` for the porting rules).

Steps:

1. **Model per chat.** `GET /api/sessions/:id/models` (available after the chat's first turn)
   lists the selectable models; the run request accepts `model`. Add a model menu to the chat
   header: "Default (<name from settings>)" plus the listed models with a search field. The
   choice is stored per chat in `chats.json` (change its value shape to
   `{ "agent": "...", "model": "..." }`, reading the old string form too) and sent with every
   run. A model the provider rejects shows docker-agent's error in the timeline.
2. **Permission mode per chat.** docker-agent has safety policies `strict`, `balanced`,
   `restricted`, `autonomous` (`PATCH /api/sessions/:id/safety-policy`). Before building UI, read
   `pkg/` in the pinned source and write into `docs/DOCKER-AGENT-FACTS.md` what each policy asks
   for and what it lets through, verified with the mock scenarios `[[write]]`, `[[shell]]` and a
   read-only tool call. Then replace the on/off auto-approve switch with a menu of the policies,
   each with a one-line description taken from those facts. "Ask for everything" must be
   available if docker-agent supports it; v0.2 lets read-only tools run without asking.
3. **Steering and follow-up.** While a turn runs, the composer stays enabled with two actions:
   "Steer" (`POST /steer`, read by the agent at its next step) and "Queue" (`POST /followup`, runs
   after the turn). Show queued messages as pending items in the timeline. Port from the old
   `Composer.tsx` and `stores/conversations.ts` (`ComposeMode`).
4. **Attachments.** Port `packages/agent-client/src/controller/attachments.ts` and the composer's
   attachment row: attach files through the native file dialog and by pasting an image; text files
   go as `document` parts with inline text, images as `image_url` data URLs, size limit 10 MB per
   file and 32 MB per request (the server's default request limit). Reading the file uses
   `src/platform/fs.ts`; no path reaches a command line. Show attachments on the user message in
   the timeline and in history.
5. Integration tests through `src/client`: run with a `model` override reaches the mock with that
   model name; each safety policy against `[[write]]`; steer during `[[slow]]` (the mock records
   the steering text in a later request); follow-up runs after the turn; a text attachment and an
   image attachment arrive in the mock's request body.

Done when:

- [x] The integration tests pass on both CI systems.
- [x] GUI check: model menu, policy menu and an attached file are visible in screenshots; the
      mock's request log shows the chosen model and the attachment.
- [x] One real run on the development endpoint with model `evilbrain` chosen in a chat whose
      default is `brain`: the endpoint's reply names or logs that model.
- [x] `docs/DOCKER-AGENT-FACTS.md` has the safety-policy section marked **[run]**.

Check on Windows: the same four features through UI Automation against the mock; a file
attachment from a path with spaces.

---

## Milestone 3 — Agents screen (0.2.3)

Goal: manage agent files from the app. This is a manager, not a visual editor: YAML stays the
format and is edited as text.

Steps:

1. A third main view "Agents" (button in the sidebar header): the list of agents with source
   label, description, model line and sub-agents (from `GET /api/agents/:id`), and for a selected
   agent its YAML shown read-only with highlighting.
2. Actions:
   - **Customize** (built-in or global agent): copies the file to `~/.dad/agents/` or to
     `<folder>/.dad/agents/` (the user chooses) and selects the copy. This is the only case where
     DAD creates `.dad` in a project; say so in the confirmation.
   - **New agent**: asks for a name (file-name safe), a one-line description, and "single agent"
     or "team"; writes a file from a template based on the built-ins.
   - **Edit**: a plain text area with the YAML, Save and Cancel. Save writes the file, restarts
     the runtime, and if docker-agent rejects the file shows its error next to the editor and
     keeps the text. No schema forms.
   - **Open in editor**: opens the file with the system's default program through a new helper
     sub-command `dad-bridge open --path <file>` (executes `xdg-open` / `cmd /c start` with the
     path as one argument, no shell string). Only files under `DAD_HOME/agents` or
     `<folder>/.dad/agents` are accepted.
   - **Delete** (global and project agents, with confirmation) and **Reveal folder**.
   - **Default agent**: sets `defaultAgent` in settings, and optionally a per-folder default in
     `projects/<key>/project.json`.
3. Chats that use an agent whose file changed keep running on the old definition until the
   runtime restarts; after a save DAD restarts it and says so. A restart while a turn is running
   asks first.
4. Validation without a restart loop: before replacing the staged file, start the check through
   docker-agent's CLI if the pinned version offers a non-interactive validation
   (`docker-agent debug config <file>`; verify in the source and record it in the facts file).
   If it exists, use it for Save and show errors without touching the running runtime.

Done when:

- [x] Unit tests for the template writer and the allowed-path check of `open`.
- [x] Integration test: an agent file written through the same functions the screen uses is
      listed after restart; an invalid file yields docker-agent's message and leaves the previous
      staged set running.
- [x] GUI check: Customize the built-in `assistant` into the project, change its description in
      the editor, save: the agent list shows the new description with the label "project".

Check on Windows: Customize, Edit and Save with a folder path containing spaces; Open in editor
starts Notepad (process appears).

---

## Milestone 4 — Chats: search, branch, export, links, folders (0.2.4)

Steps:

1. **Search** in the chat list: filter by title as you type; a second mode searches message text
   by loading sessions on demand (cap at the 200 most recent, show progress).
2. **Branch from a message**: on a user message, "Branch from here" (`POST /fork` with the
   message ordinal, already computed by the ported history code) creates a new chat with the
   history up to that message and the same agent, and puts the message text in the composer.
3. **Export**: a chat to Markdown (user and assistant text, tool calls as collapsed blocks) saved
   through the native save dialog.
4. **Links**: open http and https links from model output in the system browser through
   `dad-bridge open --url <url>` (same rules as in milestone 3: one argument, no shell; refuse
   anything that is not http or https, show the full address in a confirmation the first time per
   host in a session).
5. **Folders**: "Open another folder…" starts a new DAD window on the chosen folder (spawn the
   app's own executable with the folder as argument); the folder name in the sidebar is a menu
   with the recent folders.
6. **Changed files**: after each turn, when the folder is a Git repository, show "N files
   changed" in the chat header with a list (path and +/- counts) from `git status --porcelain`
   and `git diff --numstat`, run through a helper sub-command `dad-bridge git` that accepts only
   these two fixed argument sets and the working folder. A full diff viewer is not part of 0.3.

Done when:

- [x] Unit tests: export formatting; URL acceptance rules; `git` output parsing.
- [x] Integration tests: fork produces a session whose history ends before the chosen message;
      `dad-bridge git` refuses any other argument.
- [x] GUI check: search finds a chat by a word from its text; a branched chat shows the shortened
      history; after a `[[write]]` turn in a Git folder the header shows "1 file changed".

Check on Windows: links open the default browser (process appears); "Open another folder" opens a
second window; export writes the file.

---

## Milestone 5 — Staying current: updates and the docker-agent pin (0.2.5)

Steps:

1. **Update check while running**: every 6 hours and when the window regains focus after more
   than an hour. If a newer version exists, show a small "Update available" button. Clicking it
   (or closing the last window) applies it when no turn is running in any window; with other
   windows open it explains which must be closed. Start-up behaviour stays as it is.
2. **About and logs**: a menu entry showing the DAD version, helper version, docker-agent tag,
   the paths of `DAD_HOME` and the log files, with "Open log folder" and "Copy diagnostics"
   (versions, system, last 50 log lines with keys redacted by the ported `redact` code).
3. **Compatibility workflow** (`.github/workflows/runtime-compat.yml`, daily and on demand): if a
   newer docker-agent release exists than the pin, download it (digest from the release API), run
   the helper and client integration suites against it on both systems, and open or update one
   issue in this repository titled "docker-agent <tag>: compatible" or "…: failing" with the test
   summary. It never changes the pin by itself.
4. **Bump procedure** in `docs/DOCKER-AGENT-FACTS.md`: change `src/runtime.lock.json`, re-verify
   every **[run]** fact with the script that produced it (collect these checks into
   `scripts/verify-facts.mjs` now), regenerate `src/sdk/` and `known-types.generated.ts` from the
   new tag, run all suites, release.
5. If a newer docker-agent release exists when this milestone is reached, perform the bump once
   following that procedure.

Done when:

- [x] Unit tests for the periodic-check decision (reuse `planUpdate`).
- [x] Built copy with a newer manifest appearing while it runs: the button appears, and applying
      it restarts into the new version (Linux and Windows).
- [x] The compatibility workflow ran once on GitHub (manual trigger) and produced its issue or a
      "pin is current" result.
- [x] `node scripts/verify-facts.mjs` passes against the pinned binary on Linux.

---

## Milestone 6 — Hardening and release (0.3.0)

1. One regression pass on copies installed from the releases (fresh and updated, both systems):
   start, provider setup, one chat per new feature of milestones 2–5, close, reopen. Do not
   repeat every earlier check list; the per-milestone checks already ran.
2. A 10-minute soak on Linux with the mock model: a script sends a turn every 15 s across three
   chats including `[[write]]` approvals; record memory of the app, helper and docker-agent at
   start and end. Growth above 200 MB in any of them goes to "Open problems" with the numbers.
   This does not block the release unless the app becomes unusable.
3. Update `README.md` (features, known limits), `docs/ARCHITECTURE.md` section 10 (now "Not in
   v0.3"), and the status table.
4. Release 0.3.0 and write the final report in `docs/PROGRESS.md`.

## Optional, outside the release path

These never block a release. Run them in the background or in a separate session while other
work continues, and record results in `docs/PROGRESS.md`:

- A two-hour soak with the mock model (same script as the 10-minute one), on Linux and Windows.
- Memory measurement with a 20 MB stream (milestone 1, item A1) if it was not done there.
- A full repeat of all "Done when" and "Check on Windows" lists against the released 0.3.0.

## After 0.3

Candidates for 0.4, to be planned after real use of 0.3: a full diff viewer and file browser, MCP
server management, a skills list, session cost history, visual agent editing (schema forms and
graph from the old project's Agent Studio), macOS.
