# Review of v0.3.0 against the specification (2026-12-03)

This compares the released v0.3.0 with `docs/ARCHITECTURE.md` and `docs/ROADMAP-0.3.md`. It has
three parts: defects (part 1), a stabilisation plan (part 2), and what one window with several
folders would need (part 3). The work is assigned to milestones in `docs/ROADMAP-0.4.md`
(0.3.1–0.4.0); where the two differ, the roadmap wins.

**What was run**
- `npm run typecheck`: passed.
- `npm test`: **failed** (exit 1, see S1). 140 tests passed, 45 were skipped as integration tests,
  and `test/components.test.tsx` did not start.
- `go vet ./... && go test ./...` in `bridge/`: passed.
- A scratch `git status` in a repository whose `.git/config` sets `core.fsmonitor`: the command
  ran (see B1).

**What was not run**
- Nothing on Windows.
- No GUI run. The UI findings come from reading the code paths, and the high ones were re-checked
  by a second reading.
- Findings marked *plausible* were traced in the code but not reproduced.

Overall the code matches the design: the process model, the helper sub-commands, the paths, the
CSP and the secrets handling. The roadmap fixes H1, H2, H4–H6, H8 and H9 are implemented as
written. The defects below are edge and error paths that the happy-path checks of each milestone
did not exercise.

---

## Part 1 — Defects

### High

| # | Where | Defect | Fix |
|---|---|---|---|
| B1 | `bridge/git.go:54` | Opening a folder runs `git status`, which honours `core.fsmonitor` (and other hooks) in the repository's own `.git/config`. A downloaded repository can run any command as soon as it is opened in DAD, without an approval. Verified with git 2.47. | Run `git -c core.fsmonitor=false -c core.hooksPath=<empty> -c diff.external= …`, and add `--no-ext-diff --no-textconv` to `numstat`. Add a Go test with a planted fsmonitor. |
| U1 | `src/ui/chat/ApprovalPanel.tsx:24` | The `useEffect` has no dependency list and calls `ref.current.focus()` on every render. The "Reject…" reason box loses focus after each keystroke, so only the first character arrives. Any re-render also pulls focus out of the composer while an approval is pending. The component test uses `fireEvent.change`, which bypasses focus, so it did not catch this. | Focus once on mount (`[]`). Register the key listener in its own effect. Add a `userEvent.type` test. |
| T1 | `package.json` engines `>=20`, `jsdom@31` → `undici@8` | On Node 20 (installed on this machine) `npm test` exits 1: the component test file cannot load (`createZstdDecompress` is missing). CI uses Node 22, so CI is green while local runs are red. | Set `engines.node` to `>=22.15` (or pin jsdom to a version that supports Node 20) and install Node 22 locally. Rule "commit only on green" needs this first. |

### Medium

