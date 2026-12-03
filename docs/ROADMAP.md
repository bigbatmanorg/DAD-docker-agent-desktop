# Roadmap: v0.3.0 → v0.4.0

v0.3.0 is released. Its finished plan is kept in `docs/ROADMAP-0.3.md`, and the 0.2 plan in
`docs/ROADMAP-0.2.md`. The section "Checks used in every milestone" in `docs/ROADMAP-0.2.md`
(GUI check, mock model, scratch folder) still applies.

v0.4.0 has two goals:

> First make the 0.3 core solid: close every defect the 0.3 review found, without adding
> features. Then let one window work on several folders, with each folder's chats grouped under
> it in the sidebar.

The defects are listed with their ids (T1, B1, U1, …), locations and evidence in
`docs/REVIEW-0.3.md`. That file is the defect list for milestones 1–3; this roadmap only assigns
the defects to milestones and states when each milestone is done. When a fix turns out different
from the review's suggestion, write the reason into `docs/PROGRESS.md` as rule 3 asks.

Read first: `CLAUDE.md`, `docs/ARCHITECTURE.md`, `docs/DOCKER-AGENT-FACTS.md`,
`docs/REVIEW-0.3.md`, `docs/WINDOWS-TESTING.md`.

**Design change, approved by the user on 2026-12-03:** milestone 5 replaces "one window = one
folder" (architecture section 2) with "one window = a list of folders, one helper and one
docker-agent per folder in use". Every other part of the design stays: the helper, its
sub-commands, `DAD_HOME/projects/<key>/` and the agent layers. Milestones 1–4 must not change
the design. Milestone 4 changes internal structure only.

**Releases:** the user extended the advance approval in `CLAUDE.md` ("Releasing") to every
release in this roadmap, up to v0.4.0, on 2026-12-03.

| Milestone | Version | Status |
|---|---|---|
| 1. Test baseline and security | 0.3.1 | released 2026-12-03 |
| 2. Turn and approval state, crash containment | 0.3.2 | released 2026-12-03 |
| 3. Shared files, small losses, memory | 0.3.3 | released 2026-12-03 |
| 4. One runtime object per folder (no visible change) | 0.3.4 | released 2026-12-03 |
| 5. Several folders in one window | 0.4.0 | released 2026-12-03 |

The testing rules of the 0.3 roadmap still apply:
- Per milestone: tests for the code that changed, the automated suites, and one GUI pass on each
  system for what changed.
- No long-running tests in the release path.
- Every fix starts with a test that fails because of the defect, or a written reason why no test
  is possible.

Every milestone ends with:
- `npm run typecheck`, `npm test`, and `go vet ./... && go test ./...` in `bridge/`
- `npm run build`
- the integration suite on both CI systems
- the Linux GUI check, and the milestone's "Check on Windows" list on the lab machine

---

## Milestone 1 — Test baseline and security (0.3.1)

Goal: a green local test run that means something, and no way for an opened folder to run code
without the user's approval.

| Id | Work |
|---|---|
| T1 | Make `npm test` pass on the development machine. Install Node 22 from nodejs.org (rule 14), set `engines.node` in `package.json` to the version jsdom's undici actually needs, and make `npm test` fail early with a clear message on an older Node. CI already uses 22. |
| B1 | `dad-bridge git`: run with `-c core.fsmonitor=false`, `-c core.hooksPath=<empty folder>` and no external diff or textconv (`--no-ext-diff --no-textconv` for `numstat`). The Go test plants an fsmonitor command and a hook in a scratch repository and checks that neither runs. Update architecture section 3.4b. |
| B4 | The updater's installer command takes the installer URL from an environment variable (as with `DAD_VERSION`), never spliced into the `sh -c` or PowerShell string. Unit-test the command text: it must not contain the URL. |
| S2 | Project agent layer (`<folder>/.dad/agents`): the first time a folder with project agents is opened, ask "This folder has its own agents (names). Use them?" before staging them. Store the answer in `projects/<key>/project.json` (`projectAgents: "allow" \| "deny"`). The Agents screen shows the choice and can change it. Update architecture sections 4 and 5. |

