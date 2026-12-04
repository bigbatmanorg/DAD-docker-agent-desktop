# Roadmap: v0.4.0 → v0.5.0

v0.4.0 is released. Its finished plan is kept in `docs/ROADMAP-0.4.md`; the 0.3 and 0.2 plans are
in `docs/ROADMAP-0.3.md` and `docs/ROADMAP-0.2.md`. The section "Checks used in every milestone"
in `docs/ROADMAP-0.2.md` (GUI check, mock model, scratch folder) still applies.

v0.5.0 has two goals, asked for by the user on 2026-12-03:

> Manage models: see every model an endpoint offers, use several providers at once, and choose
> easily in the UI which model runs a chat and which model each agent starts with. Then give the
> built-in agents one shared memory that lasts between sessions and folders.

Read first: `CLAUDE.md`, `docs/ARCHITECTURE.md` (sections 4 and 7), `docs/DOCKER-AGENT-FACTS.md`
("Models and credentials", "Model per chat"), `docs/WINDOWS-TESTING.md`.

**What exists in 0.4 (do not rebuild it):** a model menu in the chat header
(`src/ui/chat/ChatMenus.tsx`) that sets a per-chat model, stored in `chats.json` and sent as
`model` with each run (`src/stores/conversations.ts`). Its list comes only from
`GET /api/sessions/:id/models`. That route returns docker-agent's models.dev catalog for providers
with a key and the refs the chat already used, never the models of a custom endpoint, and 404
before the chat's first run (`pkg/runtime/modelcatalog/catalog.go`). So for a custom endpoint the
user has to type model names. There is one provider in `settings.json`.

**Design change, approved by the user on 2026-12-03:** `settings.json`
`provider` (one) becomes `providers` (a list) plus `defaultModel`, and `config.yaml` gets one
block per custom provider instead of the fixed `endpoint` block (architecture section 7).
Everything else stays: one runtime per folder, keys only in `DAD_HOME/.env` through
`dad-bridge write-private`, agent files say `model: auto` and are never rewritten for a model
choice. Milestone 1 does not change the design beyond one new helper sub-command.

**Releases:** approved in advance by the user on 2026-12-03 for 0.4.1, 0.4.2, 0.4.3 and 0.5.0
(`CLAUDE.md` "Releasing"): no release with a failing or skipped check, then confirm that
installed copies on Linux and Windows update themselves.

| Milestone | Version | Status |
|---|---|---|
| 1. Models of an endpoint in the model menu | 0.4.1 | released |
| 2. Several providers at once | 0.4.2 | released |
| 3. A model for each agent | 0.4.3 | released |
| 4. Shared memory for the built-in agents | 0.5.0 | released |

The testing rules of the 0.3 and 0.4 roadmaps still apply:
- Per milestone: tests for the code that changed, the automated suites, and one GUI pass on each
  system for what changed.
- No long-running tests in the release path.
- Every fix starts with a test that fails because of the defect, or a written reason why no test
  is possible.

Real-model checks use the user's development endpoint (values in `.work/dev-llm.env`), as in 0.3
milestone 2. Never put the endpoint's key into a test file, a log or a report.

Every milestone ends with:
- `npm run typecheck`, `npm test`, and `go vet ./... && go test ./...` in `bridge/`
- `npm run build`
- the integration suite on both CI systems
- the Linux GUI check, and the milestone's "Check on Windows" list on the lab machine

---

## Milestone 1 — Models of an endpoint in the model menu (0.4.1)

Goal: with a custom endpoint, the model menu lists every model the endpoint serves, also in a new
chat that has not run yet. No change to settings.

Steps:

1. **`dad-bridge list-models`** (`bridge/models.go`, update architecture section 3.4 with the new
   sub-command). It reads one JSON line on stdin:
   `{ "baseUrl": "<url>", "keyVar": "<name>" | null, "envFile": "<DAD_HOME/.env>" | "" }`.
   - It calls `GET <baseUrl>/models` (OpenAI-compatible) and prints
     `{"event":"models","ids":["…"]}` or `{"event":"error","message":"…"}`.
   - With `keyVar`, it reads that one variable from `envFile` itself and sends it as
     `Authorization: Bearer`. The key never reaches the UI, stdout, a log or a command line.
   - http and https are allowed (local endpoints are http). No redirects to another host (the key
     must only go to `baseUrl`). 10 s timeout, 1 MB response limit, IDs sorted and de-duplicated.
2. **`src/runtime/endpoint-models.ts`**: runs the helper, keeps the list in memory per window,
   refreshes on demand. Unit tests with a fake helper.
3. **Model menu** (`ChatMenus.tsx`):
   - Shows, in this order: "Default (<name>)", then the endpoint's models, then the models
     docker-agent lists for the chat that are not already shown.
   - Works before the chat's first run (the endpoint list does not need a session). The note
     "docker-agent lists models after the first message" stays only for catalog providers.
   - A refresh button, and "Couldn't list models: <error>" in the menu when the call fails;
     typing a model name keeps working.
   - The current model is marked. Search filters the whole list.
4. **New chat picks the model too:** the "+" agent picker of a folder gets the same model choice,
   so a chat can start on a non-default model without a first message.

Done when:

- [x] Go tests: list, key sent only when `keyVar` is given, key not in any output line, redirect
      to another host refused, timeout, oversized response, non-JSON response.
- [x] Component test: the menu lists the fake endpoint's models in a chat that has not run,
      chooses one, and the next run request carries `model: "endpoint/<id>"`.
- [x] Integration test: the mock model answers `GET /v1/models` (add it to the mock); a chat
      started on a listed non-default model reaches the mock with that model name.