| # | Where | Defect | Fix |
|---|---|---|---|
| U2 | `src/client/reducer.ts:213-237`, `ConversationView.tsx:54,143` | After Stop, or a lost connection, pending approvals, step-limit prompts and questions stay on screen together with their Alt+Y handler. They are cleared only by `stream_stopped`. Approving then fails ("session not running"). | Clear approvals, iteration limit and elicitations in `markTransportEnded` / `reconcile` when no `stream_stopped` arrived. Render the panels only while the turn is active. |
| U3 | `src/main.tsx:241, 406` | "Reload agents", saving the provider, and the Restart button call `launch()` directly. Only the Agents screen asks "a turn is still running". A running turn is killed silently, and one bad custom agent file sends the whole window to the error screen. | Route every restart through one `restartRuntime(reason)` that asks first and tolerates agent errors. |
| U4 | `src/ui/chat/TimelineItems.tsx:166-180` | Malformed `edit_file` arguments from a model (`edits:[null]`, `newText: 1`) throw during render. There is no error boundary anywhere, so the window goes blank. | Type-check before use, and add a top-level and a per-timeline-row React error boundary. |
| U5 | `src/client/turn.ts:286-295` | *Plausible.* If Stop is pressed and the server takes more than 5 s to cancel (a long shell tool), the turn ends with status `running`/`cancelling` and `active=false`. The badge stays on "stopping" with no Stop button. | Keep polling `/status` in the background until the runtime reports idle, or mark the status `unknown` with a Refresh action. |
| B2 | `src/runtime/filelock.ts:24-36` | (a) Two windows that both see a stale lock can both enter the critical section, so one update is lost. (b) `finally` deletes the lock without checking who owns it. (c) If the stale lock cannot be removed, `continue` skips both the timeout and the sleep, so the loop spins forever. | Write an owner id into the lock, remove it only if it is still ours, check the timeout on every iteration, and sleep after a failed removal. Extend `filelock.test.ts`. |
| B3 | `src/stores/settings.ts:73-80` | Any read or parse error turns into default settings, and `update()` then writes defaults plus the patch. A transient error (for example another window mid-write on Windows) erases the provider. | Inside the lock, a read error fails the update. Only a missing file means defaults. |
| B4 | `src/updater.ts:212-214` | The installer URLs from the manifest (or from `DAD_UPDATE_URL`) are put into `sh -c "…'${url}'…"` and a PowerShell string. This breaks rule 6, and the comment at line 103 says these URLs are quoted. | Pass the URL in an environment variable, as is already done for `DAD_VERSION`. |
| S2 | `src/runtime/staging.ts:67-88` | *Design risk.* A repository can ship `.dad/agents/assistant.yaml`. It silently replaces the default agent, and docker-agent `hooks` in that file run commands with no tool approval. | Ask once per folder before using its project agent layer: "This folder has its own agents: use them?" Remember the answer in `project.json`. |

### Low