Done when:

- [x] `npm test` exits 0 on this Linux machine, and the component tests run (none skipped
      because their worker failed).
- [x] The B1 Go test fails before the fix and passes after it, on Linux CI and Windows CI.
- [x] B4: unit test passes; a built copy updating through the installer path (Linux) still works.
- [x] S2: GUI check with a folder that contains `.dad/agents/assistant.yaml`: the question
      appears; "deny" stages only built-in and global agents; "allow" shows the project label.

Check on Windows: B1 with a planted fsmonitor (no process starts, checked with Process Monitor or
a marker file); the installer path of the Update button still updates (B4).

---

## Milestone 2 — Turn and approval state, crash containment (0.3.2)

Goal: no stuck prompts, spinners or badges, and no blank window from bad model output.

| Ids | Work |
|---|---|
| U1, U13 | Approval panel: focus once on mount. Only the first (or focused) panel reacts to Alt+Y / Alt+N. |
| U2, U5, U12 | Every status change goes through `RunState` methods, with no direct `status` assignments in `turn.ts`. When the transport ends without `stream_stopped`: clear approvals, the iteration limit and elicitations, and show panels only while the turn is active. After Stop, keep polling `/status` until the runtime is idle, or show `unknown` with a Refresh action. Reset `lastError` on the root `stream_started`. |
| U9, U10, U11 | Move the hook above the early return in `ConversationView`. Give each turn a generation token so a turn from before `reset()`/`remove()` cannot re-create an entry. Clear `resetModel` only after the stream has opened. |
| U4 | Type-check the arguments in `TimelineItems`/`DiffView`. Add a top-level React error boundary (with "Copy diagnostics" and "Reload window") and one per timeline row. |
| U3 | One `restartRuntime(reason)` in `main.tsx` used by Reload agents, provider save, the Restart button and the Agents screen. It asks while a turn runs and tolerates rejected agent files the way the Agents screen does. |

Done when:

- [x] Component tests use real typing (`@testing-library/user-event`, a new dev dependency
      allowed by this roadmap): typing a reject reason keeps every character; one Alt+Y with two
      pending approvals approves one.
- [x] Reducer and turn tests: Stop during a pending approval leaves no approval; a slow cancel
      ends in `cancelled` or `unknown`, never `cancelling` without Stop; a follow-up after an
      earlier error ends `finished`.
- [x] Component test: `edit_file` with `edits:[null]` and `newText: 1` renders without throwing;
      a thrown row shows the row-level fallback.
- [x] Integration test: Reload agents while `[[slow]]` runs asks first; cancel keeps the turn.
- [x] GUI check: reject with a typed reason during `[[write]]`; Stop during `[[write]]` approval;
      the composer has focus afterwards.

Check on Windows: reject with a typed reason; Stop during an approval; Reload agents during a
turn asks first.

---

## Milestone 3 — Shared files, small losses, memory (0.3.3)

Goal: several windows and long working days do not lose settings, drafts or memory.

| Ids | Work |
|---|---|
| B2 | `filelock.ts`: write an owner id into the lock and remove only our own lock. Break a stale lock by rename-then-remove. Check the timeout on every iteration and sleep after a failed removal. |
| B3 | `settings.ts`: inside the lock only a missing file means defaults; any other read or parse error fails the update and keeps the file. |
| B6, B10 | Each window stages into its own folder `projects/<key>/agents-<hostPid>`, removes it on stop, and at start removes those whose pid is no longer running. A failed staging run removes its partial folder. Update architecture section 4. |
| B5 | Windows: the agent merge map is keyed by lower-case name, and the later layer wins as before. |
| B7 | `Supervisor.stop()` waits for the exit event (short limit) after `exit` before reporting `stopped`. |
| B8 (first half) | Linux stop: before SIGKILL, check each collected pid's start time (`/proc/<pid>/stat` field 22) against the one recorded when it was collected. |
| B9 | Linux path helpers treat only `/` as a separator. |
| U6 | A follow-up answered `queued_idle` stays visible, marked "goes with your next message". |
| U7 | Unsent text and attachments are kept per chat in the store (the `drafts` map) across chat switches. |
| U8 | "Branch from here" matches the message by position or message id, not by text. |
| U14, U15 | The New-agent form always leaves the busy state; "Runtime restarted" only when it did. A second confirmation dialog settles the first (as cancelled). |
| U16 | Drop `RunState.log` once a turn ends. Cap `pastStates`. Evict history of chats not opened for a while (it reloads on open). Clear `textCache` when the runtime restarts. |