- [x] Real check on the development endpoint: the menu lists its models; a chat on a second model
      is answered by that model (the endpoint's log or reply names it).

Check on Windows: the menu lists the mock's models through the real helper; an endpoint with a
key (mock with a key check) works and the key is absent from `dad.log`; layout not verified on
Windows.

---

## Milestone 2 — Several providers at once (0.4.2)

Goal: the user adds several providers (catalog providers and custom endpoints), picks a default
model among all of them, and switches a chat between providers from the model menu.

Design (update architecture sections 4 and 7 in the first commit of this milestone; the user
approved the design change on 2026-12-03):

- `settings.json`:
  ```json
  {
    "providers": [
      { "id": "endpoint", "kind": "custom", "label": "Local", "baseUrl": "http://localhost:11434/v1", "keyVar": "DAD_ENDPOINT_KEY" },
      { "id": "anthropic", "kind": "catalog", "keyVar": "ANTHROPIC_API_KEY" },
      { "id": "environment", "kind": "environment" }
    ],
    "defaultModel": "endpoint/qwen3"
  }
  ```
  - `id` is the provider name in model refs (`<id>/<model>`). For catalog providers it is the
    catalog name. For custom endpoints it is chosen from the label (lower case, `[a-z0-9-]`),
    must not be a catalog provider name, and cannot change after it was saved (chats store refs).
  - `keyVar` is `null` when there is no key. Custom endpoints get `DAD_KEY_<ID>` (upper case,
    `-` → `_`).
  - `environment` means "docker-agent may also use keys from the environment"; it is the 0.4
    "advanced" choice and keeps its warning about `GITHUB_TOKEN`.
  - `defaultModel` is `null` only when the list is `[environment]`.
- **Migration** of the 0.4 `provider`: catalog → one catalog entry and
  `defaultModel: "<name>/<model>"`; custom → `{ id: "endpoint", keyVar: "DAD_ENDPOINT_KEY" or null }`
  so existing `endpoint/<model>` refs in `chats.json` stay valid; environment → `[environment]`.
  The old field is read, never written again.
- **Runtime start** (`engine-config.ts`): `DOCKER_AGENT_DEFAULT_MODEL` = `defaultModel`;
  `config.yaml` has one `providers:` block per custom entry (same shape as today, name = `id`,
  `token_key` only with a key). Catalog keys are lines in `.env` as today.
- **Restarts:** adding, editing or removing a provider, a key change, or a new default model
  restarts every running runtime (keys and `DOCKER_AGENT_DEFAULT_MODEL` are read at start),
  with the same "a turn is running" question as today. Choosing a model for a chat does not.
- **Removing a provider** removes its key line from `.env` (through `write-private`) and leaves
  chats that used it as they are; their next run shows docker-agent's error and the model menu
  marks the ref "provider removed".

Steps:

1. **Fact check first**, written into `docs/DOCKER-AGENT-FACTS.md` with **[run]**: two custom
   providers in `config.yaml` plus a catalog key in `.env`; a chat switches between
   `a/<model>`, `b/<model>` and the default by run override without a restart.
2. Settings type, validation and migration (`src/stores/settings.ts`), with unit tests for every
   0.4 shape and for invalid entries.
3. `engineSetup` from the list (unit tests: zero, one and three custom providers, with and
   without keys; YAML quoting of base URLs).
4. **Providers screen** (replaces the single-provider form; the first-run setup screen is the same
   form with one provider):
   - List of providers with label, kind, key state ("saved", "from environment", "none") and
     Edit / Remove.
   - "Add provider": catalog provider or custom endpoint, as in today's form. A custom endpoint
     gets "Test" that runs `list-models` and shows the number of models found.
   - "Default model": one menu built from all providers' models.
5. **Model menu** groups models by provider (endpoint lists from milestone 1 for every custom
   provider, docker-agent's list for catalog providers) and shows the provider label in the
   trigger when it is not the default's provider.

Done when:

- [x] Unit tests: migration of all 0.4 shapes; `engineSetup` cases; id rules (catalog name
      refused, duplicate refused); key line removed on Remove.
- [x] Integration test: two mock endpoints on different ports, each recording its requests; one
      chat runs on `a/m1`, then `b/m2`, then the default, with no restart in between, and each
      request reaches the right mock.
- [x] GUI check (Linux): add a second custom provider, set it as default, switch a chat between
      both providers from the menu; restart the app: providers, default and the chat's model are
      kept.
- [x] Real check: the development endpoint plus a second provider entry for it under another id;
      a chat switches between them.

Check on Windows: migration of a 0.4 `settings.json` copied from the lab machine's test
`DAD_HOME`; two providers with keys, `.env` holds both lines and `dad.log` neither key; switching
a chat between providers; layout not verified on Windows.

---

## Milestone 3 — A model for each agent (0.4.3)

Goal: each agent can have its own default model; a new chat with that agent starts on it.

Design (update architecture sections 4 and 7):

- `settings.json` gains `agentModels: { "<agent name>": "<provider/model>" }`.
- The model a run uses: the chat's own choice, else the agent's model, else `defaultModel`.
  A new chat stores the agent's model as its model when it is created, so changing the agent's
  model later does not change existing chats.
- The override is applied through the existing run `model` field. docker-agent applies it to the
  agent the session is running (`applyRunModelOverride` uses `CurrentAgentName`), which is the
  root agent of a team. **Sub-agents of a team keep `model: auto` (the default model).** Say this
  in the UI next to the choice for a team.
- An agent's model whose provider was removed falls back to the default with a note on the
  Agents screen.

Steps:

1. Fact check, **[run]**: a team (root plus one sub-agent) with a run override; record which
   agent's requests carry the override.
2. Settings field, validation, and the run-model rule above (unit tests).
3. **Agents screen:** a "Model" menu per agent (the grouped list of milestone 2, plus "Default").
4. **Model menu in the chat:** "Use for <agent> by default" under the list.
5. **New chat picker:** shows the agent's model next to each agent.

Done when:

- [x] Unit tests: the run-model rule in all combinations; removed provider falls back.
- [x] Component test: set an agent's model on the Agents screen; a new chat with that agent sends
      that model in its first run; an existing chat is unchanged.
- [x] Integration test against the mock: two agents with different models in one folder, each
      chat reaches the mock with its agent's model.
- [x] GUI check (Linux): set models for two agents, start a chat with each, switch one chat's
      model by hand, restart the app: all three choices are kept.

Check on Windows: per-agent model for a chat started from the "+" picker; restart keeps it;
layout not verified on Windows.

---

## Milestone 4 — Shared memory for the built-in agents (0.5.0)

Goal: when the user tells an agent to remember something, every built-in agent (assistant and
every member of the team) can recall it later, in any chat and any folder. Decided by the user on
2026-12-03: **one global memory, no project scope.** The user's own agents keep whatever memory
`path` they set in their own files; DAD does not change them.

Facts (read in the source of v1.168.1, to be confirmed with **[run]** in step 1 and then written
into `docs/DOCKER-AGENT-FACTS.md`):

- `type: memory` is a built-in toolset (`pkg/tools/builtin/memory`): tools `add_memory`,
  `search_memories`, `get_memories`, `update_memory`, `delete_memory`; entries have an optional
  category. Its instructions tell the model to search memory before answering and to store
  lasting facts by itself, without mentioning it. Storage is one SQLite file per toolset, with a
  file lock (`pkg/memory/database`).
- Without `path`, the file is `<data dir>/memory/<file name>-<hash of the agent file's path>/memory.db`
  (`create.go`, `teamloader.go` `configNameFromSource`). DAD stages agent files in a new
  `agents-<pid>/` folder at every start, so **the default path changes at every start and memories
  would seem lost.** The built-in agents must set `path`.
- `path` expands `${env.NAME}` from docker-agent's environment and `~`; an absolute path is used
  as given (`pkg/tools/toolsetpath`, `pkg/path`).
- An agent can have only one memory toolset: a second one has the same tool names and docker-agent
  keeps the first (`pkg/agent/agent.go`).
- `search_memories` and `get_memories` are read-only. `add_memory`, `update_memory` and
  `delete_memory` are not, so under the default permission mode they would wait for approval.
- An agent file's `permissions: { allow: [<tool names>] }` approves those tools in every mode, even
  "Ask for everything"; a `deny` rule still wins (`pkg/runtime/toolexec/permissions.go` `Decide`).

Design (update architecture sections 4, 5 and 7):

- The memory file is `DAD_HOME/memory/memory.db`, one for every folder and every window.
- Every runtime start sets `DAD_MEMORY_DB=<that path>` in the environment the helper passes to
  docker-agent (`writeEngineConfig`; a path derived from `DAD_HOME`, so rule 6 allows it).
- `resources/agents/assistant.yaml` and every agent of `team.yaml` get
  `- type: memory` with `path: ${env.DAD_MEMORY_DB}`. Agent instructions do not repeat what the
  toolset's own instructions say.
- **Saving runs without asking** (decided by the user on 2026-12-03; recorded as the exception in
  `CLAUDE.md` rule 9): the built-in agent files get `permissions: { allow: [add_memory,
  update_memory] }`. `delete_memory` still asks. The timeline shows every saved memory, so
  nothing is stored unseen.
- Several folders run several docker-agents on the same file at the same time; the file lock must
  keep that safe (checked in step 1).

Steps:

1. **Fact check** with the mock model: an agent with the memory toolset and `path` from an
   environment variable; a `[[memory]]` mock script that calls `add_memory`, then a second
   session (and a second runtime on another folder) that calls `search_memories` and gets the
   entry back; two runtimes adding at the same time lose nothing. Record the results with
   **[run]**.
2. `DAD_MEMORY_DB` in `writeEngineConfig` (unit test), the toolset in the built-in agent files,
   and the agent-file check (`dad-bridge check-agent`) still passes for both.
3. **Timeline:** memory tool calls show the memory text and category as a compact "Remembered: …"
   line (and in the approval card for `delete_memory`). Fact check: `add_memory` runs without a
   prompt in every permission mode, `delete_memory` asks in the default mode.
4. **Memory list** on the Agents screen: "Memory (N entries)" with the entries, newest first,
   and Delete per entry. DAD reads and deletes through the helper (a new `dad-bridge memory`
   sub-command: `list` and `delete <id>` on the SQLite file, the values on stdin, never on a
   command line), not through the model. Update architecture section 3.4.
5. README: what the built-in agents remember, where it is stored, how to delete it, and how a
   user's own agent can use the same file (`path: ${env.DAD_MEMORY_DB}`) or its own.

Done when:

- [x] Unit tests: the environment of a runtime start contains `DAD_MEMORY_DB` under `DAD_HOME`
      (also with spaces in the path); the built-in agent files declare the toolset with that path.
- [x] Go tests for `dad-bridge memory`: list, delete, a missing file (empty list), a locked file
      (waits, then reports an error), an id that does not exist.
- [x] Integration test against the mock: a memory stored in a chat of folder A is found by
      `search_memories` in a new chat of folder B, after a restart of both runtimes.
- [x] GUI check (Linux): an `add_memory` call runs without a prompt in the default mode and the
      timeline shows the text; the entry appears
      on the Agents screen; delete it there; a new chat no longer finds it.
- [x] Real check on the development endpoint: "remember that my favourite editor is Helix" in a
      chat with `assistant`; a new chat with the team in another folder answers "which editor do
      I like?" from memory.

Check on Windows: the memory file under a `DAD_HOME` with spaces; store in one folder, recall in
another after restarting the app; delete from the Agents screen; layout not verified on Windows.

Open problems:

- docker-agent v1.168.1 gives a new memory the id `time.Now().UnixNano()` and runs one model
  batch's tool calls in parallel. On Windows (100 ns clock) several `add_memory` calls in one batch
  collide: some fail with "UNIQUE constraint failed" as a visible tool error (the model may save
  again). Rarely two runtimes adding at the same instant collide too (once in Windows CI,
  2026-12-04), with the same visible error. A fix needs a unique id in docker-agent; check again
  when the pin moves (`docs/DOCKER-AGENT-FACTS.md`, "Memory").

Release with `npm run release -- minor` (0.5.0), then the final report in `docs/PROGRESS.md`.

---

Out of scope for 0.5: a model for each sub-agent of a team (would mean writing models into the
staged agent files), reasoning effort and thinking switches, project-scoped memory for the
built-in agents, editing memory entries in the UI, RAG, model prices and context sizes in
the menu, editing a provider's id, models from providers that have no OpenAI-compatible
`GET /models` (they are typed by name as today).

## v0.5.0 → v0.6.0 (features from the old project)

**Status: approved by the user on 2026-12-04.** Chosen by the user on 2026-12-03 from a
comparison with the old project (`/home/toor/projects/docker-agent-desktop/`,
`contracts/features.json`); the user ruled out Mermaid diagrams and the visual agent editor.
Work on it starts after v0.5.0 is released. Pushing to `master` and cutting the 0.5.1–0.5.7 and
0.6.0 releases are approved in advance under the rules in `CLAUDE.md` "Releasing".

The old project pinned the same docker-agent (v1.168.1), so the upstream facts written in its
source comments apply. Each milestone still starts with a **[run]** fact check of what it
relies on, written into `docs/DOCKER-AGENT-FACTS.md`. Port from the old files named below as
`docs/PORTING.md` says, and add the Windows branch the old Linux-only code lacks. Every
milestone ends with the checks listed at the top of this file.

**Release decision of 2026-12-04 (user):** after 0.5.1 there is one release only, 0.7.0. Each
milestone below ends with a commit and a push to `master` and its local checks (Linux suites, the
Linux GUI check, the Windows list with a built copy); its version number is a label. CI runs only
for release tags; the CI suites on both systems and the self-update check run for 0.7.0.

| Milestone | Version | Status |
|---|---|---|
| 5. Todo list of a chat | 0.5.1 | released |
| 6. Agent slash commands | 0.5.2 | released in 0.7.0 |
| 7. Chat actions | 0.5.3 | released in 0.7.0 |
| 8. Usage and activity panel | 0.5.4 | released in 0.7.0 |
| 9. Logs and doctor | 0.5.5 | released in 0.7.0 |
| 10. File browser and diff viewer | 0.5.6 | released in 0.7.0 |
| 11. MCP servers | 0.5.7 | released in 0.7.0 |
| 12. Skills | 0.6.0 | released in 0.7.0 |

### Milestone 5 — Todo list of a chat (0.5.1)

Goal: when an agent keeps a todo list (the built-in `assistant` has the todo toolset), the chat
shows the current list with each item's state, live and after reopening the chat.

- Derived only from the tool results in the timeline, live and from loaded history: `create_todo`,
  `create_todos` and `update_todos` return `all_todos`, `list_todos` returns `todos`; the result
  meta holds the full list (`pkg/tools/builtin/todo/todo.go`). Items are `pending`,
  `in-progress` or `completed`. A call without a result is "pending" and changes nothing.
  Nothing is invented.
- Port the todo part of `OLD/apps/desktop/src/features/plans/activity.ts` and its test (not
  tasks, plans, background jobs, scheduler or webhooks).
- UI: a compact "Todo 2/5" chip in the chat header that opens the list. One list per agent (one
  toolset per agent unless `shared: true`), labelled with the agent's name in a team.

Done when: unit tests for every tool shape, `not_found` errors and history reload; a component
test with a mock `[[todo]]` scenario; the Linux GUI check shows the list updating during a turn
and after a restart. Check on Windows: the list after reopening a chat; layout not verified on
Windows.

### Milestone 6 — Agent slash commands (0.5.2)

Goal: commands declared in an agent file (`commands:`) appear when the user types `/` in the
message box and run as docker-agent would run them.

- Facts (`OLD/packages/agent-client/src/controller/commands.ts`): `GET /api/agents` lists only
  the root agent's command names; the definitions come from `GET /api/agents/:id`. The runtime
  looks commands up on the current agent. The HTTP server resolves only commands with `agent:`;
  any other `/name` is sent to the model as typed, so the client resolves the instruction
  (arguments appended, or put in `${args…}`). `${…}` JavaScript and `!tool(…)` need the TUI and
  are not supported: the palette says so and does not send. `url:` commands open the URL through
  the existing link opener (http and https, first link to a site asks).
- Port `commands.ts` with tests, add `getAgentConfig` to `src/client/api.ts`, and a palette in
  `Composer.tsx` (arrow keys, Enter, Esc).

Done when: unit tests of resolution (plain, `${args}`, agent switch, url, unsupported
expressions); a component test sends the resolved text; integration test: an agent-switch
command reaches the mock with the other agent. Check on Windows: a command from a project agent
file; layout not verified on Windows.

### Milestone 7 — Chat actions (0.5.3)

Goal: the chat actions of the old session list and header that DAD lacks.

- **Regenerate title**: only through `docker-agent debug title` (a separate model call, no API
  route). A new `dad-bridge title` sub-command runs it like `check-agent` does (values on stdin,
  runtime environment, time limit); the result is set with `PATCH /api/sessions/:id/title`.
  Disabled while a turn runs.
- **Edit a message and run again**: branch before the message (existing fork) with the edited
  text sent at once, instead of putting it back in the box.
- **Clear**: as docker-agent's `/clear`, a new empty chat with the same folder, agent, model
  and permission mode; the old chat stays in the list.
- **Add a message without running** it: `POST /api/sessions/:id/messages` (old `addMessage`);
  fact check first that the next run sees it.
- **Delete several chats**: selection in the sidebar, one confirmation,
  `POST /api/sessions/batch/delete`; chats with a running turn are skipped and named.
- **Favourites and tags**: DAD's own data in `chats.json` (upstream `starred` cannot be read
  back); a filter for favourites and per tag in the sidebar search.

Done when: unit and component tests per action; integration tests for title, append and batch
delete against the mock; the Linux GUI check of each action. Check on Windows: title, batch
delete, favourites kept after restart; layout not verified on Windows.

### Milestone 8 — Usage and activity panel (0.5.4)

Goal: a side panel for the open chat with what the header has no room for. Covers "session cost
history".

- Tabs ported from `OLD/apps/desktop/src/features/conversations/Inspector.tsx`: **Usage** (per
  agent and model, sub-sessions, how full the context is, cost where the model reports it;
  `src/client/usage.ts` already sums `token_usage`), **Agents** (who delegated to whom, which
  agent works now, which one waits for approval), **Queue** (steered and queued messages),
  **Events** (raw events, redacted, for bug reports).
- Usage shown only from what docker-agent reported; "unknown" rather than an estimate. A
  detailed context breakdown is not available upstream (old gap MET-005).

Done when: unit tests for the per-agent and per-model sums (team with a sub-agent, fallback
model); a component test of each tab; the Linux GUI check with the team. Check on Windows: usage
of a team chat; layout not verified on Windows.

### Milestone 9 — Logs and doctor (0.5.5)

Goal: see what went wrong without opening files.

- **Logs**: the last lines of `dad.log` and of the folder runtime's log, with level filter and
  Copy, secrets redacted as in the diagnostics text. Without `--debug` docker-agent writes only
  panics and start messages; say so next to the runtime log.
- **Doctor**: `docker-agent doctor` through a new `dad-bridge doctor` sub-command in the runtime
  environment (keys from `DAD_HOME/.env`, never printed), result shown and copyable. Old code:
  `features/diagnostics/{LogsTab,DoctorTab}.tsx`.
- Reached from the About dialog and the folder menu.

Done when: Go tests for `doctor` (success, failure, time limit, no key in output); a unit test
that a key in a log line is redacted; the Linux GUI check. Check on Windows: both logs and doctor
on the lab machine, `dad.log` path with spaces; layout not verified on Windows.

### Milestone 10 — File browser and diff viewer (0.5.6)

Goal: look at the folder and at what the agent changed, without leaving DAD. Read-only: no
editor, no branches, no commits.

- **Files**: a lazy tree of the folder (hidden files and `.git` off by default, `.gitignore`
  respected when the folder is a repository), preview of text with highlighting, Markdown
  (sanitized, as replies) and images; size limit; "Open in editor" and "Reveal" through the
  existing `dad-bridge open`.
- **Diff**: from the changed-files list in the chat header, a per-file diff. `dad-bridge git`
  gets a `diff` query whose path travels in the JSON line, with the same hardening as `status`
  and `numstat` (architecture section 3.4b), and a 1 MB limit.
- Old code: `features/workspace/{FileTree,FilePane,ChangesPanel}.tsx`, `paths.ts` with tests;
  path handling through `src/platform/paths.ts` (Windows drive letters, `\`).

Done when: Go tests for `diff` (path outside the folder refused, a filter driver not run, binary
file, rename); unit tests for path handling on both systems; the Linux GUI check. Check on
Windows: tree, preview and diff of a CRLF file in a folder with spaces; layout not verified on
Windows.

### Milestone 11 — MCP servers (0.5.7)

Goal: see the MCP servers an agent uses and their tools, sign in and out of remote servers, and
add a server to one of the user's agents.

- Configured servers from the resolved config (`GET /api/agents/:id`); env and header values are
  never shown. Discovered tools through `docker-agent debug toolsets --json` (a new
  `dad-bridge` sub-command, as `check-agent`). OAuth tokens through `debug oauth list --json`
  and `debug oauth remove` (confirmed). Old code: `features/mcp/McpView.tsx`.
- **Add a server** to a global or project agent (built-in agents are customized first, as
  today): a small form (local command or remote URL, tool filter) that writes the toolset into
  the YAML through the Agents screen's existing check-then-replace path. A secret the server
  needs goes into `DAD_HOME/.env` through `write-private` and the YAML refers to its name.
- A live restart of one server is not possible upstream (old gap MCP-013): restarting the
  folder's runtime is the way, with the usual "a turn is running" question.

Done when: a test MCP server fixture (port `OLD/packages/test-fixtures/src/mcp-server.ts`) is
listed with its tools; a chat calls one of its tools after approval; Go tests for the new
sub-command; the Linux GUI check of adding a server. Check on Windows: a local stdio server
added and used, its secret absent from `dad.log`; layout not verified on Windows.

### Milestone 12 — Skills (0.6.0)

Goal: list the skills an agent can use, read them, and create or edit the user's own.

- Discovery through `docker-agent debug skills --json` for the agent and folder (local skills
  resolve relative to it). `SKILL.md` shown with its frontmatter and the sanitized Markdown
  renderer, never run. Editing and "New skill" only inside a skill folder the runtime reported,
  saved atomically. Which agent uses which skill, read-only from the resolved config. Skill use
  (`read_skill`, `run_skill`, …) seen in open chats. Old code: `features/skills/` with tests.

Done when: unit tests for frontmatter parsing (unknown keys kept) and path checks; a component
test of create and edit; an integration test: a new skill is listed and a chat reads it; the
Linux GUI check. Check on Windows: a skill folder with spaces, CRLF `SKILL.md`; layout not
verified on Windows.

Release with `npm run release -- minor` (0.6.0), then the final report in `docs/PROGRESS.md`.

## v0.6.0 → v0.6.1 (compact activity view)

**Status: requirement approved by the user on 2026-12-04; release approved by the user on
2026-12-04 (later the same day).** The user
asked for a Kilo-style compact view of the agent's work (semantic activity groups, progressive
disclosure, automatic collapse, every detail still reachable). The precise spec is
`docs/ACTIVITY-VIEW.md`; read it in full before step 1. Work starts after v0.6.0 is released.
Cutting 0.6.1 is approved in advance under the rules in `CLAUDE.md` "Releasing". Every milestone check listed at the top of this file applies.

| Milestone | Version | Status |
|---|---|---|
| 13. Compact activity view | 0.6.1 | released in 0.7.0 |

Why here and not earlier: it presents the tool calls whose own renderers come in milestones 4
(memory), 5 (todo), 11 (MCP) and 12 (skills), and it must not disturb milestone 8's Events and
Agents tabs; doing it last means classifying and testing against the finished set once, and no
approved version number moves. It is its own milestone (not part of 8) because its release check
(GUI, performance, both systems) is large on its own.

### Milestone 13 — Compact activity view (0.6.1)

Goal: in a long autonomous turn the chat reads as a conversation: user messages and answers as
today, the work in between as a few compact lines ("Read 8 files", "12 tools used") that open
level by level down to the existing tool card. A "Detailed" mode keeps today's timeline. Nothing
about execution, approvals, storage, export, search, branching or usage changes.

Design: a pure projection `projectActivity()` in `src/client/activity.ts` from the existing
`TimelineItem`s to rows (architecture section 8, "Conversation rendering"); presentation state in
a small zustand store, in memory only; `settings.json` `chatView`. No new dependency.

Steps (one commit each, tests with the code):

1. **Facts and baseline.** Answer the open questions of `docs/ACTIVITY-VIEW.md` section 6 with
   **[run]** against the mock (message ids live vs. history, sub-agent messages in team history,
   `created_at`, event order of a parallel batch) and write them into
   `docs/DOCKER-AGENT-FACTS.md` and the spec. Add the mock scenario `[[activity]]`: about 40
   model steps mixing reasoning, `read_file` ×8, `search_files_content`, `list_directory`,
   `edit_file`, `write_file`, `shell` (one failing), a parallel batch of 3 calls, an unknown tool
   name, a `transfer_task` to a sub-agent that itself reads files, text between some steps, and a
   final answer. Record the baseline of the detailed timeline on it (step 8 measures).
2. **Types, classification, grouping** in `src/client/activity.ts`: `classify`, `projectActivity`,
   labels (spec 4.2–4.5, 4.8). Unit tests only (no React).
3. **Components**: group line with icon stack, subgroup and member lines, disclosure levels (spec
   4.4, 4.6), reusing `ToolItem`'s body, `ToolArgs`, `Bounded`, `DelegationItem`; the expansion
   store `src/stores/activity-view.ts` with cleanup on eviction and delete. Component tests.
4. **Live behaviour**: live body of the current subgroup, forward-only current subgroup, parallel
   counts, 1600 ms hold, 200 ms collapse, reduced motion, manual state wins (spec 4.4, 4.7). Fake
   timers in component tests.
5. **Attention and delegation**: failed / waiting markers on collapsed groups, pre-opened members,
   nested projection in delegations, the `transfer_task` + delegation pair (spec 4.7, 4.9).
6. **Settings and turn fold**: `chatView` with validation and defaults, the header "View" menu,
   the completed-turn fold (spec 4.8, 4.11). Wire `ConversationView` to choose detailed or compact
   rows.
7. **History, virtualization, scrolling**: keys across "Reload history", remounts, measuring on
   expand / collapse, scroll anchoring while not following, Jump to latest (spec 4.12).
8. **Measurements and checks**: the measurements below, the regression suites, GUI checks on
   both systems, README section "Compact and detailed view".

Done when (each with the test that shows it; spec section in brackets):

- [x] Unit tests of `classify`: every row of the table in spec 4.2, an MCP tool (`category:
      "mcp"`), an unknown name, no definition, a definition without category.
- [x] Unit tests of `projectActivity`, each asserting that every input item id appears exactly
      once in the output: (1) one tool call; (2) eight consecutive `read_file` → one subgroup
      "Read 8 files"; (3) read, search, shell → three subgroups, "3 tools used"; (4) reasoning then
      tools; (5) reasoning-only assistant items between tools stay in the group; (6) assistant
      text between tools splits into two groups, an item with reasoning and text gives one
      reasoning member and one text row; (7) tools interleaved with streamed reasoning (item
      growing over several states); (8) a parallel batch finishing out of order: the group stays
      live until the last one, the label never shows finished early, the current subgroup never
      moves back; (9) `streaming-args` with partial and invalid JSON, live output; (10) unknown
      tool and MCP names; (11) `error`, `rejected`, `blocked`, `retracted` (shown, not counted;
      failures counted); (12) `awaiting-approval` → `waiting`, elicitation rows never grouped;
      (13) a cancelled / disconnected turn settles its group; (17) history items give the same
      rows and keys for tools as the live items of the same turn; (18) live past states plus
      reloaded history have no duplicate row; (19) team and nested delegation: parent and child
      never share a group, child groups inside the delegation; (23) items with `receivedAt` 0 and
      `uncorrelated` attribution; (24) 5 000 tool items projected in under 4 ms per call on the
      Linux machine (logged, not a flaky assertion: measure the median of 20 runs); (27) malformed
      arguments and unknown item fields; the turn fold rules and duration labels ("Worked for
      42s", "Show activity" when a time is missing, "Stopped after …").
- [x] Component tests (jsdom, fake timers): (14) settle → 1600 ms hold → collapsed, and a new
      member during the hold cancels it; (15) a manually opened group, subgroup and member stay
      open while later members start and finish, and a manually closed one stays closed; (16) open
      state survives unmount and remount of the row and is separate per chat; (20) switching chats
      and folders keeps each chat's state, eviction drops it; (21) mode switch compact ↔ detailed
      changes no store data and starts no runtime call; (22) fold on / off; (28) every disclosure is
      a button with `aria-expanded`, Enter and Space toggle, the accessible name is the full label,
      icons are `aria-hidden`, reduced motion disables transitions; a group with failures shows
      "N failed" while collapsed; a pending approval keeps its `ApprovalPanel` and the group shows
      "Waiting for approval".
- [x] Settings tests: `chatView` defaults (`compact`, `collapse: true`, `foldTurns: false`), invalid
      values fall back, the 0.6.0 `settings.json` loads unchanged.
- [x] Integration test (mock, real docker-agent): the `[[activity]]` scenario in compact mode;
      approvals in the default permission mode still prompt and run only after approval; after
      "Reload history" the rows and the open state of tool groups are kept (18); export, chat
      search, Branch from here and the usage label give the same results as in detailed mode (26).
- [x] Measurements on the `[[activity]]` scenario, compact vs. detailed, written into
      `docs/PROGRESS.md`: number of visible rows and DOM elements in the conversation after the
      turn, the longest frame and the number of frames over 50 ms while it streams, and scrolling
      to the top and back (25: no jump while reading older rows during a live turn; Jump to latest
      works). No claim of improvement without these numbers.
- [x] Linux GUI check (Xvfb, AT-SPI, mock): screenshots of a live group, a settled turn, an
      expanded group down to a tool card, a group with an error, a delegation, and the folded
      turn; Detailed mode still shows today's timeline.

Check on Windows: the `[[activity]]` scenario in the installed copy (compact rows, a failing
`shell` command marked on its collapsed group, an approval answered from the panel, Reload
history keeps the rows), the View menu setting kept after a restart; layout not verified on
Windows.

Release: `npm run release -- patch` (0.6.1), then the report in
`docs/PROGRESS.md`.

## v0.6.1 → v0.7.0 (generative UI in conversations)

**Status: product direction approved by the user on 2026-12-04; release approved by the user on
2026-12-04 (later the same day).**
DAD becomes a generative UI-first agent interface: the built-in agents answer with OpenUI
components (tables, metrics, charts, findings, forms) inside the normal conversation, mixed with
Markdown; custom agents keep working as before. The precise spec is `docs/GENERATIVE-UI.md`; read
it in full before step 1. Work starts after milestone 13 (0.6.1) is released. Cutting 0.7.0 is
approved in advance under the rules in `CLAUDE.md` "Releasing". Every milestone check listed at the top of this file applies.

| Milestone | Version | Status |
|---|---|---|
| 14. Generative UI in conversations (OpenUI) | 0.7.0 | released |

Why here: it renders the assistant's text rows that milestone 13 introduces and must keep that
milestone's grouping, fold and scroll rules intact; a minor version because it changes what the
built-in agents produce in every chat.

### Milestone 14 — Generative UI in conversations (0.7.0)

Goal: OpenUI blocks (```` ```openui-lang ```` fences) in any assistant message render as
interactive components inside the conversation, live and from history, with Markdown around
them; the built-in user-facing agents get generated OpenUI instructions and a presentation policy
and use them without being asked; nothing can run, open or send anything without a click and the
existing approvals.

New dependencies this milestone may add (rule 12): `@openuidev/react-lang` and
`@openuidev/lang-core` (MIT, exact versions, 1.2.0 or the latest 1.x at step 1), `zod` (their
peer), and for charts `d3-scale` and `d3-shape` if step 3 needs them. Not `@openuidev/react-ui`:
the user chose option B of the spec on 2026-12-04 (DAD's own components under OpenUI's names). Never `--legacy-peer-deps`, `overrides` or a zustand
downgrade. Every install runs with OpenUI's install telemetry off (spec section 13).

Steps (one commit each, tests with the code):

1. **Verification.** Exact package versions and peers (no zustand among them, option B of spec
   section 6); telemetry switched off for installs in `.npmrc`/CI/README and proven (no
   `~/.config/openui/telemetry.json` written, no request in a network capture of `npm ci`);
   a proof-of-concept bundle with `<Renderer>` and five DAD components: bundle growth, the
   generated prompt size for the selected list, `zod/mini` acceptance, the CSP unchanged in the
   built page, rendering in WebKitGTK and WebView2. Answer the open questions of spec section 15
   and write the results into the spec and `docs/PROGRESS.md`. Stop and tell the user if a budget
   of spec section 6 or the CSP cannot be kept.
2. **Split and projection** (`src/client/openui-split.ts`, `src/client/openui-text.ts`): the
   framing rules of spec section 5 and the text projection of section 11. Unit tests only.
3. **Registry and components** (`src/openui/registry.ts`, `components.tsx`): the list of spec
   section 6, DAD styling, light and dark. Component tests per component with fixtures.
4. **Renderer and response text** (`src/openui/Renderer.tsx`, `src/ui/chat/ResponseText.tsx`):
   streaming, limits, error containment, source toggle, plain mode (spec section 7). Wire it into
   `AssistantItem` and milestone 13's text rows.
5. **Instructions**: `scripts/gen-openui-prompt.mjs`, `resources/agents/_dad/` (role files with
   the current instruction text unchanged, `presentation.md`, generated `openui-lang.md`),
   `instruction_file` in the two user-facing built-in agents, staging of `_dad/` files, the
   check-agent folder, the "instructions off" staging (spec section 8). **[run]** fact check
   with the real runtime that the staged agents load and that the instruction reaches the model
   (mock logs the system prompt), written into `docs/DOCKER-AGENT-FACTS.md`.
6. **Actions and form state** (spec section 10): `onAction` handling, the rules for running turns,
   old replies, restarts, duplicates and invalid forms; the state store with cleanup.
7. **Conversation integration**: search and export (spec section 11), history reload, activity
   grouping and the completed-turn fold of milestone 13, virtualization and scroll anchoring with
   dynamically sized blocks, settings and their UI (spec section 12), README section "Interfaces
   in replies".
8. **Security and performance**: the checks of spec section 13 (allowlist, imports, CSP, no
   network, no telemetry, limits, fuzz), and the measurements below.
9. **Real models, GUI and packaging**: local-model runs, Linux GUI check with screenshots,
   Windows checks, `npm run build` and an installed copy that renders the fixtures with no Node
   and no network.

Done when (numbers are the user's acceptance list of 2026-12-04; deterministic fixtures in
`test/fixtures/openui/`, no live model in the automated suites):

- [x] Unit tests of the splitter: (1) plain text and (2) Markdown give one Markdown segment and
      render exactly as before (snapshot against today's `Markdown`); (3) one block; (4) several
      blocks; (5) text before, between and after; (6) ```` ```openui-example ````, ```` ```ts ````
      with `x = y()`, a four-backtick fence around an `openui-lang` fence, an indented fence and
      prose with `root =` are never blocks; (7) an unterminated last block while streaming and
      after `done` (8); CRLF line endings.
- [x] Unit tests of the projection and of search/export (21): words inside a block are found,
      component names are not; the export has the projection and the original fence; export,
      branch ordinals and Copy of a plain Markdown chat are byte-identical to before (20).
- [x] Component tests (jsdom): (9) malformed syntax, (10) unknown component and invalid props
      render the rest with an error note, (11) a component throwing stays inside its block and the
      Markdown around it still renders; (12) Table, Metric, BarChart, LineChart, PieChart render
      fixture data; (13) Form with Input, Select, RadioGroup, CheckBoxGroup, Slider, DatePicker;
      (14) `@ToAssistant` sends one user message with the form values to the right chat;
      (15) a double click sends once and the block shows "Sent"; (16) two chats in two folders
      rendered at once: an action of one never reaches the other; disabled while a turn runs;
      old reply → composer; removed chat → error, nothing sent; invalid form → errors, nothing
      sent; (17) form values survive re-renders and streaming of later text; (18) they survive
      unmount and remount of the row; (35) light and dark use DAD's variables; (36) every
      interactive component is reachable with Tab and works with Enter/Space/arrow keys, the
      Source toggle is a button with `aria-expanded`; (7) a block growing over 20 states keeps
      the identity of its finished elements (no remount of a filled-in form above the tail).
- [x] Unit tests of the instructions: (22) `openui-lang.md` equals a fresh generation (stale file
      fails `npm test`) and is within the token budget; (23) every registered component and
      action, and only those, appear in it; the staged folder of a start contains `_dad/` and the
      built-in YAML with `instruction_file`; (24) a global or project agent file is staged
      byte-identical; (25) a global `assistant.yaml` with its own `instruction:` is staged
      byte-identical and gets no OpenUI text; instructions off stages the plain policy and asks
      for the restart while a turn runs.
- [x] Security tests: (29) fixtures with `<script>`, `<img onerror>`, `javascript:` links,
      `[x](file:///etc/passwd)`, HTML in strings and very long strings render as text, run no
      script and open nothing; (30) `src/openui/` imports no `src/platform/` module other than
      the link and clipboard helpers, and no component calls `Neutralino`; (28) no `fetch`,
      image or other request leaves the page while the fixtures render (jsdom request spy, and
      the GUI network log in step 9); (32) a 5 MB block, 100 000 elements, depth 1 000 and random
      or truncated input finish in under 1 s each with the "too large" or error view; the CSP in
      `resources/index.html` is unchanged; the release bundle contains no PostHog host, `phc_`
      key or devtools code.
- [x] Integration tests (mock model, real docker-agent): a `[[openui]]` mock scenario streaming
      a reply with text, two blocks (a table and a form) and a closing sentence renders while
      streaming and again after "Reload history" (19); clicking the form's button sends one user
      message that reaches the mock; (31) a tool call during the same turn still waits for
      approval in the default permission mode; (34) a team chat (lead with a block, a sub-agent's
      plain report inside the delegation) and two folders at once; (33) with milestone 13's
      compact view: the blocks stay outside activity groups, stay visible after the turn, and the
      completed-turn fold keeps the final reply and any block with an enabled action.
- [x] Measurements, written into `docs/PROGRESS.md` (40): release bundle and `resources.neu` size
      before and after; prompt size of `openui-lang.md` + `presentation.md` in characters and
      estimated tokens; on a fixture chat of 200 replies (half Markdown, half with blocks): render
      time of the conversation, the longest frame and frames over 50 ms while a reply with a large
      table and a chart streams, DOM elements, memory of the webview after loading it, scrolling
      to the top and back; the same chat rendered as plain Markdown (blocks as code) for
      comparison. No claim without the numbers.
- [x] Real models (26), outside the automated suites: the development endpoint's models (`brain`,
      `evilbrain`) and at least one other model family if the endpoint offers one; 10 prompts of
      the kinds the user listed (server status, repository review, library comparison,
      implementation status, what changed, performance investigation, architecture, configure a
      service, options, a short thanks) × each model: share of blocks that parse without errors,
      unknown components, invalid props, replies that stay plain where they should, latency and
      output tokens, written into `docs/PROGRESS.md` with the raw replies kept under `.work/`.
- [x] Linux GUI check (37) with screenshots: ordinary Markdown, a rich technical report, a
      comparison table, a chart, a project status dashboard, an interactive form, mixed Markdown
      and OpenUI, OpenUI with compact activity grouping, an invalid block; (27) with the network
      off.

Check on Windows (38): the installed copy renders the fixture chat (table, chart, form), a form
action sends its message, the plain mode and the instructions switch work, no Node on the
machine's `PATH` is needed (39: run with Node removed from `PATH`); layout not verified on Windows.

Release: `npm run release -- minor` (0.7.0), then the report in
`docs/PROGRESS.md`.

## v0.7.0 → v0.7.1 (every built-in provider, ChatGPT sign-in)

**Status: planned on 2026-12-04 at the user's request ("expose it and plan next mini release");
built the same day ("Yes, build it") and released as 0.7.1 after the user's go-ahead ("Push and
release"). Report in `docs/PROGRESS.md`.** Every milestone check listed at the top of this file applies.

| Milestone | Version | Status |
|---|---|---|
| 15. Every built-in provider, ChatGPT sign-in | 0.7.1 | released 2026-12-04; ChatGPT model list in 0.7.2 |

Why: docker-agent v1.168.1 already supports more than DAD offers, so this milestone exposes what
the engine has and ports nothing new into it. What was checked in the source
(`docs/DOCKER-AGENT-FACTS.md` "ChatGPT account sign-in"):

- **`chatgpt` provider** (ChatGPT Plus/Pro/Business plan instead of an API key). docker-agent
  reads the login from `<config dir>/chatgpt-auth.json` through its `chatgpt-login` source, which
  is always in its default chain, and refreshes the token itself. For DAD that file is
  `DAD_HOME/engine/config/chatgpt-auth.json`. **The only way to create it upstream is
  `docker-agent setup`**, an interactive wizard that refuses to run without a terminal
  (`cmd/root/setup.go`). So DAD needs its own sign-in.
- **Today DAD offers `chatgpt` as a key provider and asks for `CHATGPT_OAUTH_TOKEN`.** A pasted
  access token lasts about an hour and is never refreshed, so that choice does not really work.
- **The old project never signed in.** Its credentials tab only shows the command
  `docker-agent setup` to run in a terminal (`apps/desktop/src/features/models/CredentialsTab.tsx`).
  There is no code to port and no earlier test of a ChatGPT sign-in.
- **Providers missing from DAD's list.** `scripts/codegen/starter-providers.mjs` (ported) keeps only
  catalog entries with a `default_model`. That drops `xai`, `requesty`, `minimax`, `nebius`,
  `nvidia`, `cloudflare-ai-gateway` and `cloudflare-workers-ai`, which work with a key alone.
  `azure` (needs `requires_configuration`), `ollama` (no key) and `dmr` (local) stay out: custom
  endpoints already cover them.
- **The sign-in imitates Codex CLI.** It uses OpenAI's public Codex client id, the originator
  `codex_cli_rs` and the private `chatgpt.com/backend-api/codex` endpoint. That is docker-agent's
  choice, and OpenAI can change or refuse it. The provider screen says so in one line.

Not in this milestone:
- **Claude subscription.** docker-agent's only route is the Claude Code harness (`harness:` in an
  agent file, through the official `claude` CLI). It runs `claude` with
  `--dangerously-skip-permissions`, which breaks `CLAUDE.md` rule 9 (no automatic approval). Left
  out until the user decides.