| # | Where | Defect |
|---|---|---|
| U6 | `conversations.ts:245, 285` | A follow-up that upstream reports as `queued_idle` is removed from the UI when the turn ends but runs with the next turn. Show it and say so. |
| U7 | `Composer.tsx:19`, `ChatScreen.tsx:77` | Switching chats discards unsent text and attachments (the composer remounts). Keep drafts per chat in the store; the `drafts` map already exists. |
| U8 | `conversations.ts:150` | "Branch from here" on a repeated message ("continue" twice) branches at the last one. Match by position or message id, not text. |
| U9 | `ConversationView.tsx:52-57` | A hook is called after an early `return` (hooks rule). It is latent now, but it crashes if the entry disappears while the view is mounted (see U10). |
| U10 | `conversations.ts:284-290, 362` | *Plausible.* `reset()` does not detach running turns. A turn that finishes after a restart re-creates an empty entry, and a reopened chat can then spin forever. Give each turn a generation token. |
| U11 | `conversations.ts:279` | `resetModel` is cleared before the run starts. If the run fails, the override silently stays. |
| U12 | `reducer.ts:464` | `lastError` from a previous turn in the same stream marks a follow-up turn `failed`. |
| U13 | `ApprovalPanel.tsx:26` | *Plausible.* Each panel listens for Alt+Y on `window`, so one key press approves every visible approval (for example from parallel sub-agents). This conflicts with rule 9. |
| U14 | `AgentsScreen.tsx:41-90` | `create()` has no `try/finally`, so the form can stay busy. "Runtime restarted" is reported when `launch()` was busy and did nothing. |
| U15 | `kit/confirm.tsx:219` | A second confirmation overwrites the first one's `resolve`; the first promise never settles. |
| U16 | various | Memory over a long day: every opened chat stays in `open` with all `pastStates`. Each `RunState.log` keeps up to 2000 raw events with full tool output, and nothing reads it. `textCache` in `SessionList` is never cleared. |
| B5 | `staging.ts:16-26` | *Plausible, Windows.* `Assistant.yaml` and `assistant.yaml` are two names in the merge map but one file on disk, so every start fails. Key the map by lower-case name on Windows. |
| B6 | `staging.ts:42` | Windows on the same folder share `projects/<key>/agents`, and its swap is delete-then-move. A second window's start can make the first window's runtime see an empty folder. |
| B7 | `supervisor.ts:155-162` | After `exit` it does not wait for the process to end. A new helper can start while the old docker-agent still holds `sessions.db`. |
| B8 | `bridge/proc_unix.go:144` | SIGKILL goes to pids collected 5 s earlier (pid reuse is possible but unlikely). If the helper is SIGKILLed, shell jobs still survive on Linux (H3 is only partly closed). |
| B9 | `paths.ts:11, 55` | On Linux `\` is treated as a separator; a folder named `a\b` maps to `a/b`. |
| B10 | `staging.ts:74-86` | A failed staging run leaves `agents.new-*` behind. |
| B11 | `bridge/runtime.go:184` | Log rotation can garble lines written during the truncate (accepted in the design). |
| S3 | `bridge/runtime.go:81` | On multi-user Linux the runtime token is visible in `/proc/<pid>/cmdline` to other users. This is accepted in architecture section 9, which assumes the same user. A unix socket listener would close it. |

### Code health that affects stability

- `main.tsx` (460 lines) holds startup, the runtime lifecycle, update scheduling and closing in
  module globals (`supervisor`, `busy`, `provisioned`). The "turn running" check is copied three
  times. `listAgents` and `checkAgents` use raw `fetch` instead of `DockerAgentApi`.
- `stores/conversations.ts` mixes the store, turn orchestration, `chats.json`, git refresh and
  text-matching of pending messages.
- Turn status is changed in several places (`turn.ts` assigns `status` directly), which is the
  root of U2, U5 and U12.
- Streaming re-parses the whole Markdown every frame, and `highlightAuto` runs on code blocks
  without a language.
- No error boundary.
- Component tests do not use real typing or focus.

---

## Part 2 — Stabilisation plan (proposed 0.3.1, fixes only, no features)

Same rules as roadmap milestone 1: a failing test first, one fix per commit.

1. **Test baseline:** fix T1 (Node 22 locally, `engines`), so `npm test` is green here.
2. **Security:** B1 (git config), B4 (installer URL), S2 (ask before using a folder's own agents).
3. **Turn and approval state:** U1, U2, U5, U12, U13, U9, U10, U11. Move every status change
   into `RunState` methods. Add tests that type into the reject box, stop during an approval, and
   restart while a turn streams.
4. **Crash containment:** U4 plus error boundaries; U3 (one guarded restart path).
5. **Shared files:** B2, B3, B6 (per-window staged folder `agents-<hostPid>`), B5, B7, B10.
6. **Smaller UX losses:** U6, U7, U8, U14, U15.
7. **Memory:** U16 (drop `RunState.log` after the turn, cap `pastStates`, evict closed chats).
8. **Refactor only where a fix needs it:** extract a `ProjectRuntime` (supervisor, busy flag,
   agents, API) out of `main.tsx`. This is also the first step of part 3.

Done when the above have tests, both CI systems are green, there is a GUI pass on Linux, and the
Windows checks for U1 (typing a reject reason), B1 and B5 pass.

---

## Part 3 — Several folders in one window (sidebar tree)

The goal is one window whose left panel lists folders, with each folder's chats under it, and any
chat of any folder can be opened.

### What decides the shape

docker-agent reads `AGENTS.md` and the environment information from the **server's**
`--working-dir`, not from the session's `working_dir` (facts file, "Working directory"). The
agents folder and the session database are also per process. So one shared docker-agent for all
folders would lose the folder's `AGENTS.md` and its project agents.

**The design stays one docker-agent per folder.** What changes is that one window can supervise
several of them. The helper, the Go code and the per-folder files in `DAD_HOME/projects/<key>/`
need no change, and `src/platform/proc.ts` already routes events of several spawned processes by
id.

This changes architecture section 2 ("one window = one folder = one docker-agent process"), so it
needs the user's go-ahead and a roadmap milestone (rules 2 and 3). It is not in the "After 0.3"
list.

### Changes

| Area | Today | Needed |
|---|---|---|
| Architecture §2, §4, §8 | One folder per window; "Open another folder" spawns a window | One window = a list of folders. One helper + docker-agent per folder, started when needed. "Add folder…" adds to the sidebar. A new window stays available. |
| Settings (§7) | `recentFolders` | Add `workspace: { folders: string[], collapsed: string[] }`. The order is the sidebar order. |
| `main.tsx` | Globals `supervisor`, `busy`; `launch()` uses `ui().folder` | A `ProjectRuntimes` registry: `Map<folder, { supervisor, busy, projectDir, agents, api, state }>`. `launch(folder)` and `restart(folder)` act per folder. Closing the window, provider changes and updates stop or restart **all** of them, in parallel (each stop can take up to 8 s). |
| Lazy start | The runtime starts at window start | A folder's runtime starts when its group is expanded or one of its chats is opened. *Optional:* stop a runtime after N minutes with no open chat and no running turn. Each docker-agent costs ~105 MB and the helper ~12 MB (soak numbers), so five open folders ≈ 0.6 GB. |
| Chat list without a running runtime | Titles come only from `GET /api/sessions` | Cache `title` and `updated` per chat in `projects/<key>/chats.json` (it already holds agent and model) so collapsed or stopped folders still show their chats. Refresh from the runtime once it runs. |
| `stores/runtime.ts` | One `api`, `agents`, `folder`, `projectDir` | `projects: Record<folder, { state, api, agents, projectDir, stopped }>`. |
| `stores/conversations.ts` | `sessions`, `chatAgents`, `chatModels`, `changes` for one folder; `selected: id`; `reset()` wipes all | Per folder: `sessions`, `chats`, `changes`. `selected: { folder, sessionId }`. Each `open` entry records its folder, so its turn uses that folder's API. `reset(folder)` touches only that folder, which needs U10 fixed first. "Turn running" checks span all folders (they already scan `open`). |
| `stores/agents.ts`, Agents screen | One `control` | Scoped to a folder: the folder of the selected chat, with a folder picker at the top of the Agents view. Agent layers differ per folder. |
| Sidebar UI | `FolderMenu` + `SessionList` + one "New chat" | `ProjectTree`: a header per folder (name, path tooltip, runtime state dot, collapse chevron, "+" for a new chat with that folder's agent picker, and a menu with Agents, Reload agents, Reveal, Remove from sidebar). Its chats are listed under it with a running or approval-waiting marker. Search filters across all folders. "Add folder…" goes at the top. |
| Chat header | Implicit folder | Show the folder name. "Changed files" is per folder. |
| Runtime-stopped banner | One for the window | Per folder: shown on that folder's header and on its chats. |
| Same folder in two windows | Possible today (two docker-agents share one `sessions.db`) | Unchanged, but more likely now. B6 (per-window staging folder) should land first. |

### Order of work (one milestone, about five steps)

1. Extract `ProjectRuntime` from `main.tsx` with no behaviour change (this is also stabilisation
   step 8). Add tests.
2. Make the runtime and conversation stores per folder, keeping one folder in the UI. Fix U10
   before this step. The existing tests must still pass.
3. Add the chat-title cache to `chats.json`, with unit tests for the new shape and for reading
   the 0.2 and 0.3 shapes.
4. Add `ProjectTree`, the `workspace` setting, "Add folder" and "Remove from sidebar", lazy start,
   and stop-all on close.
5. Scope the Agents screen per folder, then run the GUI check (three folders, a turn running in
   one while chatting in another, approvals in both) and the Windows checks (paths with spaces,
   close with three runtimes running: no helper or docker-agent left).

Out of scope for that milestone: one docker-agent for several folders, cross-folder search of
message text beyond the loaded chats, and drag-and-drop reordering.