Done when:

- [x] `filelock.test.ts` covers the stale-lock race of two writers, a holder whose lock was
      broken, and a lock that cannot be removed (the call times out instead of spinning).
- [x] Settings test: a corrupt `settings.json` makes `update()` fail and leaves the file as it was.
- [x] Two windows on one folder started 1 s apart both reach "running" with all agents listed
      (5 runs, Linux and Windows).
- [x] Unit and component tests for U6, U7, U8, U14, U15, B5, B9.
- [x] Soak (10 minutes, the 0.3 script): WebKit growth smaller than in the 0.3.0 report, with
      the numbers recorded.

Check on Windows: two windows on one folder; `Assistant.yaml` in `DAD_HOME\agents` next to the
built-in `assistant` starts normally; a draft survives a chat switch.

Not planned (accepted, recorded in `docs/REVIEW-0.3.md`):
- B11, log rotation can garble a line.
- S3, the runtime token is visible to other users of the same Linux machine (architecture
  section 9 assumes one user).
- The second half of B8: shell jobs survive a SIGKILL of the helper on Linux. Add it to "Open
  problems" here.

Open problems:

- B8, second half (accepted, not planned): when the helper itself is SIGKILLed on Linux, shell
  jobs that docker-agent started in their own process group or session survive; docker-agent dies
  through `Pdeathsig`, but the helper gets no chance to walk `/proc`. On Windows the Job Object
  covers this case.

---

## Milestone 4 — One runtime object per folder, no visible change (0.3.4)

Goal: prepare milestone 5 with the window still showing one folder. Nothing visible changes;
the suites and the GUI check must behave exactly as before.

1. **`ProjectRuntime`** (`src/runtime/project-runtime.ts`): a class that owns one folder's
   supervisor, busy flag, `projectDir`, staged agents, API client and state. It provides
   `start()`, `restart(reason)` and `stop()`. Move these out of the module globals in `main.tsx`.
   `listAgents`/`checkAgents` use `DockerAgentApi` instead of raw `fetch`. Write unit tests with
   a fake supervisor.
2. **Per-folder stores:** `stores/runtime.ts` holds `projects: Record<folder, …>`.
   `stores/conversations.ts` keeps `sessions`, `chats`, and `changes` per folder.
   `selected` becomes `{ folder, sessionId }`, and each `open` entry records its folder, so its
   turn uses that folder's API. `reset(folder)` touches only that folder. The "turn running"
   check is one function over all folders (it is written three times today). The UI still
   passes the one open folder.
3. **Chat list cache:** `chats.json` entries gain `title` and `updated`, written when a chat is
   created, renamed, or finishes a turn. They are read without a running runtime. The 0.2
   (string) and 0.3 (`{agent, model}`) shapes are still read. Update architecture section 4.

Done when:

- [x] All existing unit, component and integration tests pass unchanged (apart from imports and
      type names).
- [x] New unit tests: `ProjectRuntime` start/restart/stop with a fake supervisor; two folders in
      the stores do not see each other's sessions; `reset(a)` keeps folder `b`'s running turn;
      `chats.json` with all three shapes.
- [x] GUI check identical to the 0.3.0 regression list (one chat per feature) on Linux.

Check on Windows: the 0.3.0 regression list on the lab machine (chat, approval, Agents screen
Customize + Save, Branch, close with no helper or docker-agent left).

---

## Milestone 5 — Several folders in one window (0.4.0)

Goal: the sidebar lists folders, each with its own chats under it; any chat of any folder can be
opened in the same window.

Design (update architecture sections 2, 4, 7 and 8 in the first commit of this milestone):

