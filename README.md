# DAD — Docker Agent Desktop

A small desktop window around the official [`docker-agent`](https://github.com/docker/docker-agent)
binary for Linux x64 and Windows x64. Open one or more folders, choose a model provider, and chat
with an agent or a team of agents that works in a folder. Every tool call that changes something
waits for your approval unless you choose a looser permission mode for the chat.

What it does (v0.4):

- Several folders in one window: the sidebar lists your folders with each folder's chats under it.
  Add folders, fold them away, remove them from the sidebar; any chat of any folder opens in the
  same window, and turns in different folders run at the same time.
- Chats per folder, with search across all folders (titles and message text), branching from any
  of your messages, and export to Markdown.
- Per chat: the model (from the provider's list or typed), the permission mode (docker-agent's
  safety policies, from "Ask for everything" to "Allow everything"), attachments (text files and
  images), and steering or queueing messages while the agent works.
- One shared memory for the built-in agents, listed and deleted on the Agents screen.
- A **builder** agent that creates and changes your agents, teams, skills, MCP servers and small
  script tools from a conversation; you review its changes and click **Apply**.
- An agents overview: built-in, global and project agents with their team, tools, MCP servers and
  skills; **Change with builder** in one click, the YAML in an editor window when you want it.
- Script tools: small Python scripts (uv) that DAD serves as MCP tools, in groups.
- Links in replies open in your browser; after each turn in a Git folder you see how many files
  changed, and the diff of each. A read-only file browser previews text, Markdown and images. A
  folder can also open in a window of its own.
- Updates itself from GitHub Releases, also while it stays open; an About dialog with versions,
  log locations and a diagnostics text for bug reports.

```
dad <folder>      # open DAD with that folder added to the sidebar
dad               # open DAD with the folders of last time (or choose one)
```

DAD starts its own copy of docker-agent (pinned in `src/runtime.lock.json`, currently v1.168.1) for
each folder you use, through a small helper program (`dad-bridge`): one helper and one docker-agent
per folder, started when you expand the folder or open one of its chats, and stopped when the
window closes or the folder is removed from the sidebar. Each costs about 100–130 MB of memory.

## Install

**Linux (x86_64)** — needs WebKitGTK (`sudo apt install libwebkit2gtk-4.1-0` on Debian/Ubuntu):

```bash
curl -q -fsSL https://github.com/bigbatmanorg/DAD-docker-agent-desktop/releases/latest/download/install.sh | sh
```

Installs to `~/.local/share/dad`, the `dad` command to `~/.local/bin`, and a desktop menu entry.

**Windows (x64)** — PowerShell:

```powershell
irm https://github.com/bigbatmanorg/DAD-docker-agent-desktop/releases/latest/download/install.ps1 | iex
```

Installs to `%LOCALAPPDATA%\Programs\DAD`, puts `%LOCALAPPDATA%\Programs\DAD\bin` (with `dad.cmd`)
on the user `PATH` so `dad <folder>` works in a new cmd.exe or PowerShell window, creates a Start
menu shortcut and installs the WebView2 runtime if it is missing.

Pin a version with `DAD_VERSION=0.2.0` (`$env:DAD_VERSION='0.2.0'` on Windows).
Uninstall: `curl -q -fsSL …/install.sh | sh -s -- --uninstall` / `$env:DAD_UNINSTALL='1'; irm …/install.ps1 | iex`.

## First run

1. DAD downloads its helper (about 7 MB) and docker-agent (140–162 MB) into `~/.dad`, with a
   progress bar. Both are checked against SHA-256 hashes before use. This happens once per version.
2. Choose a model provider and its default model from the gallery of every provider docker-agent
   can run, grouped (model makers, subscriptions, routers, hosts, cloud platforms, on this
   computer) and searchable:
   - **Key** providers (Anthropic, OpenAI, Google, Mistral, Groq, OpenRouter, …): **Get a key**
     opens the page where you make one; **Test** lists the provider's models with the key you
     typed; **Test with a request** sends one tiny request (your provider may charge for it).
   - **Azure OpenAI**, **Cloudflare** and **Amazon Bedrock** also ask for their address, account
     or region; Bedrock can use the AWS credentials of this computer instead of a key.
   - **Google Vertex AI** uses your `gcloud auth application-default login`; **Check
     credentials** says whether it is there.
   - **ChatGPT** signs in with your account.
   - **On this computer**: **Find servers on this computer** looks for Ollama, LM Studio, vLLM,
     LocalAI and Docker Model Runner on their usual ports and offers what answers.
   - **Custom endpoint**: any OpenAI-compatible server: a name, base URL such as
     `http://localhost:11434/v1`, optional key; **Test** lists its models.
   - **Advanced**: use keys already in your environment; docker-agent picks the provider.
   Keys are stored only in `~/.dad/.env` (mode 0600 on Linux). `docs/PROVIDERS.md` lists every
   provider and what it needs.
   The gear button opens **Providers** later: add more providers (several custom endpoints and
   catalog providers at once), edit or remove them, and choose the default model from all of their
   models. Saving restarts the folders' runtimes (keys are read when docker-agent starts).
3. Click **+** next to a folder, pick an agent, and type. Enter sends, Shift+Enter adds a line, Stop
   (or Esc) ends the turn.

While a turn runs the message box stays open: **Queue** (Enter) runs your message after the turn,
**Steer** hands it to the agent at its next step; both buttons appear next to Stop once you type.
Both show as pending until the agent takes them.
The **+** at the left of the message box attaches text files and images (PNG, JPEG, GIF, WebP; up to 10 MB each, 32 MB per
message); you can also paste an image. Images reach the model only when docker-agent knows the
model accepts images (for a custom endpoint: declare `capabilities: { image: true }` on the model
in an agent file).

The sidebar starts with **Add folder…** (a folder dialog or one of your recent folders). Each
folder has a header: its name, a dot for its runtime (grey stopped, blue starting, green running,
red failed, with **Restart**), a chevron to fold its chats away, **+** for a new chat, and a menu:
Agents, Reload agents, Reveal folder, Open in new window, Remove from sidebar. A folder whose runtime
is not running still lists its chats (from `chats.json`); opening one starts the runtime. A chat
with a running turn shows a spinner, one waiting for your approval a shield. The chat header shows
the chat's folder.

The search field filters chat titles across all folders; with **Messages** on, it also searches the
text of the 200 most recent chats of the folders whose runtime runs. Hover a message of yours and choose **Branch from here** to start a new chat with
the history before it; the message is put back in the box. The header's download button exports
the chat as Markdown. Links in replies open in your browser (http and https only; the first link
to a site asks first). After each turn in a Git folder, the header shows how many files are
changed, with a list; click a file for its diff. **Files and changes** in a folder's menu opens a
read-only file browser: a tree of the folder (dot files and what `.gitignore` excludes are hidden
until you tick "Hidden and ignored"), a preview of text (up to 1 MB, highlighted), Markdown and
images (up to 10 MB), **Open in editor** (the system's program for the file type; DAD refuses
programs and scripts) and **Reveal**; and the folder's uncommitted changes with the diff of each file
against the last commit (up to 1 MB). When an agent keeps a todo list (the built-in agents do for work with more
than two steps), the header shows **Todo 2/5**; click it for the list with each item's state. It
follows the agent's todo tool results during the turn and is rebuilt from the history when the chat
is reopened; in a team each agent's list is labelled with its name.

The **Activity** button (panel icon) in the chat header opens a side panel: **Usage** (responses,
tokens and cost per agent and model as docker-agent stored them, with sub-agents and fallback
models listed separately, and how full each agent's context is; what docker-agent does not report
is shown as unknown), **Agents** (who delegated to whom, who works now, who waits for approval),
**Queue** (steered and queued messages) and **Events** (the raw events of the latest turn, secrets
redacted, with **Copy** for bug reports). In a narrow window the panel opens over the chat.

More chat actions:

- **Edit** on a message of yours runs the edited text at once in a new chat with the history
  before it (the old chat stays).
- **Regenerate title** (sparkles in the header) asks the chat's model for a new title
  (docker-agent's title generator); not while a turn runs.
- **Clear** (eraser) starts a new empty chat with the same folder, agent, model and permission
  mode; the old chat stays in the list.
- **Add without running** (next to Send, for plain text) stores your message in the chat without
  starting a turn; the agent reads it with your next message.
- In the sidebar, the **star** marks a chat as a favourite and the **tag** button gives it tags.
  The star next to the search field shows only favourites, and `#tag` in the search filters by
  tag. **Select chats** (the checklist button) adds checkboxes; **Delete N chats** deletes them
  after one confirmation and names any chat it skipped because a turn was running.

The chat header has two menus:

- **Model**: "Default" (the default model from the provider settings) or another model for this
  chat, grouped by provider; the button names the provider when it is not the default's. For a
  custom endpoint the list holds every model the endpoint serves (its `GET /models`, also
  before the first message; the refresh button lists them again). A catalog provider whose models
  can be listed (most of them; not Azure, Cloudflare, Bedrock, Vertex or GitHub Copilot) shows its
  catalog default first and then its list; the others add what docker-agent names after the
  chat's first message. You can always type a name. The "+"
  next to a folder offers the same choice, so a new chat can start on another model.
  **Use for <agent> by default** under the list makes the chat's model that agent's own model.

Each agent can have its own model (**Model** on the Agents screen): a new chat with that agent
starts on it, existing chats keep theirs. For a team it applies to the team lead; its sub-agents
keep `model: auto` (the default model). The "+" list shows each agent's model.
- **Permission mode** (docker-agent's safety policy for this chat): *Ask for everything*, *Ask
  before changes* (the default: read-only tools run, everything else asks), *Allow safe commands*,
  *Safe only, never ask* (refuses anything not safe), *Allow everything*.

Agent files can declare `commands:`. Type `/` in the message box to list the current agent's
commands (arrow keys, **Enter** runs the selected one, **Tab** adds arguments, **Esc** closes).
DAD fills in the arguments (`${args}`, `${args[0]}`, `${args.join(" ")}`, or appended at the end),
an `agent:` command switches the chat to that agent (for the following turns too, until the
folder's runtime restarts; docker-agent does not keep the switch), and a `url:`
command opens the link. Commands with other `${…}` expressions or `!tool(…)` calls work only in
docker-agent's terminal UI; DAD says so and does not send them.

When the agent wants to write a file or run a command, an approval panel appears: **Approve once**
(Alt+Y), **Always allow this tool** (for this chat), or **Reject** (Alt+N, with an optional reason).

## Compact and detailed view

By default a chat shows the agent's work compactly. Consecutive tool calls, reasoning and
delegations of one agent become one line, for example "Read 8 files" or "10 tools used · 1 failed",
with the icons of the last kinds of work. While a step runs, the line shows what happens now
("Running a command…"). When the step ends, the line keeps its last label for a moment and then
folds. Click a line to open it: first the kinds of work ("Read 8 files", "Ran 2 commands"), then
each call, then the call's full card with arguments and result. Nothing is hidden or removed: every
call stays reachable, and export, search and Branch from here work as before.

Failures and approvals are never folded away. A group with a failed call says "N failed" and shows
a red mark, and opening it opens the failed call. A failing shell command counts as failed even
though docker-agent reports it as a normal result. A call that waits for you keeps the approval
panel under the chat. The group then says "Waiting for approval". Once you open a group or a call
yourself, it stays as you set it while the turn continues and when you come back to the chat.

The **View** button in the chat header switches between:

- **Compact**, the default, and **Detailed**, which shows every call as its own card, as before.
- **Collapse finished activity** (on by default): finished groups fold by themselves.
- **Fold finished turns** (off by default): a finished turn becomes one line "Worked for 1m 19s"
  above its final answer.

The choice applies to all chats and is kept in `settings.json` (`chatView`).

## Interfaces in replies

The built-in agents (`assistant` and the `team` lead) can answer with small interfaces inside the
conversation: tables, key figures, charts, findings, steps, tabs and forms, with short Markdown
around them. They choose them by themselves when a result is clearer that way, for example a
comparison, a status report or a review, and stay with plain text for short answers. A reply
writes an interface as an ```` ```openui-lang ```` block ([OpenUI](https://openui.com)'s
language); DAD draws it with its own components in the app's colours, live while the reply arrives
and again from history. Any agent's reply with such a block is drawn the same way; your own agents
only write them if their instructions ask for it.

- **Nothing runs from an interface.** A button can only send a message to the chat, as if you
  had typed it, or open a web link through the usual link check. Tools still ask for approval.
  A form's button sends one message with your answers ("- Job name: nightly"); after that the
  block shows "Sent". Buttons wait while the agent works. In an older reply, or after restarting
  DAD, the answer goes into the message box for you to check and send.
- **Source** under each block shows the text the agent wrote; the copy button copies it. A block
  that cannot be drawn shows a short note with what went wrong, and the rest of the reply stays.
  A block that is still being written or was cut off is marked "Incomplete interface".
- **View → Interfaces: Plain** shows each block as plain text with its source, without drawing it.
  **Rich** is the default.
- **Agents → assistant or team → Built-in agents use generated interfaces** turns the instructions
  off: the built-in agents then answer in plain Markdown. This restarts the runtimes (asking first
  while a turn runs). The instructions add about 4 000 tokens to every request of the built-in
  agents, and replies with interfaces are longer than plain ones; the usage label shows the real
  numbers.
- Search finds the words shown in an interface. Export writes each block as text followed by its
  source in a collapsed section. Copy copies the reply as written.
- The instructions are files next to the staged agents (`_dad/`, listed under the built-in agents'
  YAML). A customized copy of `assistant.yaml` or `team.yaml` keeps using them as long as it keeps
  its `instruction_file` line.

Both settings are kept in `settings.json` (`genUi`).

## Appearance

Settings (the gear at the top of the sidebar) → **Appearance**: System, Light or Dark, and an
accent colour (blue, indigo, violet, rose, orange, green, teal or graphite) that tints buttons,
links, focus rings and selections. The choice is saved in `settings.json` and applied at once in
every open DAD window. Red, green and amber keep their meaning (errors, success, warnings) in
every accent; each preset passes the WCAG AA contrast checks in light and dark.

## Agents

| Name | What it is |
|---|---|
| `assistant` | default single agent: files, shell, todo list, web fetch |
| `team` | a lead that plans and delegates to `coder`, `reviewer` and `researcher` |
| `canvas` | used by `assistant` and `team` for app canvases: a lead with `canvas-backend` (the Python script) and `canvas-frontend` (the interface) |

Add your own agents as docker-agent YAML files:

- **Global** (every folder): `~/.dad/agents/<name>.yaml`
- **Project** (one folder): `<folder>/.dad/agents/<name>.yaml`

A project file wins over a global one with the same name, and a global file wins over a built-in
(`~/.dad/agents/assistant.yaml` replaces the built-in assistant). Use `model: auto` to use the
provider chosen in DAD. Click **Reload agents** after changing a file outside DAD. An invalid file
is reported with docker-agent's error message and the file name; the runtime starts with the other
agents, so the file can be fixed on the Agents screen. A restart while a turn is running asks
first.

A folder's own agents (`<folder>/.dad/agents`) can replace the default agent and run commands
through hooks, and a downloaded repository may ship them. The first time DAD opens a folder that
has them it asks whether to use them; the Agents screen shows the answer and can change it.

The **Agents** button (robot icon, top of the sidebar, or **Agents** in a folder's menu) opens the
agents overview for one folder (a picker at its top switches the folder): each agent with its
layer and description, and for the chosen one:

- **Team**: the lead and its sub-agents as an indented list, each with its model, description and
  built-in tools (filesystem, shell, memory, …) as small labels; script-tool groups show as
  "tools: <group>".
- **MCP servers**: the servers the agent uses (a local command, a remote address or a catalog
  entry; names of environment variables and headers, never their values). **Show tools** starts
  them and lists their tools; for remote servers it also shows whether you are signed in, with
  **Sign in** (your browser opens the server's sign-in page) and **Sign out**. **Restart servers**
  restarts the folder's runtime (docker-agent cannot restart one server).
- **Skills**: which skills the agent uses (`skills:` in its file) and **Show skills**, the skills
  docker-agent finds for the folder (in `.agents/skills` and `.github/skills` of the folder and its
  parents, the folder's `.claude/skills`, and `~/.agents/skills`, `~/.claude/skills`,
  `~/.codex/skills`). Choosing one shows its SKILL.md: the frontmatter and the text as Markdown.
  Skills read or run in the folder's open chats are listed below.

Actions:

- **Change with builder**: opens a short chat with the builder beside the overview, starting with
  the agent's name; say what you want ("give it the GitHub MCP server", "add a reviewer to this
  team", "make a skill from yesterday's chat about releases"). **New agent** does the same for a
  new one. The chat stays in the folder's chat list.
- **Edit YAML**: the file in an editor window. Save checks the file with docker-agent first and
  shows its error; only a valid file is saved, then the runtime restarts (it asks first when a turn
  is running). For a built-in agent you first choose **In all folders** (`~/.dad/agents`) or **In
  this folder** (`.dad/agents`, the only case besides the builder where DAD creates `.dad` in your
  project; it asks first); the edited copy replaces the built-in one there.
- **Open in editor** uses your default program (Notepad when `.yaml` has none on Windows);
  **Reveal folder**, **Delete**, **Make default** (all folders) and **Default in this folder**.

### The builder

`builder` is a built-in agent for changing agents by talking. It reads your agents, skills, MCP
servers, script tools and this folder's chats, and prepares changes: agent and team files, skills,
MCP servers attached to agents, and script tools. It checks each agent file with docker-agent and
fixes its own mistakes. Its reading and preparing run without asking; trying out a script tool
asks, because it runs code.

Nothing changes until you click **Apply** on the card at the end of its reply: it lists every
change with a diff, asks for any key a server or tool needs (saved in `~/.dad/.env`, never shown
to the model), then writes the files and restarts the folder's runtime. If docker-agent rejects a
changed agent file, everything is put back. **Discard** drops the prepared changes.

### Script tools

Small Python scripts that DAD serves as tools, grouped by topic (for example `text`, `web`). Ask
the builder: "write a tool that counts the words of a file, put it in group text and give it to
assistant". Each tool is one file in `~/.dad/tools/<group>/` with its dependencies written inside
(uv's script format); DAD downloads uv and, on a tool's first run, Python and the dependencies into
`~/.dad`. A tool gets its arguments on stdin, runs in the chat's folder, sees only the keys its
file lists, and asks before each run like any other tool. An agent whose file says `defer: true`
for a group loads its tools only when it needs them, which keeps long tool lists out of the
model's context. **Script tools** at the bottom of the Agents list shows the groups, their tools,
dependencies and scripts, which agents use them, and deletes a tool or group after asking.

Skills (`.agents/skills`, `.claude/skills`, `~/.agents/skills`) are found by docker-agent itself.

### Instruction files

The built-in agents read your rules on every turn, from the most general to the most specific
(the later one wins):

1. **Everywhere**: `~/AGENTS.md`, `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`,
   `~/.gemini/GEMINI.md`, the files your other coding agents read too.
2. **DAD everywhere**: `~/.dad/AGENTS.md`.
3. **This project**: the closest `AGENTS.md`, `CLAUDE.md`, `.claude/CLAUDE.md` and `GEMINI.md`
   in the folder or above it (below your home folder).
4. **DAD in this project**: `<folder>/.dad/AGENTS.md`.

A copy of a file already loaded (also with other line ends or spacing) and a `CLAUDE.md` that only
imports `@AGENTS.md` are left out, so nothing is read twice. **Settings → Instructions** lists
every file with its state, switches each one on or off, opens it, and creates or edits DAD's own
two files. Edits to a loaded file reach the next turn.

When you tell an agent a lasting rule ("from now on, always…"), it stages it, without asking, for the
narrowest place that fits; a card then shows the file and the change, lets you pick another place, and nothing is
written until you click Apply. A shared file only gets a section marked `<!-- added by DAD -->`
at its end. If the rule is already in a loaded file, the agent tells you instead. Facts about you
or a project still go to the agents' memory.

### Browser and computer use

`assistant`, and in `team` the `coder` (browser and desktop) and the `researcher` (browser), can
drive a web browser and the desktop's applications through Vercel Labs'
[agent-browser](https://github.com/vercel-labs/agent-browser) and
[agent-desktop](https://github.com/vercel-labs/agent-desktop). Ask, for example, "open
http://localhost:3000 and tell me what the login page says" or "which windows are open".

- DAD downloads both programs (pinned versions, checked) the first time a folder starts, and then
  Chrome for Testing into `~/.dad/engine/browser`. DAD never uses your own Chrome or its profile;
  each folder gets its own browser session, closed when the folder's runtime stops.
- Looking runs without asking: page snapshots, reading the open page, screenshots, listing
  windows and apps. Clicking, typing, opening a page, launching or closing an app and reading the
  clipboard ask every time. Screenshots show as thumbnails in the tool call's details.
- The agents never type passwords, keys or card numbers, and stop at sign-in pages, CAPTCHAs and
  permission dialogs; do those steps yourself.
- Computer use reads apps through the accessibility tree (UI Automation on Windows, AT-SPI on
  Linux). On Linux, accessibility must be on; **Logs and doctor → Doctor** says whether it is.
  On Windows, agent-desktop needs the Microsoft Visual C++ Redistributable (x64); without it the
  doctor's "Computer use" line says so and links the installer.
- The **Browser** and **Computer** chips on the Agents screen show which agents use them. Your own
  agents get them through the builder.

### Web search

`assistant`, and in `team` the `coder` and the `researcher`, search the web through your own
[SearXNG](https://docs.searxng.org/) instance, then read the pages they need with `fetch`.

- Add its address in Settings (the gear at the top of the sidebar), under **Web search**, for example
  `https://search.example.org`. **Test** runs one search and shows how many results came back;
  **Save** restarts the open folders' runtimes. Leave the field empty to turn search off.
- SearXNG must allow its JSON format: add `json` to `search.formats` in its `settings.yml`
  (otherwise it answers 403, and Test says so). An address with a user name or password is not
  accepted.
- Searching runs without asking; the query goes only to your SearXNG. Reading a page with `fetch`
  still asks. Your own agents get search through the builder.

### Canvas

Ask `assistant` or `team` for a lasting document, for example “write an onboarding guide for
this project as a canvas”, and it writes a **canvas**: a main page with further documents linked
from it, which you read on the **Canvas** screen (the canvas button at the top of the sidebar).

- Each canvas lives in `~/.dad/canvas/<name>/` (every folder) or in `<folder>/.dad/canvas/<name>/`
  (this folder; only while you allow the folder's own agents on the Agents screen). Each holds
  `CANVAS.md` and any other files: plain Markdown you can edit or keep in Git.
- Click through the documents; links that would leave the canvas folder are refused. Images
  inside the canvas show inline. A `canvas:` link in a reply opens the canvas.
- The agent reads a canvas without asking; every write and delete asks, with a diff.
- **Change with agent** opens a chat about the canvas; **Open in editor**, **Reveal folder** and
  **Delete** are next to it. The view reloads when the files change.
- An **app canvas** shows live data: ask for “an app that shows …” (or a dashboard, a monitor)
  and the agent writes a small Python script into the canvas (`tools/<name>.py`) and an OpenUI
  program (`app.openui`) that shows what the script prints; it may also call `web/web_search` and
  your own tool groups. Before it answers, the agent runs `check_canvas`, which runs the script
  once (without asking) and names anything that does not fit. Nothing runs in the app until you
  click **Allow these tools for this canvas**; the grant covers that program, that tool list and
  the canvas's scripts, and a change to any of them asks again. Reads then run without
  asking (at most every 10 seconds, and not while the window is hidden); each change asks, unless
  you ticked “Also run changes without asking”. **Fix with agent** sends DAD's problem list to a
  chat.
- **Save as canvas** on an interface in a reply keeps it as an app canvas.

### Memory

The built-in agents (`assistant` and every member of `team`) share one memory that lasts between
chats, folders and restarts. When you tell them something worth keeping ("remember that my
favourite editor is Helix", a preference, a project convention), they save it by themselves and
look it up later, in any chat and any folder. Saving and updating run without asking; each one
shows in the chat as **Remembered: …**. Deleting a memory from a chat asks first.

- Stored in `~/.dad/memory/memory.db` (one SQLite file, docker-agent's own format).
- **Memory (N entries)** at the bottom of the Agents screen lists the entries, newest first, with
  **Delete** for each. DAD reads and deletes them itself, not through the model.
- Your own agents keep their own memory: an agent file with `- type: memory` uses the `path` it
  sets. To share the built-in agents' memory, write `path: ${env.DAD_MEMORY_DB}` (DAD sets this
  variable for every runtime); add `permissions: { allow: [add_memory, update_memory] }` to the
  file if saving should not ask.

## Where files live

```
~/.dad/                         (%USERPROFILE%\.dad on Windows; DAD_HOME overrides it)
  settings.json                 providers, default model, default agent, folders, SearXNG address
  .env                          API keys
  agents/                       your global agents
  canvas/                     your global canvas
  bin/dad-bridge-<hash>         helper builds, one per DAD version (old ones removed after 7 days)
  bin/mcp-<hash>/dad-mcp        a copy of the helper that serves DAD's own MCP tools
  tools/<group>/                your script tools
  runtime/<tag>/docker-agent    the pinned docker-agent
  runtime/<tool>-<tag>/         uv, agent-browser and agent-desktop (pinned, downloaded when needed)
  engine/                       docker-agent's own config, data and cache (separate from a CLI install)
  engine/browser/               Chrome for Testing and the browser's files
  memory/memory.db              what the built-in agents remember (all folders)
  projects/<folder>-<hash>/
    sessions.db                 this folder's chats
    chats.json                  which agent each chat uses
    runtime.log                 docker-agent's output for this folder
```

The app log is `dad.log` in the install folder; a log over 1 MB is moved to `dad.log.1`.

## How auto-update works

Every release publishes an `update.json` manifest. On start-up the app fetches
`releases/latest/download/update.json` and, if that version is newer than its own:

- **Same Neutralino runtime** (the usual case — only app code changed): downloads the release's
  `resources.neu`, checks its SHA-256, swaps it in place next to the binary and restarts. ~1 second.
  The new version then downloads its own helper build.
- **New Neutralino runtime**: launches that release's `install.sh` / `install.ps1` in the background
  and quits; the installer replaces the binary and relaunches DAD.

A version is recorded as attempted (`update-state.json`) only once its `resources.neu` is in place
or its installer is about to start, so a failed download (for example while offline) is retried on
the next start, while a broken release still cannot cause a restart loop.

While other DAD windows are open no update is applied (swapping `resources.neu` under a running
window breaks it). The window shows "Update <version> is ready. Close the other DAD windows and
start DAD again." The manifest check gives up after about 10 seconds when offline.

A window that stays open checks again every 6 hours and when it regains focus after more than an
hour. A newer release shows **Update available** in the sidebar: it restarts the window into the
new version (not while a turn is running; with other DAD windows open it asks you to close them
first). If you do not click it, closing the last DAD window installs the update for the next start.

The **About** button (ⓘ) shows the versions of DAD, the helper and docker-agent, where DAD keeps
its files and logs, opens the log folder, and copies a diagnostics text (versions, system, the last
50 lines of `dad.log` with keys and tokens removed) for a bug report. **Logs and doctor…** (also
in a folder's menu) shows the last 500 lines of `dad.log` or of a folder's runtime log with keys
removed, an "Only problems" filter and Copy, and runs `docker-agent doctor` for a folder: which
providers have a key (values are never shown), whether Docker Model Runner answers, and what the
folder's default agent needs. docker-agent runs without `--debug`, so its runtime log holds only
start messages, warnings and crashes.

Set `DAD_NO_UPDATE=1` to disable updates, or `DAD_UPDATE_URL=<manifest url>` to point at another
manifest.

## Known limits (v0.5)

- Linux x64 and Windows x64 only. No macOS, no ARM.
- Each folder in use runs its own docker-agent (about 100–130 MB each); runtimes are not stopped
  when idle, only when the window closes or the folder is removed from the sidebar. Five folders in
  use take about 0.9–1.1 GB with the window.
- Message search covers only folders whose runtime runs; folders cannot be reordered by dragging.
- Several windows (also on the same folder) are fine; they share the list of folders in settings.
- No visual agent editor (agents are edited as YAML) or remote runtimes. MCP servers are added
  with a form but changed or removed in the YAML; skills are created and edited, but deleted or
  renamed in the file manager. The file browser and diff viewer are read-only (no editing, branches or commits); a
  symbolic link to a folder is shown as the folder it points to.
- PDFs and other binary files cannot be attached.
- Links other than http and https are copied, not opened.
- Images reach the model only when docker-agent knows the model accepts images; for a custom
  endpoint that means declaring `capabilities: { image: true }` on a model in an agent file.
- Choosing "Default" again after another model was used sends the default once with the next
  message (docker-agent keeps a model choice on the chat until another one is sent).
- docker-agent cannot work in a folder whose path contains `..`.
- After reopening a chat, its token totals come from the stored session; the cost is the sum of
  the stored messages' costs and is left out when they have none.
- Catalog providers (Anthropic, OpenAI, …) were never run with a real key during development;
  their generated configuration is unit-tested.
- Linux: a turn that streams very large tool output (20 MB) raises the WebKit process to about
  950 MB while it streams; it falls back afterwards (docs/PROGRESS.md).
- Memory on Windows: when an agent saves several memories in one step, some of them can fail with
  "UNIQUE constraint failed" (docker-agent gives each a time-based id). The failed calls show in the
  chat; ask the agent to save them again.

## Development

```bash
npm install
npm run setup        # once: downloads Neutralino binaries into bin/
npm run typecheck
npm test             # unit tests; integration tests run when DAD_BRIDGE and DAD_RUNTIME are set
npm run dev          # build the helper, bundle and run the app (needs Go 1.22+)
npm run build        # release assets in dist/release/
npm run mock-model   # deterministic OpenAI-compatible mock model on port 18765
```

- Node 22.22 or newer (22.x), 24.15+ or 26+ is needed for the tests (jsdom); `npm test` stops
  with a message on an older Node.
- `node scripts/fetch-runtime.mjs` downloads the pinned docker-agent into `.work/runtime/` and
  prints its path (for `DAD_RUNTIME`).
- `DAD_HOME`, `DAD_BRIDGE`, `DAD_RUNTIME`, `DAD_BRIDGE_BASE_URL`, `DAD_NO_UPDATE` and
  `DAD_EXIT_AFTER_MS` are used by tests and checks; `docs/ROADMAP-0.2.md` shows the GUI check commands.
- Code: `src/` (TypeScript + React, bundled by esbuild), `bridge/` (Go helper), `test/` (vitest),
  `test/integration/` (against the real docker-agent and the mock model).
- `.npmrc` sets `ignore-scripts=true`: no package install script runs (the OpenUI parser's
  postinstall would send install telemetry). The build does not need any. If you ever install
  with scripts on, set `OPENUI_TELEMETRY_DISABLED=1` and `DO_NOT_TRACK=1` first, as CI does.
- Scratch files go under `.work/`. Never put anything in `.tmp/`: `neu build` packs that folder
  into `resources.neu`.
- Design and plan: `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`; Windows checks:
  `docs/WINDOWS-TESTING.md`; what was found on the way: `docs/PROGRESS.md`.

On a headless Linux box with a Wayland session, run the GUI under Xvfb with
`env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a …`.

## Releasing

```bash
npm run release -- patch      # or minor / major / 1.2.3
```

Bumps the version, commits, tags `vX.Y.Z` and pushes. The `release` GitHub Actions workflow runs
the helper and integration tests on Linux and Windows and, only if they pass, builds and publishes
the GitHub release:

| Asset | Purpose |
| --- | --- |
| `dad-linux_x64`, `dad-win_x64.exe` | Neutralino runtime binaries |
| `resources.neu` | the app (what in-app updates replace) |
| `dad-bridge-linux_x64`, `dad-bridge-win_x64.exe` | helper, downloaded by the app |
| `install.sh`, `install.ps1` | installers / full updaters |
| `update.json` | update manifest polled by the app |
| `SHA256SUMS` | checksums |

Installed apps pick the release up on their next start.