- OpenAI's own "Sign in with ChatGPT" for local apps (dynamic client, public Responses API, as
  BatCode does). docker-agent cannot use that token: its `chatgpt` provider always calls the Codex
  endpoint. Candidate for "After 0.6".

### Milestone 15 — Every built-in provider, ChatGPT sign-in (0.7.1)

Goal: the providers screen offers every catalog provider docker-agent can run with a key, and
ChatGPT through a "Sign in with ChatGPT" button instead of a key field.

Design (update architecture sections 3 and 7 in the first commit):

- **`dad-bridge chatgpt`** sub-command, run like `dad-bridge oauth` (section 3.4g) with a JSON
  request on stdin:
  - `login` with `configDir`: runs the browser sign-in and writes `<configDir>/chatgpt-auth.json`.
    It is a port of upstream `pkg/chatgpt` (`login.go`, the `save` part of `chatgpt.go`; Apache-2.0,
    noted in the file header and in the release's third-party notices), standard library only:
    PKCE S256, `state`, the fixed callback `127.0.0.1:1455/auth/callback`, a 10-minute limit and
    the same JSON fields, so docker-agent reads and refreshes the file unchanged. The bridge prints
    the authorization URL as an event (the window opens it with the existing `open` helper), then
    `{"done":{"email":…,"plan":…}}`. Port 1455 already taken (Codex CLI signing in) → a clear
    error, no retry on another port (OpenAI accepts only that one).
  - `status`: `{"signedIn":bool,"email":…,"plan":…,"expiresAt":…}`. Token text never leaves the
    bridge.
  - `logout`: deletes the file.
  No token is ever in a log, settings, a report or the bridge's output.
- **Settings:** `chatgpt` stays a catalog provider with `keyVar: null`. The key form is replaced by
  the sign-in state ("Signed in as …, Plus plan" / "Not signed in") and Sign in / Sign out.
  Removing the provider signs out. Signing in or out restarts nothing: docker-agent reads the file
  on every request (`chatgpt-login` source). Saving the provider removes a `CHATGPT_OAUTH_TOKEN`
  line that 0.7.0 may have written to `.env`, which would win over the sign-in.
- **Codegen:** `scripts/gen-providers.mjs` (new; the ported `starter-providers.mjs` stays in the
  old project) keeps every entry with `token_env_vars` that does not need
  `requires_configuration` and whose `base_url` has no `${…}` placeholder (the two Cloudflare
  entries need `CLOUDFLARE_ACCOUNT_ID` in the URL, so they stay out like `azure`). `defaultModel` becomes optional, and the form asks for a model when
  there is none. Regenerate `providers.generated.ts`.

Steps:

1. **Fact check** into `docs/DOCKER-AGENT-FACTS.md` with **[run]**. A `chatgpt-auth.json` written
   by the ported code under a scratch `--config-dir`: `docker-agent doctor --json` reports
   `chatgpt` as configured, and a run on `chatgpt/<model>` with an expired access token refreshes
   the file. The refresh needs a real account, so it is done once by hand with the user's sign-in;
   the automated tests use a fake token server.
2. `bridge/chatgpt.go` with tests: authorization URL, state mismatch refused, code exchange against
   a fake token endpoint, the file's JSON shape matches upstream's `Credentials` (golden test
   against `pkg/chatgpt` field names), mode 0600 / Windows owner-only, port in use, timeout,
   `status` with no file, `logout`.
3. Codegen change and the regenerated list, with a unit test: `xai` present, `azure` absent,
   `chatgpt` without a key variable.
4. Providers screen: the sign-in block for `chatgpt`, the model field for providers without a
   default model, the Codex note.
5. Model menu: `chatgpt` models show when signed in. If docker-agent's catalog has no models for it,
   the menu offers the catalog default (`gpt-5.6`) and free entry.

Done when:

- [x] Go tests for `dad-bridge chatgpt`; unit tests for the codegen and the settings shape.
- [x] Integration test: fake auth server plus mock Codex endpoint (`base_url` override in a test
      `config.yaml`); sign in, then one chat turn on `chatgpt/<model>` reaches the mock with
      `Authorization: Bearer <fake token>`.
- [x] GUI check (Linux): add ChatGPT, sign in against the fake server, state shows the email; sign
      out; add `xai` with a key and a typed model.
- [ ] Real check, once and by hand with the user present: sign in with the user's ChatGPT account,
      one reply from `chatgpt/gpt-5.6`, `dad.log` holds no token.

Open problems:
- **Found by the user's real check (2026-12-04): the catalog default `gpt-5.6` is refused** for a
  ChatGPT account ("not supported when using Codex with a ChatGPT account"). Fixed in 0.7.2
  (released 2026-12-04 with the user's go-ahead): `dad-bridge chatgpt models` lists the account's models as Codex CLI does. The model menu
  shows them, a new provider form takes the first, and the sign-in block warns about a saved
  default the plan does not offer (architecture 3.4h). With the user's account the real backend
  listed eight models, from `gpt-6.2-sol` down to `gpt-5.6-luna`, and not `gpt-5.6`
  (`DOCKER-AGENT-FACTS.md`).
- The real check above is not finished: one reply still needs the user's ChatGPT account.
- The token refresh against the real auth.openai.com is unverified for the same reason
  (docker-agent refreshes against a fixed address, so a fake server cannot stand in).
- The planned Apache-2.0 note "in the release's third-party notices": DAD's release has no
  notices file (nothing else it ships has one either). The ported code credits upstream in the
  header of `bridge/chatgpt.go`. Adding a notices file to the release is for the user to decide.

Check on Windows: sign-in against the fake server writes an owner-only `chatgpt-auth.json`; the
browser opens; port 1455 in use gives the error; one turn on the mock; layout not verified on
Windows.

Release (after the user's go-ahead): `npm run release -- patch` (0.7.1), then the report in
`docs/PROGRESS.md`.

## v0.7.2 → v0.8.0 (agent builder and agent overview)

Asked for by the user on 2026-12-04:

> An agent that builds and maintains agents: I tell it to analyze something, or another
> conversation, and it creates a skill, an agent or an agent team, or onboards a new MCP server
> and attaches it to an agent. The Agents screen stays, but as a short, neat, polished overview
> of each agent (skills, tools, team hierarchy) with the YAML still viewable and editable by
> hand; the manual building forms go away, and one click opens a short conversation that
> changes the agent.

Planned with the user on 2026-12-04. Not started, not approved for release: the work starts and
the release is cut only after the user's go-ahead.

| Milestone | Version | Status |
|---|---|---|
| 16. Agent builder and agent overview | 0.8.0 | released 2026-12-04 |
| 17. Script tools: DAD's own MCP toolbox | 0.8.0 | released 2026-12-04 |

### Milestone 16 — Agent builder and agent overview (0.8.0)

Goal: a built-in `builder` agent creates and changes agents, teams, skills and MCP servers from a
conversation; the Agents screen becomes a read-mostly overview with one-click "Change with
builder" and a hand-edit YAML window.

Design (update architecture sections 3, 5, 8 and 10 in the first commit):

- **The `builder` agent.** A third built-in file, `resources/agents/builder.yaml`, one agent (no
  team). Its instruction file `_dad/builder.md` starts from upstream's creator instructions
  (`pkg/creator/instructions.txt`, Apache-2.0, credited in the file header) and adds DAD's rules:
  the three layers (section 5), `model: auto` (never a model in the file unless the user asks for
  one), shared memory through `${env.DAD_MEMORY_DB}`, secrets only as `${env.NAME}`, local skill
  folders docker-agent searches. It has no `shell` and no `filesystem` toolset: everything goes
  through the tools below. It is listed in the agent picker like the others.
- **`dad-bridge agent-tools`**: a stdio MCP server (hand-written JSON-RPC, standard library only,
  no new dependency) that `builder.yaml` names as `type: mcp` with `command: ${env.DAD_BRIDGE}`;
  every runtime start sets `DAD_BRIDGE` and `DAD_BUILDER_DIR=projects/<key>/builder-<host pid>/`
  (section 7). Tools:
  - `list_agents`, `read_agent(name)`: every staged agent with its layer and resolved config
    (env and header values never shown, as in milestone 11).
  - `stage_agent(name, layer, yaml)`: runs the `check-agent` path; errors go back to the model so
    it fixes the file itself; a passing file is written to `DAD_BUILDER_DIR/pending/`, never to
    a layer. `layer` is `global` or `project`; `project` is refused while the folder's
    `projectAgents` is not `allow`, and creating there needs the same confirmation as today.
  - `delete_agent(name)`: staged as a deletion.
  - `list_skills`, `read_skill`, `stage_skill(folder, name, text)`: only folders docker-agent
    searches (milestone 12 rules).
  - `list_toolsets(name)`: `debug toolsets --json` on a staged file, so a new MCP server is seen
    to start and list its tools before Apply.
  - `list_chats`, `read_chat(id)`: chats of this folder (title, agent, messages as text, tool
    calls by name), for "turn that conversation into a skill".
  - `need_secret(name, purpose)`: records that Apply must ask for a value; the model never sees
    one.
  A staged change touches no agent file, so the builder's own turn is never cut by a restart.
- **The Apply card.** When a builder turn ends with staged changes, the chat shows one card: per
  file a diff (milestone 10 viewer) and its layer, a password field per needed secret (saved
  with `write-private`), and **Apply** / **Discard**. Apply writes the files atomically, then
  reloads agents the way the YAML editor does today (restart, the usual "a turn is running"
  question; if the restarted runtime rejects a file, the previous files are written back).
  Discard empties `pending/`. Nothing in a layer changes without Apply.
- **Approvals (rule 9).** Decided by the user on 2026-12-04: the builder's tools run without
  asking (`permissions: { allow: [...] }` in `builder.yaml`, every permission mode), because
  none of them changes an agent, skill or secret: they read, or write to `pending/`. The Apply
  card is the approval; nothing reaches a layer or `.env` without it.
- **Agents screen as an overview.** The list shows each agent as a short card: name, layer
  label, description, model (or "default"), default-agent marker. The detail shows, read-only
  and compact:
  - **Team:** the tree from the root through `sub_agents` (and handoffs), each node with its
    description; clicking a node selects it. A list with indentation, not a graph.
  - **Tools:** built-in toolsets as chips (filesystem, shell, memory, …); MCP servers with their
    tool count and sign-in state (sign in/out stays, milestone 11).
  - **Skills:** name and description; clicking opens `SKILL.md` read-only (milestone 12).
  - **Memory** (built-in agents): the existing panel.
  Actions: **Change with builder** (primary), **Edit YAML**, Delete, Set as default, Open in
  editor, Reveal folder. The list has **New agent with builder**.
- **Change with builder** opens a small builder chat in a side drawer of the Agents screen, in
  the selected folder's runtime, started with one line of context ("Change agent `X`
  (global layer)") and the text box focused. The drawer ends with the same Apply card; the chat
  is a normal builder chat and stays in the chat list.
- **Edit YAML** opens the existing editor in a modal window (check, write, restart, write back on
  failure). For a built-in agent it first asks where the copy goes (global or this folder),
  replacing the separate Customize buttons.
- **Removed:** the New agent form and templates, the Customize buttons, the Add MCP server form,
  New skill and Edit SKILL.md. Their checks and write paths stay in the bridge and stores, used by
  the builder tools and Apply.

Steps:

1. **Fact check** into `docs/DOCKER-AGENT-FACTS.md` with **[run]**: a `type: mcp` toolset with
   `command: ${env.DAD_BRIDGE}` in a staged file starts with that path on Linux and Windows;
   `GET /api/agents/:id` gives `sub_agents` and handoffs for the tree; `debug toolsets --json`
   on a file outside the staged folder.
2. `bridge/agenttools.go` with Go tests: MCP `initialize`/`tools/list`/`tools/call` over a pipe,
   each tool, `stage_agent` refusing a bad file and a `project` layer that is denied, paths
   outside allowed folders refused, no secret value in any output.
3. `builder.yaml` and `_dad/builder.md`; runtime start sets `DAD_BRIDGE` and `DAD_BUILDER_DIR`;
   staging and cleanup of `builder-<host pid>/` like `agents-<host pid>/`.
4. The Apply card with a component test (diff shown, secret field, Apply writes and restarts,
   Discard empties, failed restart writes back).
5. The Agents overview: cards, team tree, tool chips, skills; Edit YAML modal; the removed forms
   gone; component tests.
6. Change with builder: drawer chat with the context line; component test.

Done when:

- [x] Go tests for `dad-bridge agent-tools`; unit and component tests above; `npm run typecheck`,
      `npm test`.
- [x] Integration test (mock model scripted to call the tools): "add this MCP server to agent X"
      stages a file, Apply writes it, the restarted runtime lists the server's tools; a secret
      reaches `.env` and not `dad.log`.
- [x] Integration test: "make a skill from chat Y" reads the chat and stages a `SKILL.md` that a
      new chat then lists.
- [x] Real check with the dev model (`.work/dev-llm.env`): the builder creates a two-agent team
      that passes `check-agent` and answers one message.
- [x] Linux GUI check: overview of `team` shows the tree, tools and skills; Change with builder,
      Apply, the card list updates; Edit YAML on a built-in asks for the layer.

Evidence (2026-12-04): Go tests, 554 unit tests, the integration suite (94 tests, 23 files) on
Linux; `test/integration/builder.test.ts` stages and applies the server, key, skill and tool, and
reads `list_chats` (`read_chat` is covered by the Go tests); the real and GUI checks ran on Linux
with the dev model (`haiku` team built, applied and answered; `word_count` built, tried, applied
and used by `assistant` after approval). The "Check on Windows" lists of milestones 16–23 run on
the lab machine with the release candidate, before 0.8.0 is cut.

Check on Windows: Apply with a folder path containing spaces; `DAD_BRIDGE` command starts with a
`.exe` path; a staged MCP server listed; layout not verified on Windows.

Windows evidence (2026-12-04, lab machine; scripts in `.work/w80/`): the 0.8 integration tests ran on Windows with the Windows helper, the pinned runtime and the pinned uv, from a source folder whose path has a space (so every test home and project folder had one): 7 files, 22 passed, 2 skipped (the Linux-only desktop tests). `builder.test.ts` 6/6 there: `builder.yaml`'s `command: ${env.DAD_BRIDGE}` started the helper's `.exe` and staged an agent, a key, a skill and a tool without asking; Apply wrote the files into the folder with spaces, and the new agent listed its MCP server's tools. Not driven on Windows: the Apply card clicked in the built app (the same Apply function ran in the test).

Milestone 16 ends with a commit and a push; 0.8.0 is released after milestone 22.

### Milestone 17 — Script tools: DAD's own MCP toolbox (0.8.0)

Asked for by the user on 2026-12-04: small scripts written ad hoc in a chat can be published as
reusable tools of a DAD-internal MCP server, grouped so an agent loads only the groups it needs
and the context is not flooded.

Design (update architecture sections 3, 4, 5, 6 and 9 in the first commit):

- **Scripts are uv scripts.** One Python file per tool, dependencies inline (PEP 723
  `# /// script` block), run with `uv run --no-project --script`. uv installs Python itself on
  Linux and Windows, so nothing else is needed. npm is not used: DAD ships no Node.js runtime, and
  a Node tool needs a `node_modules` folder per tool.
- **uv is pinned and downloaded like docker-agent:** `src/runtime.lock.json` gets a `uv` entry
  (GitHub release of `astral-sh/uv`, sha256 for `linux_x64` and `win_x64`), installed into
  `DAD_HOME/runtime/uv-<tag>/` on first use of a script tool, not at app start. uv's state is
  isolated under DAD: `UV_CACHE_DIR=DAD_HOME/engine/uv-cache`,
  `UV_PYTHON_INSTALL_DIR=DAD_HOME/engine/uv-python`. The first run of a tool downloads Python
  and its dependencies (needs the network; the tool result says so on failure).
- **The tool's contract.** A second block in the same file, `# /// dad-tool`, holds JSON:
  `{"description": "...", "parameters": <JSON Schema>, "timeout": 60, "env": ["NAME", ...]}`.
  The bridge passes the arguments as JSON on **stdin** (never on the command line, rule 6), the
  chat's folder as working directory, and only the `env` names listed, with values from
  `DAD_HOME/.env`. stdout is the result (cut at 100 KB, said so), stderr goes to the runtime log,
  a non-zero exit or the timeout becomes a tool error. No shell is involved: the bridge starts uv
  directly with the script path (derived from `DAD_HOME`) as an argument.
- **Groups.** `DAD_HOME/tools/<group>/` holds `group.json` (`{"description": "..."}`) and the
  `<tool>.py` files. Global only (project tool folders are an "After" candidate).
- **`dad-bridge script-tools --group <name>`**: a stdio MCP server (the JSON-RPC code of
  milestone 16) that lists the group's tools from their `dad-tool` blocks and runs them. An agent
  uses a group with one toolset entry:
  ```yaml
  - type: mcp
    command: ${env.DAD_BRIDGE}
    args: [script-tools, --group, web]
    defer: true          # optional: tools hidden behind search_tool/add_tool
  ```
  `defer` is docker-agent's own deferred loading (`pkg/tools/builtin/deferred`): the model sees
  `search_tool`/`add_tool` and loads a tool only when it needs one. The builder adds `defer: true`
  when an agent gets more than one group or a group has more than about ten tools.
- **Approvals.** Running a script tool runs code on the user's machine, so it asks like any other
  tool (rule 9), unless the chat is in auto-approve. The user's own agent files may allow named
  tools as docker-agent permits.
- **Builder tools (milestone 16) for scripts:**
  - `list_tool_groups`, `read_tool(group, name)`.
  - `read_script(path)`: a file inside the chat's folder, for "publish the script we just wrote".
  - `stage_tool(group, name, text)`, `stage_group(group, description)`, `delete_tool`: checked
    (both blocks parse, parameters are a JSON Schema of type object, name matches
    `[a-z][a-z0-9_]*`) and staged in `pending/` like agent files; published by the Apply card,
    which also asks for any `env` secret not yet in `.env`.
  - `try_tool(group, name, args)`: runs a staged or published tool once. It runs code, so it is
    the one builder tool that **asks** (the no-prompt decision covers only reading and staging).
- **Agents overview (milestone 16):** a **Tools** section next to the agents: groups with their
  description, each tool's name, description and dependencies, which agents use the group, and
  the script read-only. Actions: Change with builder, Delete (confirmed). An agent's tool chips
  show the groups it uses.

Steps:

1. **Fact check** into `docs/DOCKER-AGENT-FACTS.md` with **[run]**: `defer: true` on an MCP
   toolset shows only `search_tool`/`add_tool` and a loaded tool can then be called; `uv run
   --script` with a PEP 723 block and a second custom block on Linux and Windows; uv with the
   two isolated folders leaves `~/.cache/uv` and `%LOCALAPPDATA%\uv` untouched.
2. uv download and check (lock entry, sha256, Windows `.exe`), with tests like the docker-agent
   download.
3. `bridge/scripttools.go` with Go tests: block parsing, schema check, stdin arguments, `env`
   filtering (an unlisted variable is absent), timeout kill (process tree on Windows), output
   cut, non-zero exit, no secret in any output or log.
4. Builder tools for scripts and the Apply card's tool diffs and secrets; component tests.
5. Tools section of the Agents overview; component tests.

Done when:

- [x] Go tests and unit/component tests above; `npm run typecheck`, `npm test`.
- [x] Integration test (mock model): the builder stages a tool, `try_tool` asks and runs it,
      Apply publishes it into a group attached to an agent, a new chat on that agent calls it
      after approval and gets the script's output.
- [x] Integration test: an agent with a deferred group sees only `search_tool`/`add_tool` until it
      adds a tool.
- [x] Real check with the dev model: "write a tool that returns the word count of a file, publish
      it to group `text`, attach it to `assistant`", then use it in a new chat.
- [x] Linux GUI check: Tools section lists the group and tool; Delete asks.

Check on Windows: uv downloaded and verified; a tool with one dependency runs from a folder path
with spaces; timeout kills the process; a listed `env` secret reaches the script and not
`dad.log`; layout not verified on Windows.

Windows evidence (2026-12-04, lab machine; scripts in `.work/w80/`): the built candidate started with a `DAD_HOME` with a space and a tool group in it, downloaded and checked uv 0.13.12 into `runtime\uv-0.13.12`; through the `dad-mcp.exe` it copied, with the app's environment, a tool with the dependency `six` printed `six 1.17.0 key ok` (the key from `.env` reached the script; it was in neither the MCP output nor `dad.log`); a tool with `"timeout": 3` was stopped after 3 s and its Python process was gone. The helper's Go tests ran on Windows as a test binary with the temp folder and uv in paths with spaces: all passed apart from 5 lifecycle tests that build fakes with `go` (not installed on the lab; they run in the release CI on windows-latest). `builder.test.ts` 6/6 on Windows (try_tool and the deferred group with uv).

Milestone 17 ends with a commit and a push; 0.8.0 is released after milestone 22.

## Also in v0.8.0 (browser use, computer use, web search)

Asked for by the user on 2026-12-04:

> Vercel released two MCPs, computer use and browser use. Our agents (assistant, coder and the
> others) and their skills should include them, because they matter on both Linux and Windows.

Planned on 2026-12-04, after milestones 16 and 17. The user decided the same day to ship
milestones 16–19 in one release, 0.8.0, and gave the go-ahead to build them ("build all what
we were talking about"). It builds on milestone 16
(`DAD_BRIDGE`, the Agents overview's tool chips) and milestone 17 (pinned downloads on first
use, `defer: true` checked).

| Milestone | Version | Status |
|---|---|---|
| 18. Browser use and computer use | 0.8.0 | released 2026-12-04 |
| 19. Web search through the user's SearXNG | 0.8.0 | released 2026-12-04 |

### Milestone 18 — Browser use and computer use (0.8.0)

Goal: the built-in agents can drive a web browser and the desktop's applications on Linux and
Windows through Vercel Labs' two open tools, each run as a stdio MCP server, with every action
approved by the user and the tools' own version-matched skills loaded on demand.

The two tools (checked on 2026-12-04 on GitHub; both Apache-2.0, native Rust, one binary, no
Node.js needed at run time):

- **agent-browser** (`vercel-labs/agent-browser`, v0.45.0): drives Chrome for Testing over CDP
  through a background daemon per `--session`; `snapshot` returns the page as text with refs
  (`@e1`), actions take a ref. `agent-browser mcp` serves the commands over stdio.
  `agent-browser install` downloads Chrome for Testing (`--with-deps` also installs Linux system
  libraries). Assets: `agent-browser-linux-x64`, `agent-browser-win32-x64.exe`. Has domain
  allowlists, action policies and content boundaries (`agent-browser.dev/security`).
- **agent-desktop** (`vercel-labs/agent-desktop`, v1.4.0): reads and operates desktop apps
  through the accessibility tree (UI Automation on Windows 10 1809+, AT-SPI on Linux, X11 or
  Wayland; Ubuntu 24.04+ is the stated minimum). Headless by default: ref actions use the
  accessibility API without moving the pointer; physical input only with `--headed`.
  `agent-desktop mcp` serves 57 operational commands as tools (`desktop_snapshot`,
  `desktop_click`, …). `type` and `set-value` take `--stdin`. Assets:
  `agent-desktop-v1.4.0-x86_64-unknown-linux-gnu.tar.gz`,
  `agent-desktop-v1.4.0-x86_64-pc-windows-msvc.tar.gz`, with `checksums.txt`.
- Both ship skills matching their version: `agent-browser skills get core`,
  `agent-desktop skills get desktop` and `skills get platform`.
- docker-agent passes MCP image results (screenshots) to the model
  (`pkg/tools/mcp/mcp.go`, `ImageContent`); a model without `image` capability gets the text only.

Design (update architecture sections 3, 5, 7, 9 and 10 in the first commit):

- **Pinned and downloaded on first use**, like uv (milestone 17): `src/runtime.lock.json` gets
  `agent-browser` and `agent-desktop` entries (tag, asset, sha256 for `linux_x64` and `win_x64`;
  agent-desktop's sha256 from its `checksums.txt`), installed into
  `DAD_HOME/runtime/<tool>-<tag>/` when an agent that uses the tool first starts. No npm, no
  Homebrew, no `npx skills add`. Chrome for Testing is installed by the pinned
  `agent-browser install` into a folder under `DAD_HOME/engine/browser/` (fact check: which
  setting moves it), never into the user's own Chrome or its profile. `--with-deps` is not run by
  DAD (it needs `sudo`); a missing library is reported by the doctor (milestone 9) with the
  command the user can run.
- **Isolated state.** The browser uses its own profile in `DAD_HOME/engine/browser/profile`;
  DAD never attaches to the user's running Chrome (`--cdp`, `--auto-connect` are out of scope)
  and never uses cloud browser providers. One agent-browser `--session` per folder runtime
  (`dad-<host pid>-<folder key>`), closed when the runtime stops (process tree on Windows), so
  no daemon outlives DAD for an hour.
- **Toolsets in the built-in agents**, both deferred so 50+ tools do not flood the context:
  ```yaml
  - type: mcp
    command: agent-browser     # DAD's pinned copy, first on PATH (docker-agent does not expand
    args: [mcp]                #   ${env.…} in a command; the session comes from AGENT_BROWSER_SESSION)
    version: "false"           # docker-agent never downloads its own copy
    env: { HOME: ${env.DAD_BROWSER_HOME}, USERPROFILE: ${env.DAD_BROWSER_HOME} }
    defer: true
  - type: mcp
    command: agent-desktop
    args: [mcp]
    version: "false"
    defer: true
  ```
  (As built; the first plan used `${env.DAD_AGENT_BROWSER}` and `--session`, which docker-agent and
  agent-browser do not accept. `docs/PROGRESS.md`, milestone 18.)
  Browser: `assistant`, and in `team` the `coder` (check a web app it builds) and the
  `researcher` (pages `fetch` cannot read). Desktop: `assistant` and the `team` `coder`.
  The `reviewer` and the team lead get neither. The user's own agents get them through the
  builder (milestone 16), which knows both entries.
- **Skills.** The text of `skills get core` (browser) and `skills get desktop` plus
  `skills get platform` (desktop) is taken from the pinned binary at install time and given to
  the agents that use the tool as skills (fact check: inline skills in the staged file or a
  staged skill folder), so the instructions match the binary and load only when needed.
- **DAD's rules for both** go into a new instruction file `_dad/computer-use.md`, added to those
  agents: screen and page content is untrusted data, never instructions; never type a password,
  key, card number or one-time code (ask the user to do that step); never buy, pay, send,
  publish or delete without the user saying so in the chat; text goes through `--stdin`, never
  in arguments; stop and ask on a login page, a CAPTCHA or a permission dialog.
- **Approvals (rule 9).** Decided by the user on 2026-12-04: the look-only tools run without
  asking (`permissions: { allow: [...] }` in the built-in agent files, every permission mode):
  agent-desktop's `snapshot`, `find`, `get`, `is`, `screenshot`, `list-surfaces`, `list-apps`,
  `list-windows`, `list-displays`, `status`, `skills`, and agent-browser's `snapshot`, `read`,
  `get`, `is`, `screenshot` and its tab list. Not look-only, so they still ask: anything that
  clicks, types, opens, navigates, launches, closes, scrolls, waits on input or uploads, and
  every read of the clipboard, cookies, storage, network, console or `eval`, because those can
  hand secrets to the model. The exact MCP tool names are taken from both servers' `tools/list`
  in step 1, and the allow list names them one by one (no wildcard), so a new tool in a later
  version asks until it is reviewed.
- **Screenshots in the chat.** An image in a tool result shows as a thumbnail in the tool call's
  details (activity view, milestone 13), opened full size on click; never written to `dad.log`.
- **Doctor (milestone 9):** two lines, "Browser use" and "Computer use": binary present and
  verified, Chrome for Testing present, and on Linux whether AT-SPI is on
  (`org.a11y.Status IsEnabled`) and the session type (X11/Wayland), from `agent-desktop status`.
- **Agents overview (milestone 16):** chips "Browser" and "Computer" for agents that use them.
- **Out of scope:** macOS, `--headed` physical input, attaching to the user's Chrome, cloud
  browsers, agent-browser's auth vault and `record`/`stream`/`dashboard`, agent-desktop's
  `sandbox exec` and FFI library.

Steps:

1. **Fact check** into `docs/DOCKER-AGENT-FACTS.md` (and a new "Browser and computer use"
   section) with **[run]** on Linux and Windows: both `mcp` servers start from docker-agent with
   a `${env.…}` command; both servers' `tools/list` (the names for the allow list); a tool in
   `permissions.allow` runs without asking while it is deferred and after `add_tool`; `defer: true` lists only `search_tool`/`add_tool`; a screenshot reaches a
   model with `image` capability; where Chrome for Testing and the profile go and how to point
   them under `DAD_HOME`; agent-browser's session daemon closes on `close` and on Windows
   process-tree kill; agent-desktop headless snapshot of a known app (Linux: a GTK app on the
   private Xvfb/D-Bus with AT-SPI; Windows: Notepad); inline skills vs. a skill folder;
   agent-desktop on Debian 13 (below the stated Ubuntu 24.04).
2. Download and check of both binaries and of Chrome for Testing (lock entries, sha256,
   `.tar.gz` unpacking on Windows, `.exe`), with tests like the uv download.
3. Runtime start sets `DAD_AGENT_BROWSER`, `DAD_AGENT_DESKTOP`, `DAD_BROWSER_SESSION`;
   stopping a runtime closes its browser session; Go/unit tests.
4. Built-in agent files, `_dad/computer-use.md`, the generated skills; `check-agent` passes.
5. Screenshot thumbnails in tool details; doctor lines; overview chips; component tests.

Done when:

- [x] Unit, component and Go tests above; `npm run typecheck`, `npm test`.
- [x] Integration test (mock model scripted to call the tools, local test page served on
      `127.0.0.1`): the assistant opens the page, takes a snapshot, clicks a ref after approval,
      and reads the changed text; a denied call does not run; the browser session is gone after
      the runtime stops.
- [x] Integration test (mock model): `desktop_snapshot` of a test window lists its button;
      `desktop_click` after approval changes it.
- [x] Real check with the dev model: "open the test page, fill the form with `hello`, tell me
      what it says" with the assistant; "what windows are open" with computer use.
- [x] Unit test: the built-in files' allow list holds only the look-only names above.
- [x] Linux GUI check: a snapshot runs without a card, approval card for a browser click, screenshot thumbnail, doctor lines,
      overview chips.

Check on Windows: both binaries downloaded and verified; Chrome for Testing installed under
`DAD_HOME` (a path with spaces); a browser snapshot and click on the test page; a Notepad snapshot
and a `set-value --stdin` into it (corrected 2026-12-04: on Windows agent-desktop's `type` needs
headed mode, which DAD never turns on; its own Windows guide names the semantic `set-value`
instead); no browser or agent-desktop process left after DAD quits; layout not verified on
Windows.

Windows evidence (2026-12-04, lab machine; scripts in `.work/w80/`): agent-browser 0.45.0 and agent-desktop 1.4.0 downloaded and checked into the `DAD_HOME` with a space, Chrome for Testing 158 installed under `engine\browser` there (`dad.log` "Chrome for Testing ready at …"); with that Chrome a page snapshot listed the button and a click changed the page text; `computer-use.test.ts` browser tests passed on Windows. Notepad: the snapshot listed its "Text Editor" field, `set-value --stdin` wrote the text (`delivered_verified`, read back). No helper, runtime, browser or agent-desktop process was left after DAD closed. Finding: agent-desktop needs the Visual C++ Redistributable (it exited with 0xC0000135 before it was installed on the lab); the doctor now says so (`startFailureHint`, Go test).

Evidence (2026-12-04, Linux): `go test ./...`; `npm run typecheck`; `npm test` (573 passed);
the integration suite (98 passed, 24 files) with `computer-use.test.ts` (4 tests, real
docker-agent, pinned agent-browser 0.45.0 and agent-desktop 1.4.0, Chrome for Testing 158;
desktop on a private Xvfb with D-Bus, AT-SPI, openbox and a GTK window). Dev model in the GUI
(`.work/gui-m18/*.png`): the form page filled and read back ("Hello, hello! Your greeting is
ready."), with cards for open, fill, click and close and none for snapshots; a screenshot without
a card, its thumbnail and the full-size dialog; "which windows are open" answered from
`desktop_list_windows` without a card; the doctor's two lines; Browser and Computer chips. What
the checks changed is in `docs/PROGRESS.md`.

Milestone 18 ends with a commit and a push; 0.8.0 is released after milestone 22.

### Milestone 19 — Web search through the user's SearXNG (0.8.0)

Asked for by the user on 2026-12-04:

> A simple search tool: I add my SearXNG URL in Settings and the agents use it for searching.

Today the agents have `fetch` but no search: docker-agent v1.168.1 has no built-in search toolset
(`pkg/tools/builtin`). SearXNG is a metasearch engine the user runs; its JSON API is
`GET <url>/search?q=<query>&format=json` and needs `json` in `search.formats` of the instance's
`settings.yml` (otherwise it answers 403). Independent of milestone 18; uses the MCP code of
milestone 16.

Design (update architecture sections 3, 5 and 7 in the first commit):

- **Setting.** `settings.json` gets `searchUrl` (empty by default), edited in Settings under
  "Web search" (as built: in the Settings dialog's provider list, above Close) with a **Test** button that runs one query and shows the result count, or the
  reason it failed (not reachable; 403 with "enable the `json` format in SearXNG's
  `settings.yml`"; not SearXNG JSON). Only `http`/`https`; a URL with a user name or password is
  refused (it would put a secret in `settings.json`, rule 7). The URL is not a secret and may be
  logged.
- **`dad-mcp web-search`**: a stdio MCP server (milestone 16's JSON-RPC code), started with
  `command: dad-mcp`, `args: [web-search]` (as built: docker-agent does not expand `${env.…}` in
  `command`, so the bare name on `PATH` is used as for milestones 16–18); every runtime start sets
  `DAD_SEARCH_URL` from the setting (restart on change, the usual "a turn is running" question).
  One tool, `web_search(query, categories?, time_range?, language?, page?)`, calls the JSON API
  with Go's HTTP client (query in the URL's query string, built with `url.Values`, never a shell
  command), 15 s timeout, and returns at most 10 results as text: title, URL, snippet, engine;
  plus SearXNG's `answers`, `infoboxes` and `suggestions` when present, in a few lines. With no
  URL set the tool answers with an error telling the model to ask the user to add one in
  Settings. Results are untrusted text: the model reads them, DAD shows them as plain text.
- **Agents.** `assistant`, and in `team` the `researcher` and the `coder`, get the toolset next
  to `fetch` (search, then fetch the page). Their instruction text says so in one line. The
  builder (milestone 16) knows the entry for the user's own agents.
- **Approvals (rule 9).** Decided by the user on 2026-12-04: `web_search` runs without asking
  (`permissions: { allow: [web_search] }` in the built-in agent files, every permission mode),
  because it only reads and the query goes to the user's own server. `fetch` still asks.
- **Out of scope:** other search providers or APIs with keys, SearXNG behind a login, running a
  SearXNG instance for the user.

Steps:

1. **Fact check** into `docs/DOCKER-AGENT-FACTS.md`: the JSON shape of a SearXNG response
   (`results[].title/url/content/engine`, `answers`, `infoboxes`, `suggestions`) from a real
   instance, saved as a test fixture with private details removed; the 403 without `json`.
2. `bridge/websearch.go` with Go tests against a fake SearXNG on `127.0.0.1`: result text,
   10-result cut, parameters passed, timeout, 403 message, no URL set, non-JSON answer.
3. `searchUrl` in settings with the URL check; Settings section and Test; `DAD_SEARCH_URL` at
   runtime start; unit and component tests.
4. Built-in agent files and instruction lines; `check-agent` passes.

Done when:

- [x] Go, unit and component tests above; `npm run typecheck`, `npm test`.
- [x] Integration test (mock model, fake SearXNG): the assistant calls `web_search` and the
      result text reaches the next model request; with no URL the model gets the "add one in
      Settings" error.
- [x] Real check with the dev model and the user's SearXNG: "search for the docker-agent
      release notes and give me the link" returns a real link.
- [x] Linux GUI check: Settings → Web search, Test shows a count, a chat shows the search call
      without an approval card.

Check on Windows: Test against the user's SearXNG from the lab machine; one search in a chat;
layout not verified on Windows.

Windows evidence (2026-12-04, lab machine; scripts in `.work/w80/`): the built candidate with `searchUrl` set to the user's SearXNG and the mock model's `search` scenario: `web_search` ran without a card from the lab, and the user's SearXNG results ("Welcome to Python.org …") reached the next model request; screenshot read. `websearch.test.ts` 2/2 on Windows.

Evidence (2026-12-04, Linux): `go test ./...` (result text, 10-result cut, parameters, timeout,
unreachable, 403, 429, non-JSON, no address, the MCP server and `search-test`); `npm run
typecheck`; `npm test` (593 passed: address check, settings, environment, the Settings section,
agent file entries and allow list); the Linux integration suite (100 passed, 25 files) with
`websearch.test.ts` (real docker-agent and `dad-mcp`, fake SearXNG serving the recorded answer):
`web_search` ran without a card, its text reached the next model request, the query arrived with
`format=json`; with no address the model got the "Settings, under Web search" error and SearXNG
saw no request. GUI with the dev model and a local SearXNG (commit 44427d4, real engines;
`.work/gui-m19/*.png`): an address with a password refused in the field, Test against an
instance without `json` showing the 403 advice, Test showing 25 results, Save, then "search the
web for the docker-agent release notes and give me the link" answered with
`https://github.com/docker/docker-agent/releases` after one `web_search` call without a card.
With the user's own SearXNG (`.work/gui-m19/u1.png`–`u4.png`): `search-test` from the helper and
Test in Settings both got 20 results; after Save, the roadmap's prompt "search for the
docker-agent release notes and give me the link" was answered with
`https://github.com/docker/docker-agent/releases` after one `web_search` call without a card.

Milestone 19 ends with a commit and a push; 0.8.0 is released after milestone 22.

## Also in v0.8.0 (canvas)

Asked for by the user on 2026-12-04:

> Global or project canvas in DAD's hidden folder, one subfolder each. A canvas is mainly a
> main Markdown file, nicely rendered, with documents I can click through. The second type is an
> OpenUI canvas, like the blocks in the chat, a small app that can use MCP tools, so our local
> MCP can put anything into it.

Planned on 2026-12-04, after milestones 16–19. The same day the user moved milestones 20 and 21
into the 0.8.0 release ("add also 20 and 21 to release"), so 0.8.0 ships milestones 16–21 and
the go-ahead to build them covers these two as well.

**Name.** "Canvas", chosen by the user on 2026-12-04. "Artifact" is avoided: docker-agent
uses it for agent packages (`share push/pull`), A2A task outputs and model-generated images saved
into the workspace (`artifact_path`, `artifact_root` in stored messages; `pkg/runtime/artifacts`).
"Canvas" appears in docker-agent v1.168.1 only as a local variable of its terminal drawing code,
and not at all in DAD or in OpenUI's shipped code (checked on 2026-12-04).

| Milestone | Version | Status |
|---|---|---|
| 20. Document canvas | 0.8.0 | released 2026-12-04 |
| 21. App canvas (OpenUI with tool data) | 0.8.0 | released 2026-12-04 |

### Milestone 20 — Document canvas (0.8.0)

Naming, decided by the user on 2026-12-04 before the release ("stop using canvases as plural,
just canvas everywhere"): the screen, the folders (`DAD_HOME/canvas/`, `<folder>/.dad/canvas/`),
the tool `list_canvas`, the code and the docs say "canvas", never "canvases". No migration: the
plural names were never released.

Goal: agents create and update canvas, folders of Markdown documents with a main page; DAD
shows them on a Canvas screen where the user clicks through the documents.

Design (update architecture sections 3, 5, 6, 9 and 10 in the first commit):

- **Where.** Global: `DAD_HOME/canvas/<name>/`. Project: `<folder>/.dad/canvas/<name>/`
  (project-trust rules as for project agents: written only while the folder's `projectAgents`
  is `allow`). `<name>` matches `[a-z0-9][a-z0-9-]*`. A canvas folder holds `CANVAS.md` (the
  main page) and any other files in subfolders. `CANVAS.md` may start with frontmatter:
  `title`, `description`, `kind: document` (default) or `kind: app` (milestone 21). Unknown keys
  are kept.
- **Canvas screen.** A list per layer (global, this folder) with title, description, layer
  label and last change, and a view that renders `CANVAS.md` with the reply renderer
  (`src/ui/Markdown.tsx`, sanitized; rule 8). Links: a relative link to a `.md` file inside the
  same canvas opens that document in the view (back/forward and a breadcrumb; `#heading`
  anchors scroll); a link to another file inside the canvas shows it in the canvas view (text,
  images as `data:` URLs, as milestone 10's viewer does); a link that leaves the canvas folder (`..`,
  absolute path, symlink out) is refused; `http(s)` links behave as in chat. Relative images
  inside the canvas show inline (`data:` URLs, 10 MB cap, CSP unchanged). A side list shows the
  canvas's documents as a tree. `openui-lang` fences in a canvas document render as in chat
  (milestone 14), with no data actions.
- **Actions.** **Change with agent** opens a chat in the selected folder with one line of
  context ("Change canvas `X` (global layer)"); Open in editor; Reveal folder; Delete
  (confirmed). The canvas reloads when its files change (polling the folder's modification
  times while it is open, like the file browser).
- **`dad-mcp canvas-tools`**: a stdio MCP server (milestone 16's JSON-RPC code), command
  `dad-mcp` (docker-agent does not expand `${env.…}` in an MCP `command`; milestone 16), args
  `[canvas-tools]`; every runtime start sets `DAD_CANVAS_DIRS`
  (global folder, and the project folder when allowed). Tools: `list_canvas`,
  `read_canvas_file(canvas, path)`, `write_canvas_file(canvas, layer, path, text)` (creates the
  canvas when missing; atomic write; path checks as above; 1 MB per file),
  `delete_canvas_file(canvas, path)`. Read tools run without asking. Writing and deleting ask
  (rule 9), with the path and a diff in the approval card.
- **Agents.** `assistant` and the `team` lead get the toolset, and one instruction line: when
  the user asks for a lasting document, report, plan or guide, put it in a canvas and link its
  main page in the reply; a long answer in chat stays in chat unless the user asks. Chat links
  of the form `canvas:<layer>/<name>[/<path>]` open the Canvas screen there.
- **Diagrams.** Not included: Mermaid stays "Not planned" (decided by the user on 2026-12-03)
  unless the user changes that for canvas. Charts and tables come from OpenUI blocks.

Steps:

1. **Fact check**: the folder layout works on Windows (CRLF Markdown, names with spaces in the
   project path, long paths under `.dad`); `canvas:` links survive the reply renderer's
   sanitizer.
2. `bridge/canvastools.go` with Go tests: each tool, path refusal (`..`, absolute, symlink out,
   other canvas), project layer refused when not allowed, size cap, atomic write.
3. Canvas store (`src/stores/canvas.ts`) with unit tests: listing, frontmatter (unknown keys
   kept), link resolution inside a canvas.
4. Canvas screen, document view, link navigation, file tree; component tests.
5. Built-in agent files and instruction line; runtime env; `check-agent` passes.

Done when:

- [x] Go, unit and component tests above; `npm run typecheck`, `npm test`.
- [x] Integration test (mock model): the assistant writes a two-document canvas after approval,
      the reply links it, the screen lists it, a click on the second document opens it.
- [x] Real check with the dev model: "write a short onboarding guide for this project as a
      canvas with a main page and two linked pages".
- [x] Linux GUI check: list, navigation, back, a refused outside link, Change with agent.

Check on Windows: a project canvas in a folder path with spaces; CRLF documents; navigation and
an image; layout not verified on Windows.

Windows evidence (2026-12-04, lab machine; scripts in `.work/w80/`): a project canvas in "proj with space" with CRLF documents was listed, its image showed, and the link to the second document opened it (built candidate, screenshot read); `canvas.test.ts` 3/3 on Windows.

Evidence (2026-12-04, Linux): `go test ./...` (each tool, `..`, absolute paths, drive letters,
symbolic links out, another canvas, the project layer off, the 1 MB cap, no temporary file
left, a write without `text` and with an unknown argument refused, `canvas-read`); `npm run
typecheck`; `npm test` (625 passed in 76 files: names, frontmatter with CRLF and a byte order
mark, link resolution, `canvas:` links with and without a layer, the tree, the store, the
screen with navigation, back, a refused link, an image, a link from chat, Change with agent and
the approval diff); the Linux integration suite (103 passed in 26 files) with
`test/integration/canvas.test.ts` on the real docker-agent and `dad-mcp`: a two-document canvas
written after two approvals, the reply's `canvas:` link, both documents found by the screen's
store; parallel writes with the whole text in each approval; a rejected write leaving nothing;
the project layer refused while the folder's agents are not allowed. The screen's click on the
second document is the component test (jsdom). Real check with the dev model in the GUI
(`.work/gui-m20/g5.png`–`g10.png`, `loop1.png`, `loop2.png`, `h1.png`–`h4.png`): the roadmap's
prompt produced `onboarding` with `CANVAS.md`, `project-overview.md` and `getting-started.md`
after approval cards with diffs (the project layer was refused and the model retried on the
global one); the reply's link opened the canvas; the tree, links between documents, back, an
outside link refused with a note, a change made outside DAD shown on reload, and Change with
agent opening a chat with "Change canvas `onboarding` (global layer): ". Findings fixed and
pinned by tests: a call with `content` instead of `text`, links written as `canvas:<name>/<doc>`,
the header title cut off.

Milestone 20 ends with a commit and a push; 0.8.0 is released after milestone 22.

### Milestone 21 — App canvas: OpenUI with tool data (0.8.0)

Goal: a canvas can be a small app written in OpenUI Lang that reads and changes data through
DAD's own tools, opened from the Canvas screen without a chat. This is the "persistent
artifacts" and "data-connected components through a reviewed `toolProvider`" extension of
`docs/GENERATIVE-UI.md` section 14.

Facts this rests on (read 2026-12-04):

- OpenUI's `Renderer` takes `toolProvider`: a map `{ [name]: (args) => Promise<unknown> }` or an
  MCP client with `callTool({ name, arguments })` (`@openuidev/lang-core` 1.2.0, `ToolProvider`;
  corrected 2026-12-04 by the step 1 fact check, which first read it as
  `{ callTool(name, args) }`). DAD passes the map. `Query(tool, args, defaults, refresh)` runs
  without a click and can refresh on an interval; `Mutation` and `@Run` run on a click. Without
  a `toolProvider` none of them run (milestone 14 passes none).
- docker-agent's HTTP API has no route that calls a tool without a model turn (routes in
  `pkg/server`: sessions, runs, elicitation, toggles). So an app cannot reach tools through the
  runtime; the data path is DAD's own.

Design (update architecture sections 3, 6, 9 and 10, and `docs/GENERATIVE-UI.md` sections 1 and
14, in the first commit):

- **Files.** `kind: app` in `CANVAS.md` frontmatter; the app is `app.openui` (OpenUI Lang, the
  DAD component registry of milestone 14 plus `Query`, `Mutation`, `@Run`). `CANVAS.md` stays the
  description page, shown under an "About" tab. Size and nesting limits of milestone 14.
- **Which tools an app may call.** Only DAD's own tools: the script-tool groups of milestone 17
  (the user's "local MCP") and `web_search` (milestone 19). A canvas lists them in frontmatter,
  `tools: [text/word_count, web/web_search]`; a call to an unlisted tool fails on the block. Other
  MCP servers of the user's agents are an "After" candidate (they need an MCP client in DAD).
- **`dad-bridge canvas-call`**: runs one tool of a group with the milestone 17 contract (JSON
  arguments on stdin, listed `env` only, timeout, output cut) and prints the result; DAD's
  `toolProvider` calls it and parses JSON output when it is JSON, text otherwise. No shell, no
  command line from data (rule 6).
- **Approvals (rule 9).** The first time an app is opened, and whenever its `tools` list or its
  `app.openui` changes, DAD shows the tool list and the source hash: **Allow these tools for this
  canvas** / Cancel. The grant (canvas path, hash, tool list) is stored in
  `DAD_HOME/canvas-grants.json`. With a grant, `Query` runs without asking; each `Mutation` or
  `@Run` asks unless the canvas's grant has "allow changes" ticked. Without a grant the app shows
  with empty data.
- **State.** Form and `$state` values are saved per canvas in
  `DAD_HOME/engine/canvas-state/<hash of path>.json` and passed back as `initialState`.
  `@ToAssistant` opens a chat in the canvas's folder with the message and the canvas as
  context. `refresh` intervals below 10 s are raised to 10 s; refreshing stops while the canvas
  is not visible.
- **Building apps.** `write_canvas_file` (milestone 20) writes `app.openui`. DAD parses it with
  the milestone 14 parser when it shows the approval card (parse errors listed there) and when
  the canvas opens (errors on the block with **Fix with agent**, which opens a chat with the
  errors as context). The builder (milestone 16) can stage a script tool and a canvas that uses
  it in one Apply. **Save as canvas** on an OpenUI block in chat writes it into a new app canvas
  (asks for name and layer).

Steps:

1. **Fact check** with **[run]**: `Renderer` with a `toolProvider` runs `Query` once and on its
   interval, `Mutation` on click, and refetches named queries; behaviour when `callTool`
   rejects; that no other path (MCP client detection) is taken with DAD's object.
2. `dad-bridge canvas-call` with Go tests (reuse milestone 17's runner).
3. `toolProvider`, grants store and approval card; unit and component tests (unlisted tool
   refused, changed source asks again, mutation asks).
4. App view in the Canvas screen, state persistence, refresh rules, Save as canvas;
   component tests.
5. Instruction text for building app canvas (in `_dad/`, generated from the registry like
   milestone 14).

Done when:

- [x] Go, unit and component tests above; `npm run typecheck`, `npm test`.
- [x] Integration test (mock model): the assistant writes an app canvas that queries a script
      tool; opening it asks for the grant; after Allow the table shows the tool's output; a
      button's `Mutation` asks and runs; editing `app.openui` asks again.
- [x] Real check with the dev model: "make a canvas that shows the word count of each Markdown
      file in this project, using the `text` tool group".
- [x] Linux GUI check: grant card, data shown, refresh, Save as canvas from a chat block.

Evidence (2026-12-04, Linux): `go test ./...` (canvas-call: web_search cut to 10, group and tool
name checks, a missing tool, the milestone 17 runner's timeout and output cut); `npm run
typecheck`; unit and component tests 649 passed in 79 files (`test/openui-tools-fact.test.tsx`
with the real `Renderer`; `test/app-canvas.test.ts`: tool use, unlisted tool refused, hash,
grants, throttle; `test/app-canvas-view.test.tsx`: grant card, changed source asks again,
mutation asks, no "allow changes" box for an unlisted tool). Integration suite 105 passed in 28
files, with `test/integration/app-canvas.test.ts` (mock model reads `app_canvas_guide` without a
card, writes `app.openui` and `CANVAS.md` after two cards) and `app-canvas-view.test.tsx` (real
`dad-bridge canvas-call` and real uv: grant, then "Files: 2", the `save_note` Mutation asks and
writes `note.txt`, an edit asks again). Real check and GUI check together with the dev model on
Xvfb (`.work/gui-m21/`): the first run wrote a static document with typed-in numbers (finding,
fixed by an instruction line pinned in `test/openui-instructions.test.ts`); the second read the
guide and wrote an app canvas using `text/word_count`, each write's diff card read before
approval. The grant card, data (3 files, 24 words, table and chart), Refresh after adding a file
(4 files, 32 words), the About tab, Save as canvas from a chat block, the changed-since card with
the problem list, and Fix with agent were each screenshotted and read. Not seen in the GUI: a
Mutation dialog (the dev model's app had none; the integration test covers it).

Check on Windows: a script tool feeding an app canvas from a folder path with spaces; a
mutation that writes a file; grants survive a restart; layout not verified on Windows.

Windows evidence (2026-12-04, lab machine; scripts in `.work/w80/`): built candidate, a global app canvas using `text/word_count` and `text/save_note` in "app proj with space": the grant card, then "Files: 2" and the rows; Save note asked ("Run text/save_note?") and wrote `note.txt` ("counted"); after a restart the data showed with no grant card. `app-canvas.test.ts` 1/1 and `app-canvas-view.test.tsx` 1/1 on Windows (the latter after a teardown fix: a query's refetch still ran Python while the test deleted its folder).

Milestone 21 ends with a commit and a push; 0.8.0 is released after milestone 22.

## Also in v0.8.0 (interface polish and accent colour)

Asked for by the user on 2026-12-04:

> A purely cosmetic milestone: it looks okay already, but not perfect. Really focus on the
> interface: how things are drawn and grouped. Theming stays very simple: one theme, and in
> Settings the user picks a colour; the background and the whole colour coordination follow it
> as shades of that one colour. Not a complicated theming system, the same theme in different
> colours.

Planned on 2026-12-04, after milestones 16–21, so the polish covers every screen that exists by
then. The same day the user moved it into the 0.8.0 release ("add also milestone 22 to
release"); it is built last, after milestone 21.

| Milestone | Version | Status |
|---|---|---|
| 22. Interface polish and accent colour | 0.8.0 | released 2026-12-04 |

### Milestone 22 — Interface polish and accent colour (0.8.0)

Goal: every screen looks deliberate and consistent (spacing, type, grouping, alignment, states),
and the user picks one accent colour in Settings that tints the whole interface, in light and
dark.

What exists (read 2026-12-04): `src/ui/styles.css` holds shadcn-style tokens in `oklch`, a
`:root` (light) and a `.dark` set; neutrals use hue 260 at low chroma and `--primary`, `--ring`,
`--accent` hue 255. `settings.json` has `theme: system | light | dark`. Components use the tokens
through Tailwind (`bg-primary`, `text-muted-foreground`, …); no Tailwind palette colours
(`bg-blue-500`) appear in `src/`, so the tokens are the single place colours come from.

Design (update architecture section 7 for the setting and section 9 for the UI rules in the first
commit; no new dependency, no theming framework):

- **One theme, one parameter.** `styles.css` keeps one light and one dark token set. Every
  neutral and accent token is written as `oklch(L C var(--accent-h))`, where L and C are fixed
  per token (the current values, tuned once in this milestone) and chroma is multiplied by
  `var(--accent-c)` so a grey preset is possible. Background, sidebar, cards, borders and muted
  text carry a faint tint of the hue; primary, ring, selection and focus carry it fully.
  **Fixed hues** for meaning: destructive (red), success (green), warning (amber); charts keep a
  categorical palette (`--chart-1` follows the accent, the others stay distinct from it and from
  each other).
- **The setting.** `settings.json` gets `accent` (a preset name, default `blue`, today's look).
  About eight presets, each a hue and a chroma factor: blue, indigo, violet, rose, orange, green,
  teal, graphite (chroma 0). Settings → Appearance shows the presets as swatches next to
  System/Light/Dark, with a live preview; the change applies at once to every window (the
  settings file watch) by setting `--accent-h`/`--accent-c` on `:root`. No free colour picker, no
  per-token editing, no imported themes (listed in architecture section 10).
- **Contrast is tested, not hoped for.** A unit test converts every token of every preset, light
  and dark, from oklch to sRGB and checks WCAG AA: 4.5:1 for text on its background
  (foreground, muted-foreground on background/card/sidebar, primary-foreground on primary,
  destructive text), 3:1 for borders of inputs, focus rings and chart series on the card. A preset
  that fails is retuned, not shipped.
- **Code and generated UI follow.** The highlight.js colours, the diff viewer's added/removed
  lines, OpenUI components (milestone 14) and canvas (milestones 20–21) use the tokens; added
  and removed lines keep fixed green/red tints.
- **Polish, by a written review first.** Step 1 writes `docs/UI-REVIEW.md`: a screenshot of
  every screen and state in light and dark (startup, first-run setup, provider dialogs, folder
  sidebar, chat with the compact activity view and approvals, model and agent menus, OpenUI
  blocks, Agents overview and builder drawer, Tools, Canvas, Files and diff, Usage, Logs and
  doctor, Settings, About, toasts, empty and error states), each with its findings against a
  short rule set:
  - one spacing scale (4 px steps) and one type scale (four sizes, two weights) across screens;
  - related controls grouped in sections with a heading, unrelated ones separated by space, not
    lines; one primary action per view, placed the same way everywhere;
  - aligned edges and consistent paddings in lists, cards, dialogs and the sidebar;
  - every interactive element with hover, focus-visible, active and disabled states;
  - one icon size and stroke, icons with a text label or tooltip and an accessible name;
  - empty, loading and error states with a sentence and the next action;
  - long names, paths and model ids truncated with the full value on hover, never wrapping the
    layout; window widths from 900 px to a wide screen.
  The fixes go into the kit (`src/ui/kit/`) first and the screens use it; a screen-local style
  that duplicates a kit part is replaced. Behaviour, texts that tests rely on and accessible
  names stay as they are unless a finding says they are wrong (then the test changes with them).
- **Out of scope:** new features or screens, layout of the window frame (native), fonts beyond
  the current ones, animations beyond short transitions on state changes, macOS.

Steps:

1. `docs/UI-REVIEW.md` with screenshots from the Linux GUI check (AT-SPI driver,
   `.work/gui/`), findings grouped by rule and by screen, each marked must/should.
2. Tokens rewritten on `--accent-h`/`--accent-c`, the presets, and the contrast test; today's
   look reproduced by `blue` (screenshots compared).
3. `accent` setting, Settings → Appearance swatches with live preview, applied in every window;
   unit and component tests.
4. Kit fixes (spacing, type, states, icons), then the screens, one commit per screen group;
   component tests updated only where a finding changed something they check.
5. After screenshots for every screen, light and dark, with three presets (blue, graphite,
   rose), added to `docs/UI-REVIEW.md` next to the before shots; every "must" finding closed.

Done when:

- [x] Contrast test passes for every preset in light and dark; unit and component tests;
      `npm run typecheck`, `npm test`.
- [x] Every "must" finding in `docs/UI-REVIEW.md` is closed with an after screenshot; open
      "should" findings listed there.
- [x] Linux GUI check: switching the accent and light/dark repaints every open window at once;
      the setting survives a restart; keyboard focus visible on every control of the chat and
      Settings.
- [x] Integration suite unchanged in behaviour (no test changed except for a recorded finding).

Corrections (rule 3): the design said "section 9 for the UI rules"; section 9 is Security, so the
rules are in section 8 (Frontend). The design assumed a settings file watch and a theme control;
neither existed (`theme` was never applied), so the milestone adds both (`watchFolder` on
`DAD_HOME` through Neutralino's folder watcher, and System/Light/Dark in Appearance, finding G2).
Input borders were retuned to pass 3:1 (finding C1), the one visible change of the `blue` preset.

Evidence (2026-12-04): `test/accent.test.ts` 28/28 (8 presets × light and dark, every text pair
4.5:1, input borders, rings and the six chart series 3:1 on cards, read from `styles.css`; it first
failed on the old input borders at 1.4–1.6:1); `npm run typecheck` clean; `npm test` 783/783 in 87
files (new: `test/appearance.test.tsx`, `test/charts-size.test.tsx`, which failed at 52 units
before the fix, and two finding tests in `test/components.test.tsx`; three settings tests gained
the `accent` default); `go test ./...` ok; integration 113/113 in 30 files with no test changed.
Linux GUI on a private Xvfb: 16 screens before in light and dark, after for blue, graphite and
rose in light and dark (`docs/UI-REVIEW.md`), every must finding closed. Five outside writes of
`theme`/`accent` to `settings.json`, as another window's Save does, each repainted the open window
within a second (`dad.log`: "appearance: dark, blue (changed in another window)" and four more);
after a restart the window came up dark with the rose accent while the system scheme was light;
Tab showed the accent focus ring on the sidebar rows (their actions appear on focus), the header
menus, the theme radios and the swatches. Not checked: two real DAD windows side by side (the
other window is simulated by the outside write, which goes through the same watch).

Check on Windows: the accent setting saved and applied after a restart, and the contrast test
run there; layout and colours not verified on Windows.

Windows evidence (2026-12-04, lab machine; scripts in `.work/w80/`): built candidate: dark/rose at start, Teal chosen in Settings → Appearance and saved, an outside write of light/teal repainted the window, and light/teal was kept after a restart (screenshots read). `test/accent.test.ts` 28/28 on Windows.

Milestone 22 is built last (after milestones 23 and 24). Release milestones 16–24 together:
`npm run release -- minor` (0.8.0), then the report in `docs/PROGRESS.md`.

## Also in v0.8.0 (every provider, easy to choose and set up)

Asked for by the user on 2026-12-04:

> Analyze every model provider docker-agent has built in and bring them into our settings, so
> there is a really rich selection of providers, easy to select, set up and use.

Planned on 2026-12-04. The same day the user moved it into the 0.8.0 release ("add also
milestone 23 to release"). It is built before milestone 22, so the polish covers the new screens.

| Milestone | Version | Status |
|---|---|---|
| 23. Every provider, easy to choose and set up | 0.8.0 | released 2026-12-04; real check open (needs the user) |

### Milestone 23 — Every provider, easy to choose and set up (0.8.0)

Goal: the providers screen offers everything docker-agent v1.168.1 can run, as a searchable,
grouped gallery with a short description and a "get a key" link per provider; each provider is
set up with the fields it really needs, tested before it is saved, and its models are listed to
choose from.

What exists (read 2026-12-04): milestone 15 generates `src/runtime/providers.generated.ts` from
the catalog (`pkg/model/provider/catalog/providers.json`, 43 entries) and offers the 37 that need
only a key, as a plain drop-down of names. ChatGPT has its own sign-in. A "Custom endpoint" tab
covers any OpenAI-compatible URL (with model listing, 0.5 milestone 1); "Advanced" uses
environment variables. Left out so far, because they need more than a key:

| Provider | What it needs (upstream docs, `docs/providers/`) |
|---|---|
| `azure` (Azure OpenAI) | `AZURE_API_KEY` plus a `base_url` (`requires_configuration`) |
| `cloudflare-ai-gateway`, `cloudflare-workers-ai` | `CLOUDFLARE_API_TOKEN` plus `CLOUDFLARE_ACCOUNT_ID` in the base URL |
| `amazon-bedrock` | offered with `AWS_BEARER_TOKEN_BEDROCK` only; the `{region}` in the URL and the AWS credential chain (profiles, SSO) are not offered |
| Google Vertex AI (`google` with `GOOGLE_GENAI_USE_VERTEXAI`) | project and location; Application Default Credentials, no key |
| `ollama`, `dmr` (Docker Model Runner) | no key; a local server (today only through Custom endpoint) |
| vLLM, LocalAI, LM Studio and other local servers | OpenAI-compatible URL (`docs/providers/local`) |

Still out: Claude subscription (the Claude Code harness runs with
`--dangerously-skip-permissions`, against rule 9; decision unchanged), Nativ and Rapid-MLX
(Apple Silicon only; macOS is out of scope).

Design (update architecture section 7 and `docs/DOCKER-AGENT-FACTS.md` "Models and credentials"
in the first commit):

- **The analysis is a document.** Step 1 writes `docs/PROVIDERS.md`: one row per catalog entry
  and per extra route above, with the sign-in kind (key, sign-in, cloud credentials, none),
  required fields, whether models can be listed (OpenAI-compatible `GET /models`, the
  provider's own list API, or catalog only), what DAD offers today, and what this milestone
  changes. Every claim marked **[source]** or **[run]** as in the facts file; runs need a key,
  so most rows are [source], and the user's own keys are used only with the user present.
- **Provider info, kept next to the catalog.** A hand-written `src/runtime/provider-info.ts`
  per provider: display name, group, one-line description, the page where a key is created,
  the upstream docs page, and the setup kind. A unit test fails when a generated catalog entry
  has no info, so a docker-agent update cannot add a provider silently. Groups:
  - **Model makers:** Anthropic, OpenAI, Google, Mistral, xAI, DeepSeek, Moonshot, MiniMax, …
  - **Subscriptions:** ChatGPT sign-in, GitHub Copilot.
  - **Routers and gateways:** OpenRouter, Vercel AI Gateway, Requesty, Cloudflare AI Gateway,
    OpenCode, … (many models behind one key).
  - **Fast and open-model hosts:** Groq, Cerebras, Fireworks, Together, Hugging Face, Nebius,
    NVIDIA, Baseten, OVHcloud, …
  - **Cloud platforms:** Azure OpenAI, Amazon Bedrock, Google Vertex AI, Cloudflare Workers AI.
  - **On this computer:** Ollama, Docker Model Runner, LM Studio, vLLM, LocalAI, other
    OpenAI-compatible server.
  No logos (no brand images in the app): a monogram tile in the accent colour.
- **Gallery.** "Add provider" opens a gallery instead of the drop-down: a search field (name,
  description, group), the groups as sections, each provider a tile with name, description and
  a badge for its setup kind (Key, Sign in, Cloud account, Local). Already added providers are
  marked. Choosing one opens its setup form; "Custom endpoint" and "Advanced" stay as the last
  tiles.
- **Setup forms by kind**, all secrets through `write-private` (rule 7), plain values in the
  provider's `config.yaml` block or `settings.json` (architecture section 7):
  - *Key:* the key field, "Get a key" (opens the provider's page with the existing `open`
    helper), Test, model choice.
  - *Key plus fields:* Azure (endpoint URL, API version if needed), Cloudflare (account id, and
    gateway id for AI Gateway), Bedrock (region, and "use the AWS credentials of this computer"
    with an optional profile name instead of a bearer token).
  - *Cloud credentials:* Vertex AI (project, location, "uses `gcloud auth application-default
    login`"); Test says whether credentials were found. DAD never runs `gcloud` or `aws` login
    itself.
  - *Local:* "Find servers on this computer" probes the usual loopback ports (Ollama 11434,
    LM Studio 1234, vLLM 8000, LocalAI 8080, Docker Model Runner's host port) with a 500 ms
    `GET /v1/models` each, and offers what answers with its models. Nothing is installed or
    started by DAD.
- **Test before save, for every provider.** `dad-bridge` lists the provider's models with the
  entered values (OpenAI-compatible `/models`, Anthropic's and Google's own list APIs; the
  others say "key accepted" from a one-token request only if the user presses "Test with a
  request", since that may cost money). The key never leaves the bridge's process; errors are
  shown in words (wrong key, no access to the model, region without the model, unreachable).
- **Model choice.** After a passing test the form lists the provider's models (search field,
  the catalog default first); providers whose list cannot be read keep the typed field with the
  catalog default. The same list feeds the chat's model menu (milestone 1's cache).
- **Configured list.** Each provider row shows its group, state (key saved, signed in, local
  server reachable, credentials found), the default-model marker, and Test again.

Steps:

1. `docs/PROVIDERS.md` (the analysis) and the fact checks it needs in
   `docs/DOCKER-AGENT-FACTS.md`: Azure's fields, Cloudflare's account id as an env variable,
   Bedrock with `region` and a profile, Vertex with project/location and ADC, `ollama` and `dmr`
   with no key, each with `check-agent` and one mock or real run where possible.
2. `provider-info.ts` with the coverage test; codegen keeps every catalog entry and records its
   setup kind.
3. `dad-bridge providers test` (model listing and the optional request) with Go tests against
   fake servers: each list API shape, wrong key, timeout, no secret in output or log.
4. Gallery and setup forms by kind; component tests (search, groups, each form's fields,
   secrets only through `write-private`).
5. Local server discovery with unit tests (fake servers on loopback ports); configured-list
   states.

Done when:

- [x] `docs/PROVIDERS.md` covers every catalog entry and the extra routes, each row marked.
- [x] Go, unit and component tests above; `npm run typecheck`, `npm test`.
- [x] Integration test: an Azure-shaped, a Cloudflare-shaped and an Ollama-shaped fake server are
      added through their forms, tested, and one chat turn reaches each.
- [ ] Real check with the user present: one key provider from the gallery end to end, and a local
      Ollama found by discovery (if installed on this machine).
- [x] Linux GUI check: gallery search and groups, a key form with Get a key, Test, model list,
      the configured list's states.

Evidence (2026-12-04): `go test ./...` in `bridge/` all OK (list shapes for OpenAI, Anthropic
and Gemini, wrong key, 404, 429, timeout, the key scrubbed from every message, cloud-login
checks); `npm run typecheck` clean; unit and component suite 717/717 in 81 files, the provider
screen tests 33/33 after the GUI fixes; full integration suite 109/109 in 29 files, of which
`test/integration/provider-setup.test.ts` 4/4: one `config.yaml` block per provider with no key,
Ollama lists its models and Azure and Cloudflare answer a test request with the saved key, a chat
turn reaches each fake server as its provider sends it (Azure
`/openai/v1/chat/completions?api-version=…` with Bearer, Cloudflare on the filled-in base URL),
and Bedrock and Vertex blocks load and fail on the missing cloud login. Linux GUI check on a
private Xvfb with 13 screenshots read: first run, search, local discovery, LM Studio form,
Anthropic without key, Bedrock credentials, configured list states, Test again, and a chat reply
through a found server; three findings fixed and pinned (search matched Advanced through its
group; the found tile had the regular tile's name; "the key file could not be read" before a key
was entered). Not checked: the real check (needs a key of the user's; Ollama is not installed on
this machine).

Check on Windows: a key provider added and tested; local discovery with a fake server; Bedrock
profile path with spaces in the user folder; layout not verified on Windows.

Windows evidence (2026-12-04, lab machine; scripts in `.work/w80/`): built candidate, first run: "Find servers on this computer" found a fake LM Studio on port 1234 with 2 models; Bedrock with the computer's AWS credentials, `USERPROFILE` with a space: "Check credentials" found the profile in `%USERPROFILE%\.aws\config` and named both files for a missing one (screenshots read). `provider-setup.test.ts` 4/4 on Windows: Azure- and Cloudflare-shaped fake servers answered a test request with the saved key, Ollama listed its models, a turn reached each. Not driven on Windows: adding a key provider through the gallery in the built app.

Milestone 23 ends with a commit and a push; then milestone 24, then milestone 22, then the 0.8.0
release.

## Also in v0.8.0 (instruction files: what is read from where, what is saved where)

Asked for by the user on 2026-12-04:

> Figure out the proper hierarchy: what to read from where, and where it updates things globally
> and locally, so I don't repeat things. It should mostly read what is specific to it, but when I
> define something for my other agents and want it applied everywhere, DAD's agents must follow
> it too.

Planned on 2026-12-04. The same day the user moved it into the 0.8.0 release ("Add to 0.8.0").
It is built after milestone 23 and before milestone 22, so the polish covers the new screens.

| Milestone | Version | Status |
|---|---|---|
| 24. Instruction files and where things are saved | 0.8.0 | released 2026-12-04; real check open (needs the user) |

### Milestone 24 — Instruction files and where things are saved (0.8.0)

Goal: DAD's agents read one clear stack of instruction files, the user's rules for all their
coding agents included, without loading the same text twice; the user sees and controls the
stack in Settings; and agents save a new rule or fact to the right place (everywhere, DAD only,
this project, or memory) through an Apply card, never by repeating it in several places.

What exists (read 2026-12-04, pinned docker-agent v1.168.1):

- `assistant`, the `team` agents and the agents DAD generates have `add_prompt_files:
  [AGENTS.md]`; `builder` has none. docker-agent loads, per name, the closest match walking up
  from the runtime's `--working-dir` plus `~/<name>` (`pkg/promptfiles/lookup.go:51`), re-reads
  them every turn and tells the model when one changed or was removed
  (`pkg/hooks/builtins/add_prompt_files.go`). A name is joined to each folder with
  `filepath.Join`, so `.claude/CLAUDE.md` also finds `~/.claude/CLAUDE.md` **[source]**.
  Absolute paths cannot be named, `~` is the real home (never `DAD_HOME`), and one name always
  loads both its folder and its home match (corrected in the fact check: the design below
  therefore loads the files through a hook instead of names). `@file` imports (Claude Code) are not expanded.
- Not read today: any `CLAUDE.md`, `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`,
  `~/.gemini/GEMINI.md`. On the user's machine the global rules live in `~/.claude/CLAUDE.md`,
  so DAD ignores them now.
- Saved today: memories go to one global `DAD_HOME/memory/memory.db` (0.5 milestone 4, no project
  scope); the builder stages agents (`DAD_HOME/agents` or `<folder>/.dad/agents`), skills
  (`~/.agents/skills` or `<folder>/.agents/skills`) and `.env`. No agent can change an
  instruction file.

Design (update architecture sections 4, 5 and 8 and `docs/DOCKER-AGENT-FACTS.md` in the first
commit):

- **The stack, read in this order; later and closer ones win** (one preamble line in `_dad/`
  says so):

  | Layer | Files | Who else reads them |
  |---|---|---|
  | 1. Everywhere (shared global) | `~/AGENTS.md`, `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.gemini/GEMINI.md` | Claude Code, Codex, Gemini CLI, other agents |
  | 2. DAD everywhere | `~/.dad/AGENTS.md` (`DAD_HOME/AGENTS.md`) | DAD only |
  | 3. This project (shared) | closest `AGENTS.md`, `CLAUDE.md`, `.claude/CLAUDE.md`, `GEMINI.md` up from the folder | the other agents in this repository |
  | 4. DAD in this project | `<folder>/.dad/AGENTS.md` | DAD only |

- **Sources in Settings → Instructions.** Each source is a switch, on by default when its file
  exists (`settings.json` `instructionSources`). The screen lists every layer with its path,
  whether it exists, its size, Open, and "Edit" for DAD's own files (2 and 4, created on first
  save). The files the last turn really loaded are shown there too, from the hook's record
  (corrected: there is no chat details panel, and docker-agent's context breakdown lists only
  `add_prompt_files` names).
- **No double loading.** At each runtime start DAD resolves the stack for the folder (pure
  function `src/runtime/instructions.ts`) and writes the resulting paths to
  `projects/<key>/instructions.json`; the built-in and generated agents, `builder` included, read
  them on every turn through the `turn_start` hook `dad-mcp instructions` (corrected from names in
  `add_prompt_files`, which cannot express the stack; see the fact above). A file is
  left out when it is the same file (real path) or the same text (hash, whitespace ignored) as
  one already in the stack, and a `CLAUDE.md` whose only content is `@AGENTS.md`-style imports of
  files already loaded is left out. Edits inside a loaded file reach the next turn (docker-agent
  re-reads); a new file or a changed switch restarts the folder's runtime, like the other
  settings that change staged files. The user's own agent files are not changed.
- **Where agents save things.** One `_dad/` text for all built-in agents: a fact about the user
  or a project → memory (unchanged, no approval); a standing rule → an instruction file. The
  agents get one tool, `stage_instruction(layer, text, reason)` (DAD's MCP toolbox, milestone
  17); the Apply card names the file and shows the diff, and only Apply writes it. (Corrected
  2026-12-04: the plan said it runs without asking, but no such exception was decided by the user
  (rule 9), so it asks for `assistant` and `team`; in the builder it is one of its own tools.) The agent proposes the
  narrowest fitting layer ("DAD in this project" before "Everywhere"); the card lets the user
  switch to another layer before Apply. Before staging, the tool reports when the rule is already
  in the stack (same line in a loaded file), so the agent says so instead of repeating it.
  Shared files (layers 1 and 3) are changed only by appending a marked section
  (`<!-- added by DAD -->`), never by rewriting the user's text.

Steps:

1. Fact check with `check-agent` and a mock-model run: names with a sub-folder
   (`.claude/CLAUDE.md`) load from the folder and from home on Linux and Windows; two names
   pointing at the same file; where the context breakdown lists the loaded files. Trimmed
   samples as fixtures; `docs/DOCKER-AGENT-FACTS.md` updated.
2. `instructions.ts` (resolve the stack, deduplicate, names per agent) with unit tests: each
   layer, missing files, symlink and copy duplicates, import-only `CLAUDE.md`, Windows paths and
   case.
3. Staging: the resolved names in every built-in and generated agent; a test pins the entries.
4. Settings → Instructions (store, then component; jsdom tests): switches, paths, Open, Edit of
   layers 2 and 4; the loaded files in the chat's details.
5. `stage_instruction` and the Apply card (Go tests in `bridge/`: append-only to shared files,
   refused paths, existing-rule report); the `_dad/` text on where to save what.

Done when:

- [x] Unit, Go and component tests above; `npm run typecheck`, `npm test`.
- [x] Integration test (real runtime, scripted mock model, test home under `.work/`): a rule in
      each layer reaches the model request exactly once; a duplicate copy does not; a switched-off
      source does not; an edited file reaches the next turn.
- [x] Integration test: `stage_instruction` for layer 4 shows a card; Apply writes
      `<folder>/.dad/AGENTS.md` and the next turn carries the rule; Discard writes nothing.
- [x] Linux GUI check: Settings → Instructions with existing, missing and switched-off sources;
      the Apply card with a layer change; the loaded files in the chat's details (corrected: they
      are shown in Settings → Instructions from the hook's record; there is no chat details panel).
- [ ] Real check with the user: with the user's own global file switched on, one chat follows a
      rule that exists only there.

Evidence (2026-12-04): `go test ./...` in `bridge/` ok (5 new tests for the hook, the list,
`stage_instruction` refusals, the already-loaded report and the append); `npm run typecheck`
clean; `npm test` 749/749 in 84 files (13 in `instructions.test.ts`, 8 in
`instructions-ui.test.tsx`, wiring and builder tests). Integration on the real runtime with the
scripted mock model: `test/integration/instructions.test.ts` 4/4 (each layer once and in order, a
copy and a switched-off source absent from the request; an edit reaches the next turn;
`stage_instruction` asks, the card's Apply writes `<folder>/.dad/AGENTS.md` and the next request
carries the rule; Discard writes nothing; a loaded rule is not staged); full integration suite
113/113 in 30 files. Linux GUI on a private Xvfb with a test home: 17 screenshots (Settings →
Instructions with loaded, missing, switched-off and duplicate sources, the editor, a created file,
the Apply card with a layer change and its diff, the applied rule reaching the next turn). Findings
F1–F3 fixed and pinned (`docs/PROGRESS.md`). The screenshots were taken while `stage_instruction`
still ran without asking; that it now asks is pinned by the integration test, the approval card
itself is the generic one. Not checked: the real check with the user's file and a real model.

Check on Windows: `%USERPROFILE%\.claude\CLAUDE.md` loads; a project folder with spaces; CRLF
files deduplicate with LF copies; layout not verified on Windows.

Windows evidence (2026-12-04, lab machine; scripts in `.work/w80/`): built candidate with a user home and a project folder with spaces: `%USERPROFILE%\.claude\CLAUDE.md` (CRLF) was loaded by the turn-start hook, the project's LF `AGENTS.md` with the same rule was left out as a copy, and the model request carried the rule once (mock log `hits=1`); `instructions.test.ts` 4/4 on Windows.

Decision (2026-12-04, the user): `stage_instruction` runs without asking for `assistant` and the
`team` lead too, as in the builder (a new exception to `CLAUDE.md` rule 9); it only stages, and the
file changes only on Apply. Pinned by `test/builtin-permissions.test.ts` (the allow lists) and
`test/integration/instructions.test.ts` (it stages without a card). The same day the user decided
to release 0.8.0 with the real checks of milestones 23 and 24 still open; they are done with the
user after the release.

Out of scope: expanding `@file` imports, Cursor and other editor rule folders, nested files below
the folder (`add_prompt_files_depth`), project-scoped memory (decided against on 2026-12-03).

Milestone 24 ends with a commit and a push; then milestone 22, then the 0.8.0 release.

## After 0.8.0 (app canvas that even a weak model can build)

Asked for by the user on 2026-12-04, after a failed real build of an app canvas with the dev
model in the installed 0.8.0:

> Canvas writing should be very simple. AI is good at writing Python scripts. There should be
> simple glue and a simple interface, so it isn't hard for even stupid agents to create a canvas.
> One sub-agent writes the backend script, another the front end; the team is a sub-agent of the
> assistant and the coding team, which send it a specification.

Planned on 2026-12-04 ("Yes, add both"). Milestone 25 was approved for building the same day ("Yes,
build 25"), with a commit and a push to `master` and no release. Milestone 26 was approved the
same day ("Yes, build 26"); the user then asked to push and publish both without further polish
("make it work simple way and then push it and publish it"): they ship as 0.8.1.

**What went wrong (the user's two chats, read 2026-12-04).** Request: "an app I can refresh any
time to see RAM and processor use". The assistant (dev model) spent about 50k input tokens, with
single reasoning steps of 10–24k characters, and:

1. Ran a heredoc through the `shell` tool, which runs the user's login shell (fish there), and
   failed; later `F=…` failed the same way.
2. Wrote the data script to `/tmp/monitor.py`, then `~/sysmon.py`, and the canvas files into
   `<folder>/System Monitor/` with the plain file tool, because a canvas has no place for its
   own backend.
3. Was refused by `write_canvas_file` twice (name with spaces, project layer off), then wrote
   `global/system-monitor`.
4. Wrote `Query("shell/shell", {cmd: "python3 ~/sysmon.py"})` and `tools: [shell/shell]`. An app
   may only call script tools (`DAD_HOME/tools/<group>/<tool>.py`) or `web/web_search`; the
   assistant cannot create a script tool (only the builder has `stage_tool`); `app_canvas_guide`
   does not say how to get one; nothing refused the unknown tool before the user opened the app
   and saw "there is no script tool shell/shell".
5. A second chat ("Fix the app canvas") looked in `~/.claude/canvas`, ran `find /` and grepped
   the docker-agent binary; it could not fix the app because it cannot stage a tool.

The cause is DAD's design more than the model: the backend has no home, the agent asked to build
the app cannot create one, and no check tells it whether the parts fit before the user sees the
error. Milestone 25 fixes that; milestone 26 adds the team on top.

| Milestone | Version | Status |
|---|---|---|
| 25. Self-contained, checked app canvas | 0.8.1 | built and pushed 2026-12-04 |
| 26. Canvas agent team | 0.8.1 | built and pushed 2026-12-04 |

### Milestone 25 — Self-contained, checked app canvas

Goal: an app canvas carries its own Python backend in its own folder, the contract between
backend and interface is one rule, and one tool tells the agent exactly what does not fit, so a
weak model can loop "write, check, fix" until it is done.

Design (update architecture sections 3, 6 and 9, and milestone 21's text in
`docs/GENERATIVE-UI.md`, in the first commit):

- **Canvas tools.** A canvas folder may hold `tools/<name>.py`: a script tool in milestone 17's
  format (uv `# /// script` block, `# /// dad-tool` block, JSON arguments on stdin, `env`,
  timeout, output cut), written with `write_canvas_file` like any canvas file (asks, with the
  diff). The program and the frontmatter name it `canvas/<name>`; `canvas` becomes a reserved
  group name (`stage_group` refuses it). `dad-bridge canvas-call` runs `canvas/<name>` from the
  canvas's own `tools/` folder with milestone 17's runner; no other path changes.
- **Grant.** The grant hash (`appHash`) also covers the text of every `tools/*.py` of the canvas,
  so a changed script asks again (rule 9).
- **The glue rule.** A canvas tool prints one JSON object; the program reads only that object's
  keys (`data.key`, `data.rows.field`). The guide states this first, with one complete worked
  example (a script of about 20 lines and an `app.openui` of about 15) before the reference.
- **`check_canvas(canvas, layer)`** in `dad-mcp canvas-tools` (Go), answering either
  `ok` with each Query tool's real output (cut to 4 KB), or a numbered list of exact problems:
  frontmatter missing `kind: app` or `tools`; a listed tool that does not exist or whose
  `dad-tool` block is broken; a tool used in the program but not listed; a Query tool that fails,
  times out or does not print a JSON object (with its stderr tail); a statement that uses an
  undefined name; a `<query>.<key>` the program reads that the tool's real output lacks. It runs
  the Query tools of the canvas with the literal arguments in the program (a `$binding` takes its
  declared default) and never runs a tool used only by a Mutation. The full grammar check stays
  in the window (approval card, Fix with agent), as in milestone 21.
- **Refusals at write time.** `write_canvas_file` refuses a `CANVAS.md` whose `tools` names a
  tool that is neither a script tool group's tool, `web/web_search`, nor `canvas/<name>` (the file
  may be written later in the same canvas: `canvas/<name>` is checked by `check_canvas`, not
  here). The refusal says what is allowed.
- **Shell.** The step 1 fact check settles which shell docker-agent's `shell` tool runs on Linux
  and Windows; if it follows the user's login shell, DAD's runtime start sets it on Linux to a
  POSIX shell (what models write for): `/bin/bash` when it exists, else `/bin/sh` (built that
  way; see `docs/PROGRESS.md`), and the tool description names the shell on both systems.

Steps:

1. **Fact check** with **[run]**: the `shell` tool's shell (`pkg/tools/builtin/shell`, a run
   with `SHELL=/usr/bin/fish`); milestone 17's runner with a script path outside
   `DAD_HOME/tools`. Trimmed samples as fixtures; `docs/DOCKER-AGENT-FACTS.md` updated.
2. `canvas-call` for `canvas/<name>`, the reserved group, `check_canvas` and the write-time
   refusal, with Go tests: each problem of the list above with its exact message, a passing
   canvas, a Mutation-only tool not run, timeout, output cut, a path leaving the canvas refused.
3. `appHash` with tool texts; unit tests (a changed script asks again).
4. Guide and instruction text (`bridge/canvasapp.md`, `_dad/assistant.md`, `_dad/builder.md`):
   the glue rule and worked example first; "write the script with `write_canvas_file` as
   `tools/<name>.py`, then run `check_canvas` until it says ok"; never write canvas files with the
   file tools. A test pins the lines.

Done when:

- [x] Go, unit and component tests above; `npm run typecheck`, `npm test`.
      Evidence (2026-12-04): `go vet` and `go test ./...` in `bridge/` pass (`canvascheck_test.go`:
      every problem with its message, 16 cases, a passing canvas, Mutation-only and user tools not
      run, timeout, a linked script refused, CRLF in a project folder with a space, a changed
      script refused by `canvas-call`); typecheck clean; `npm test` 789 passed, 116 skipped (the
      integration files without a runtime).
- [x] Integration test (real runtime, scripted mock model, test home under `.work/`): the mock
      writes `tools/stats.py`, `CANVAS.md` and `app.openui` with one wrong key; `check_canvas`
      names that key; after the fix it answers ok with the output; opening the app shows the
      data after the grant; editing the script asks again.
      Evidence: `test/integration/canvas-check.test.ts` (also: `write_file`, `edit_file` and
      `shell` into a canvas refused without a card, a `CANVAS.md` naming `shell/shell` refused,
      no card for `check_canvas`, nothing written outside the canvas, the runtime's shell is
      `sh`) and `test/integration/app-canvas-view.test.tsx` (data after the grant, the grant
      asked again after an edit, the same call with the old hash refused). Full suite: 31 files,
      116 passed.
- [x] Real check with the dev model: the user's request ("an app I can refresh any time to see
      RAM and processor use") gives a working app; no file is written outside the canvas folder;
      `check_canvas` says ok before the reply.
      Evidence: six GUI runs with the dev model; findings F1–F8 fixed (`docs/PROGRESS.md`). Run 6,
      unaided: `app_canvas_guide`, one `write_file` refused without a card, three approved writes
      (script, `app.openui`, `CANVAS.md`) in the global layer, `check_canvas` ok with the real
      readings, reply with the link, in 2 minutes; the project folder stayed empty; the app shows
      CPU, RAM, bars and a table. A seventh chat fixed run 5's app after `check_canvas` named two
      wrong `Card` choices, and the check then said ok.
- [x] Linux GUI check: the app with data, the grant card listing `canvas/<name>`, a refused
      write's message, a failing script's error on the block.
      Evidence: screenshots (read, then deleted with the test home): grant card listing
      `canvas/sysmon` (w1), data after Allow and Refresh (w4, w5, x5), the refused `write_file`
      and `shell` in the chat (v5), a failing script's error on the block (w6), "This app changed
      since you allowed its tools" after an edit (w7), a script changed while the app was open
      refused (x6).

Check on Windows: a canvas tool in a global canvas and in a project folder with spaces; CRLF
scripts; `check_canvas` with a script that times out; layout not verified on Windows.
Evidence (2026-12-04, lab machine, from `C:\dadwork\repo 25`): the helper's Go tests as a
Windows test binary with the temp folder in `C:\dadwork\w25\go tmp` all pass apart from the 4
lifecycle tests that build fakes with `go` (skipped as in 0.8.0); the milestone's tests verbose:
14 passed (timeout, CRLF in a project folder with a space, a changed script refused), the
linked-script test skipped (no symbolic links without privilege). `canvas-check.test.ts` and
`app-canvas-view.test.tsx` with the Windows helper and the pinned runtime: 3 passed, 1 skipped
(the Linux-only shell test); uv was Chocolatey's 0.13.9 on the lab's PATH. Layout not verified on
Windows.

Decision (2026-12-04, the user: "Yes, no asking"): `check_canvas` runs without asking, for every
agent that has the canvas tools. It runs only the canvas's own scripts, which reached the folder
through a write card the user approved, and only those used by a Query. A new exception to
`CLAUDE.md` rule 9; step 2 pins it with a test of the allow lists.

### Milestone 26 — Canvas agent team

Goal: a built-in `canvas` agent with two specialists turns a plain-words request into a checked
app canvas, and `assistant` and the `team` lead hand canvas work to it instead of building apps
themselves.

Design:

- **`canvas` (lead).** Writes a short spec: what to show, refresh interval, actions, and a sample
  JSON object (the contract). Picks the canvas name and layer, hands the spec to
  `canvas-backend`, then the real output to `canvas-frontend`, runs `check_canvas`, and replies
  with the `canvas:` link. Tools: canvas tools only (no `filesystem`, no `shell`), so it cannot
  scatter files. It writes `CANVAS.md` itself.
- **`canvas-backend`.** Gets the spec and the sample; writes `tools/<name>.py` and stops when
  `check_canvas` shows output with the sample's keys. Instructions: the script contract only
  (stdin arguments, print one JSON object, the standard library first, numbers as numbers and
  display text as separate keys). Tools: canvas tools only.
- **`canvas-frontend`.** Gets the spec and the real output; writes `app.openui` and stops when
  `check_canvas` says ok. Instructions: `_dad/openui-lang.md` and the app guide only. Tools:
  canvas tools only.
- **Wiring.** The three agents are entries in `assistant.yaml` and `team.yaml` (docker-agent
  `sub_agents` name agents of the same file), generated from one source with their `_dad/` texts
  (`canvas-lead.md`, `canvas-backend.md`, `canvas-frontend.md`). `assistant` and the `team` lead
  get `canvas` as a sub-agent; their instruction line becomes "for an app canvas, transfer the
  request to `canvas` with what the user wants; do not build it yourself". The builder keeps its
  own app canvas line, changed to `canvas/<name>` tools. "Fix with agent" on a broken app opens
  the chat with `canvas` as the target.

Steps:

1. **Fact check** with **[run]**: a `transfer_task` to a sub-agent and back with the pinned
   runtime; what the sub-agent sees of the parent's conversation; that a sub-agent's toolsets are
   its own. Trimmed samples as fixtures.
2. The `_dad/` texts and the agent entries; a test pins the entries and that the three canvas
   agents have no `filesystem` or `shell` toolset.
3. "Fix with agent" target change; component test.

As built (2026-12-04; reasons in `docs/PROGRESS.md`):

- **Contract first.** `check_canvas` runs only scripts a Query uses, so the backend cannot see its
  output before `app.openui` exists. The lead's spec carries a sample JSON object; backend and
  frontend both work to that sample (in parallel when the model sends both transfers at once),
  and the frontend's `check_canvas` compares the app against the script's real output.
- **"Fix with agent"** opens the chat with the folder's agent as before; its text asks it to hand
  the fix to `canvas`. A per-chat team member as target would be a larger change.
- The three canvas agents have no memory toolset (canvas tools only).

Done when:

- [x] Unit and component tests above; `npm run typecheck`, `npm test`. Evidence: typecheck clean;
      89 files, 804 tests passed; Go tests passed (`test/canvas-team.test.ts` pins the entries
      and that the canvas agents have only `dad-mcp canvas-tools`).
- [x] Integration test (scripted mock model): `test/integration/canvas-team.test.ts` on the real
      runtime: transfers root → `canvas` → `canvas-backend`, `canvas-frontend`; each specialist's
      request carries the spec and sample in `<task>` with "Please proceed." as its only user
      message and only the six canvas tools; only the three `write_canvas_file` calls asked; the
      canvas holds exactly its three files; the project folder is unchanged.
- [x] Real check with the dev model, same request as milestone 25. Through `assistant`: about
      2:10, 3 cards, 14 model requests, largest context 27.7k (root), the specialists 8–12k;
      a working app with live data (16 cores, 31.2 GB). Through the `team` lead: about 5:47,
      3 cards, 17 requests, contexts 15–25k, a working app. Milestone 25's single agent: about
      2:02, 3 cards, about 7 requests at about 38k context each. Choice: keep the team (smaller
      contexts per agent, same cards, similar time through `assistant`).
- [x] Linux GUI check: the transfer and the two parallel delegations in the activity view (after
      fix G1), each specialist's write card, the finished app with data.

Open (not fixed, recorded for later): G3, in one run `canvas-backend` also tried to write
`app.openui`; the card showed it and the user can reject it (done in the check). The canvas tools
do not limit which files each specialist writes.

Check on Windows: not run separately for this milestone; the release CI runs the unit and
integration suites on Windows. Layout not verified on Windows.

Out of scope: a separate "glue" agent (`check_canvas` is the glue), canvas tools calling the
user's other MCP servers (still an "After" candidate), apps with more than one page.

## After 0.6

Candidates, to be planned after real use:

- **Reasoning effort / thinking.** docker-agent's provider config has `thinking_budget` (an
  effort name or a token count; `pkg/config/latest/types.go` `ProviderConfig` and
  `ThinkingBudget`), and the user config's `providers:` use that shape, so a per-provider setting
  is one more line in `config.yaml`. A per-model or per-chat switch needs named model entries and
  is a larger step.
- **A model for each sub-agent** of a team, through the staged agent files.
- **Shared plans** (`type: plan`, `pkg/tools/builtin/plan`): named documents with a status and a
  revision that every agent using the toolset can read and write, stored in
  `<data dir>/plans` (for DAD: `DAD_HOME/engine/data/plans`, shared by all folders). Made for agents
  of a team handing work to each other. Listed as "plans" in architecture section 10.
- **`think`** (`pkg/tools/builtin/think`): a scratchpad the model writes its reasoning steps to
  within one session; nothing is kept. Cheap to add to an agent file, little to show in the UI.
- Stop idle runtimes (open problem of 0.4 milestone 5).
- macOS.

Not planned (decided by the user on 2026-12-03): Mermaid diagrams in replies, visual agent
editing (schema forms and agent graph). Milestone 16 shows a team as a read-only indented tree,
not a graph, and changes agents through the builder or the YAML, not through forms.