- A window keeps a list of folders. Each folder has its own helper and docker-agent, started when
  the folder is expanded or one of its chats is opened. The reason (from the facts file) is that
  docker-agent takes `AGENTS.md` and the environment information from the server's
  `--working-dir`, and the agents folder and session database are per process. One shared
  docker-agent for all folders is not an option.
- `settings.json` gains `workspace: { folders: string[], collapsed: string[] }`. The order of
  `folders` is the sidebar order. `recentFolders` stays and feeds "Add folder…".
- `dad <folder>` and `DAD_OPEN_FOLDER` add that folder to the window's list and select it.
  "Open in new window" stays available from a folder's menu.
- Closing the window, a provider change and applying an update stop (or restart) every running
  runtime, in parallel.

Steps:

1. **Workspace setting**, with migration: on first start of 0.4 the list is the opened folder
   only.
2. **Sidebar `ProjectTree`** (replaces `FolderMenu` + `SessionList`):
   - "Add folder…" at the top.
   - Per folder a header: name (path in the tooltip), a runtime state dot (stopped, starting,
     running, failed), a collapse chevron, "+" for a new chat with this folder's agent picker,
     and a menu: Agents, Reload agents, Reveal folder, Open in new window, Remove from sidebar.
   - Under each folder its chats, newest first, from the `chats.json` cache until the runtime
     runs, with markers for "turn running" and "waiting for approval". Rename and delete as
     today.
   - Search filters titles across all folders. Message-text search covers folders whose runtime
     runs.
3. **Lazy start and stop:** start a folder's runtime on expand or open. "Remove from sidebar"
   asks first while a turn runs in that folder, then stops its runtime. There is no idle stop in
   this milestone; measure first (step 5).
4. **Per-folder screens:**
   - The chat header shows the folder name. "Changed files" is per folder.
   - The "runtime stopped" banner belongs to its folder: shown on that folder's header and its
     chats, with Restart.
   - The Agents screen works on one folder, with a folder picker at its top that defaults to the
     selected chat's folder.
5. **Memory:** with three folders running and the mock model, record the RSS of the app, WebKit,
   each helper and each docker-agent in `docs/PROGRESS.md`. If five folders exceed 1 GB in
   total, list "stop idle runtimes" under "Open problems" for the next roadmap.

Done when:

- [x] Unit and component tests: workspace migration and add/remove; `ProjectTree` (expand
      starts, collapse keeps the runtime, remove asks while a turn runs); the chat list from the
      cache with no runtime; search across folders.
- [x] Integration test: two runtimes started from two `ProjectRuntime`s in one process. A turn
      in folder A and a turn in folder B run at the same time, and each reaches its own mock
      request log with its own `AGENTS.md`.
- [x] GUI check (Linux): three folders. A `[[slow]]` turn runs in one while a `[[write]]`
      approval waits in another. Approve it from its chat. Switch back: the first turn's output
      is complete. Close the window: no helper or docker-agent is left within 10 s.
- [x] Reopen: the same folders in the same order, collapsed state kept, chats listed before any
      runtime starts.

Check on Windows: three folders including a path with spaces; turns in two folders at once;
close through the window → "shutdown: clean" and no `dad-bridge` or `docker-agent` left; Remove
from sidebar stops that folder's runtime; layout not verified on Windows.

Release with `npm run release -- minor` (0.4.0), then the final report in `docs/PROGRESS.md`.

Open problems:

- Step 5 (memory): five folders at idle took 925 MB with the window (app 166 MB, WebKit 281 MB,
  each helper about 9 MB and each docker-agent about 88 MB); with turns run, docker-agent grows to
  105–120 MB and three used folders took 822 MB, so five used folders exceed 1 GB. "Stop idle
  runtimes" goes into the next roadmap.

Out of scope for 0.4: one docker-agent for several folders, stopping idle runtimes (unless step
5 makes it necessary, then it goes into the next roadmap), drag-and-drop ordering of folders,
cross-folder message search of stopped folders.

## After 0.4

These are still candidates, to be planned after real use: a full diff viewer and file browser,
MCP server management, a skills list, session cost history, visual agent editing, macOS.
