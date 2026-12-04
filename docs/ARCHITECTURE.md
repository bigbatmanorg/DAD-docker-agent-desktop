# DAD architecture (v0.3)

This is the design the roadmap implements. It is decided; do not redesign it while implementing.
If something here turns out to be impossible, stop and tell the user what you found.

Facts about docker-agent that this design relies on are in `docs/DOCKER-AGENT-FACTS.md`.

## 1. What DAD is

A small desktop window around the official `docker-agent` binary. docker-agent does all agent work
(models, tools, sessions, skills). DAD starts it, talks to its HTTP API, and shows a chat.

Scope: open a folder, choose a provider, chat with an agent in that folder, approve tool calls,
come back to old chats; since v0.3 also the per-chat controls, the Agents screen and the chat
tools listed in section 10. Nothing else.

Supported systems: Linux x64 and Windows x64. Every feature must work on both.

## 2. Process model

One window = a list of folders, with one helper and one docker-agent per folder in use (0.4; the
user approved this change on 2026-12-03, replacing "one window = one folder").

```
dad (Neutralino host + webview)        one per window
  └─ dad-bridge (Go helper)            one per folder in use, started by the window, dies with it
       └─ docker-agent serve api       started by its helper, dies with it
```

- One docker-agent per folder, not one for all: docker-agent takes `AGENTS.md` and the environment
  information from the server's `--working-dir`, and the agents folder and session database are per
  process (`docs/DOCKER-AGENT-FACTS.md`, "Working directory").
- The window keeps its list of folders in `settings.json` (`workspace`, section 7). A folder's
  runtime starts when the folder is expanded in the sidebar or one of its chats is opened (and for
  the folder the window was opened on); collapsing keeps it running; "Remove from sidebar" asks
  while a turn runs there and then stops it. There is no idle stop.
- `dad <folder>`, and `DAD_OPEN_FOLDER` for a window started by DAD, add that folder to the list
  and select it. "Open in new window" in a folder's menu starts a new window: the app runs its own
  executable with its own `--` flags and puts the folder in `DAD_OPEN_FOLDER`, so the folder never
  appears on a command line.
- Closing the window, a provider change and applying an update stop (or restart) every running
  runtime of the window, in parallel.
- The helper exists because the webview cannot call docker-agent directly: docker-agent answers 403
  to any request that carries an `Origin` header and has no CORS option.
- docker-agent is started with `--working-dir <folder>`, so `AGENTS.md` and environment information
  come from that folder.

## 3. The helper: `dad-bridge`

Source in `bridge/` (Go, standard library plus `golang.org/x/sys` for Windows Job Objects and
process checks, one `main` package). Built for `linux/amd64` and
`windows/amd64`. All output on stdout is one JSON object per line, ASCII only (escape non-ASCII as
`\uXXXX`): Neutralino corrupts multi-byte characters that are split across output chunks.

### 3.1 `dad-bridge serve`

Reads exactly one line of JSON from stdin, then keeps stdin open as a lifeline.

Config line:

```json
{
  "runtime": "/abs/path/docker-agent",
  "agentsDir": "/abs/path/staged/agents",
  "workingDir": "/abs/path/folder",
  "sessionDb": "/abs/path/sessions.db",
  "configDir": "/abs/path/engine/config",
  "dataDir": "/abs/path/engine/data",
  "cacheDir": "/abs/path/engine/cache",
  "envFile": "/abs/path/.env, or an empty string when that file does not exist",
  "env": { "DOCKER_AGENT_DEFAULT_MODEL": "anthropic/claude-sonnet-5-5" },
  "allowedOrigin": "http://127.0.0.1:41234",
  "logFile": "/abs/path/runtime.log",
  "hostPid": 12345
}
```

What it does, in order:

1. Generates two random 32-byte hex tokens: `runtimeToken` and `bridgeToken`.
2. Starts watching every reason to stop (stdin end, `hostPid`, signals; see step 6), so closing
   the window during the start-up also ends it. Then starts docker-agent:
   `<runtime> serve api <agentsDir> --listen 127.0.0.1:0 --auth-token <runtimeToken> --working-dir <workingDir> --session-db <sessionDb> --config-dir <configDir> --data-dir <dataDir> --cache-dir <cacheDir>`
   plus `--env-from-file <envFile>` when `envFile` is not empty.
   - Environment: the helper's own environment, plus `env` from the config, plus
     `TELEMETRY_ENABLED=false` and `DOCKER_AGENT_HIDE_TELEMETRY_BANNER=1`, minus
     `DOCKER_AGENT_AUTO_UPDATE` (from either source; case-insensitive on Windows).
   - docker-agent's stderr is the log file itself; its stdout is an `os.Pipe` whose write end the
     helper closes after the start, read line by line into the log file. The helper waits for
     the process at once, so its exit is seen even while a grandchild (a shell command) still
     holds an inherited handle.
   - `logFile` is created with mode 0600 and its folder set to 0700. When it is larger than
     5 MB (checked at start and every 10 s) only its last 1 MB is kept.
3. Waits (30 s limit) for the stdout line `Listening on <host:port>` and then for `GET /health`
   to return 200.
4. Opens its own listener on `127.0.0.1:0` and prints
   `{"event":"ready","port":<bridge port>,"token":"<bridgeToken>","pid":<helper pid>,"runtimePid":<docker-agent pid>}`.
5. Proxies until told to stop (rules below).
6. Stops when: stdin reaches end of file, or `hostPid` no longer exists (check every 2 s), or it
   receives SIGINT, SIGTERM or SIGHUP (all three handled the same way; Neutralino's `exit` request
   sends SIGINT to the process group on Linux), or docker-agent exits. SIGPIPE never ends the
   helper before its cleanup. On stop it kills the whole docker-agent process tree and exits.
   Windows: Job Object with kill-on-close. Linux: the helper is a child subreaper (so orphaned
   background jobs are re-parented to it); it collects every descendant by walking `/proc`
   (parent pid chain), sends SIGTERM to all of them and docker-agent's group, waits up to 5 s,
   then sends SIGKILL to every collected pid still there whose start time (`/proc/<pid>/stat` field
   22, read when it was collected) is unchanged, so a reused pid is never hit. Exited orphans are reaped every 10 s. Before exiting because docker-agent died it prints
   `{"event":"runtime-exit","code":<n>}`. On any startup failure it prints
   `{"event":"error","message":"..."}` and exits with code 1.

There is no automatic restart. The app shows the stopped state and offers a Restart button, which
starts a new helper.

Proxy rules:

| Case | Behaviour |
|---|---|
| `OPTIONS` request with `Origin` equal to `allowedOrigin` | 204 with `Access-Control-Allow-Origin: <allowedOrigin>`, `Access-Control-Allow-Methods: GET, POST, PATCH, DELETE, OPTIONS`, `Access-Control-Allow-Headers: authorization, content-type, accept, idempotency-key`, `Access-Control-Max-Age: 600`. No token needed. |
| `Origin` present and different from `allowedOrigin` | 403 |
| Missing or wrong `Authorization: Bearer <bridgeToken>` | 401 |
| Client gone before docker-agent answered | 499 |
| Anything else | Forward to docker-agent. Remove `Origin`, `Referer`, `Cookie` and every `Sec-Fetch-*` header. Replace `Authorization` with `Bearer <runtimeToken>`. Add `Access-Control-Allow-Origin: <allowedOrigin>` and `Vary: Origin` to the response. Flush every write immediately (`FlushInterval: -1`). When the client disconnects, cancel the upstream request. |

Cancelling a turn is done by aborting the `fetch`; docker-agent has no cancel route.

### 3.2 `dad-bridge fetch`

`dad-bridge fetch --url <https url> --sha256 <hex> --out <abs path> [--mode 755]`

If `<out>` already exists with the expected SHA-256, prints `{"event":"done"}` without
downloading. Otherwise downloads (https only, follows https redirects) into a unique temporary file
`<out>.part-<random>` in the same folder, prints
`{"event":"progress","received":<bytes>,"total":<bytes or 0>}` at most 5 times per second, syncs
the file, hashes it again from disk, sets the mode (ignored on Windows), renames it to `<out>`, and
prints `{"event":"done"}`. If the rename fails but `<out>` now has the right hash (another process
won the race, or Windows refuses to replace a running file), that is success. So several windows
can fetch one target at the same time.

The download is cancelled when no response headers or no bytes arrive for 30 s ("the download
stalled"), on SIGINT/SIGTERM/SIGHUP, and when stdin ends (the app went away). On every failure
the temporary file is removed and `{"event":"error","message":"..."}` is printed, exit code 1.
Used for the 140–162 MB docker-agent binary, which is too large to hash inside the webview.

### 3.3 `dad-bridge write-private`

`dad-bridge write-private --out <abs path>` writes stdin to the file with mode 0600 (atomic:
temp file `.dad-private-*` + rename; the rename is retried 5 times 100 ms apart, because Windows
refuses it while another process has the target open). Temporary files older than one minute
that a killed run left behind are deleted first. Used for the API-key file so no secret passes
through a shell command line.

### 3.4 `dad-bridge open`

Reads one JSON line `{"path": "<abs path>"}` from stdin (the path never travels on a command
line). Accepts only a `.yaml`/`.yml` regular file directly inside `DAD_HOME/agents` or a
`<folder>/.dad/agents`, or one of those folders itself; the path must be absolute and clean.
Linux: starts `xdg-open <path>` (one argument, own session, not waited for). Windows: when the
file type has a registered open command (`AssocQueryStringW` with `ASSOCF_INIT_IGNOREUNKNOWN`)
or the path is a folder, `ShellExecuteW("open")`; otherwise `notepad.exe <path>` outside the
helper's Job Object. No `cmd.exe` is involved. Prints `{"event":"done"}` or an error event.

### 3.4a `dad-bridge open` with a URL

The same sub-command also accepts `{"url": "<address>"}`: only `http`/`https` with a host, no
whitespace or control characters, at most 2048 characters. Linux: `xdg-open <url>`; Windows:
`ShellExecuteW("open", url)` (the default browser). Links in model output use it after the app's
own check and, for the first link to a host in a window, a confirmation showing the full address.

### 3.4a2 `dad-bridge open` inside a workspace folder

`{"path": "<abs path>", "root": "<workspace folder>"}` (roadmap 0.5 milestone 10): both absolute
and clean; symbolic links are resolved and the path must stay inside the root (case-insensitive on
Windows). A folder is opened in the file manager ("Reveal", also the folder menu's "Reveal
folder"). A regular file is opened with its default program ("Open in editor", after a
confirmation in the app) unless its type runs code (`.exe`, `.bat`, `.cmd`, `.ps1`, `.js`, `.vbs`,
`.lnk`, `.msi`, `.desktop`, `.sh`, `.py`, `.jar`, … — the list `runsCode` in `bridge/open.go`) or,
on Linux, it is marked executable.

### 3.4b `dad-bridge git`

Takes no command-line arguments; reads one JSON line `{"dir": "<abs folder>", "query":
"status" | "numstat" | "ignored" | "diff"}` (unknown fields refused) and runs, in that folder with
`GIT_OPTIONAL_LOCKS=0`, `GIT_TERMINAL_PROMPT=0`, `LC_ALL=C` and a 20 s limit, exactly:

- `status`: `git status --porcelain --ignore-submodules=all`;
- `numstat`: `git diff --numstat --no-ext-diff --no-textconv --ignore-submodules=all`;
- `ignored` (file browser, roadmap 0.5 milestone 10): `git ls-files -z --others --ignored
  --exclude-standard --directory` (paths relative to the folder, ignored folders end with `/`);
- `diff` (diff viewer, same milestone) with `"path"` and optional `"oldPath"` (a rename) and
  `"untracked"`: paths as `git status` prints them, relative to the repository root; absolute
  paths, drive letters, `..` names and NUL are refused. In the repository root
  (`git rev-parse --show-toplevel`) it runs `git diff HEAD --no-ext-diff --no-textconv --no-color
  --ignore-submodules=all -M -- :(top,literal)<path> [:(top,literal)<oldPath>]` (staged and
  unstaged together; literal pathspecs, so `*` is a name), before the first commit `git diff
  --cached …` followed by `git diff …`, and for an untracked file `git diff --no-index
  --no-ext-diff --no-textconv --no-color -- /dev/null <path>`.

Nothing the repository configures may run (a downloaded repository is untrusted): every call adds
`-c core.fsmonitor=false -c core.hooksPath=<empty temporary folder> -c diff.external= -c
core.untrackedCache=false`, and for every filter driver named in the configuration (`git config
--get-regexp ^filter\.`, which only reads) `-c filter.<name>.clean=`, `.smudge=`, `.process=` and
`.required=false`. Submodules are left out. Prints `{"event":"done","output":"…","truncated":
<bool>}` (at most 1 MB), or `{"event":"error","message":"not a git repository"}` outside a
repository. The chat header shows "N files changed" after each turn from `status` and `numstat`;
a click on a file opens its diff in the "Files and changes" dialog (section 8).

### 3.4c `dad-bridge list-models`

Reads one JSON line `{"baseUrl": "<url>", "keyVar": "<name>" | null, "envFile": "<DAD_HOME/.env>" | ""}`
and calls `GET <baseUrl>/models` (OpenAI-compatible). Prints
`{"event":"models","ids":["…"]}` (sorted, without duplicates) or `{"event":"error","message":"…"}`.
With `keyVar` the helper reads that one variable from `envFile` itself and sends it as
`Authorization: Bearer`; the key never reaches the UI, stdout, a log or a command line. http and
https are allowed (local endpoints are http); a redirect to another scheme, host or port is
refused, so the key only goes to `baseUrl`. 10 s timeout, 1 MB response limit. The model menu
uses it for custom endpoints (roadmap 0.5 milestone 1). Since 0.5 milestone 2 the line may also
carry `"key": "<typed key>"` instead of `keyVar`: "Test" in the provider form uses it for a key
that is typed but not saved yet; it travels only on stdin and is never printed.

Since 0.8 milestone 23 the line may also carry:

- `"api": "anthropic" | "google"`: Anthropic's `GET /v1/models` (key in `x-api-key`, with
  `anthropic-version`) or Gemini's `GET /v1beta/models` (key in `x-goog-api-key`, only models
  with `generateContent`); absent means OpenAI-compatible.
- `"timeoutMs"`: a shorter timeout (local server discovery uses 500).
- `"request": "<model>"`: instead of listing, one request for at most one output token
  (`/chat/completions`, `/v1/messages` or `:generateContent`), printed as
  `{"event":"answered"}`. The form sends it only on "Test with a request", since it may cost
  money. The model name is checked (no `..`, no `/` for Gemini) before anything is sent.
- `"credentials": "aws" | "gcp"` (with `"profile"` for AWS): no network; says whether the
  computer has that cloud login, `{"event":"credentials","found":bool,"source":"…"}`. AWS: the
  `AWS_ACCESS_KEY_ID` variable or a `[profile]` section in `~/.aws/credentials` or
  `~/.aws/config` (or the files `AWS_SHARED_CREDENTIALS_FILE` and `AWS_CONFIG_FILE` name). Google:
  `GOOGLE_APPLICATION_CREDENTIALS` or `application_default_credentials.json` in `CLOUDSDK_CONFIG`,
  `%APPDATA%\gcloud` on Windows, `~/.config/gcloud` elsewhere. Only names are read, never values.

A key variable that is not in `envFile` is taken from the helper's environment, as docker-agent
does. Errors say what a status means ("401 Unauthorized: the key was refused", 403, 404, 429)
with the provider's own message, cut to 200 characters and with the key replaced by `[key]`.

### 3.4d `dad-bridge memory`

Reads one JSON line `{"db": "<abs path ending in memory.db>", "op": "list" | "delete", "id": "<id>"}`
(the values never travel on a command line). Works on the built-in agents' shared memory file
(section 5) with the same SQLite driver family docker-agent uses (`modernc.org/sqlite`, pure Go)
and under docker-agent's own advisory lock on `memory.lock` next to the file, waiting up to 10 s
for a runtime that writes ("the memory file is in use by a running agent" after that). `list`
prints `{"event":"memories","entries":[{"id","createdAt","memory","category"}]}`, newest first; a
missing file is an empty list and is not created. `delete` prints `{"event":"done"}`, or an error
for an id that does not exist. The Agents screen uses it; DAD never reads or deletes memories
through the model.

### 3.4e `dad-bridge title`

Reads one JSON line with the engine fields `{"runtime","configDir","dataDir","cacheDir","envFile",
"env","dir"}` (the folder runtime's binary, folders, `DAD_HOME/.env` and the variables DAD sets) and
`"file"` (the chat's staged agent file), `"model"` (the chat's model or `""`), `"text"` (the chat's
latest user messages, cut to 4000 bytes). It runs
`<runtime> debug title [--model <ref>] --config-dir … --data-dir … --cache-dir … [--env-from-file
<envFile>] -- <file> <text>` without a shell (the text is one argv element after `--`; a model
starting with `-` is refused) and a 60 s limit, and prints `{"event":"done","output":"<title>"}`
(the last line docker-agent prints) or `{"event":"error","message":"…"}`. Every value of the
`.env` file (6 characters or more) is replaced with `[redacted]` in both outputs, and colour codes
are removed. docker-agent has no API route for a new title, so "Regenerate title" (roadmap 0.5
milestone 7) uses this and then sets the title with `PATCH /api/sessions/:id/title`. The same
engine fields and runner (`bridge/debugrun.go`) are meant for the later one-shot sub-commands.

### 3.4f `dad-bridge doctor`

Reads one JSON line with the engine fields of section 3.4e and an optional absolute `"file"` (the
folder default agent as staged for its runtime). It runs `<runtime> doctor --config-dir … --data-dir
… --cache-dir … [--env-from-file <envFile>] [-- <file>]` without a shell and a 60 s limit (doctor
asks Docker Model Runner, which can hang), and prints
`{"event":"done","output":"<stdout>","stderr":"<stderr>","code":<exit code>}`. Exit code 1 means
docker-agent found issues, not a helper error. Outputs are redacted and without colour codes as in
3.4e. Timeout and bad input: `{"event":"error","message":"…"}`. The "Logs and doctor" dialog (roadmap
0.5 milestone 9) shows the report.

### 3.4g `dad-bridge toolsets`, `dad-bridge skills` and `dad-bridge oauth`

For the MCP servers (roadmap 0.5 milestone 11) and skills (milestone 12) of an agent, with the
engine fields of 3.4e:

- `skills` with `"file"`, as `toolsets`: `<runtime> debug skills --json <engine flags> -- <file>`,
  run in `"dir"` (docker-agent finds local skills from the working folder), prints
  `{"event":"done","output":"<JSON>"}` with each skill's name, description, `forked` and the path
  of its SKILL.md.

- `toolsets` with `"file"` (the agent as staged for the folder's runtime): `<runtime> debug toolsets
  --json <engine flags> -- <file>`, 90 s limit (it starts the agent's MCP servers), prints
  `{"event":"done","output":"<JSON>"}`; a non-zero exit is an error with docker-agent's last lines.
- `oauth` with `"action"`: `list` runs `debug oauth list --json` and prints
  `{"event":"done","tokens":[{resource_url, expires_at, expired, has_refresh_token, scope}]}`
  (docker-agent prints a shortened access token; the helper drops it); `remove` with `"url"` (http
  or https) runs `debug oauth remove -- <url>`; `login` with `"file"` and `"server"` runs `debug
  oauth login -- <file> <server>`, in which docker-agent opens the browser and waits (5 minutes at
  most). 30 s limit for the others.

Outputs are redacted and without colour codes as in 3.4e. docker-agent keeps the sign-ins in
`DAD_HOME/engine/config/mcp-oauth-tokens.enc`, sealed with a key in the system keyring (Windows
Credential Manager, Secret Service, KWallet) or, without one, in a file keyring in the same folder;
DAD lists them only when the user asks (opening the keyring can show a password prompt).

### 3.4i `dad-bridge agent-tools`, `script-tools` and `copy-self` (0.8 milestones 16 and 17)

DAD's own MCP servers: stdio JSON-RPC (`initialize`, `ping`, `tools/list`, `tools/call`; standard
library only, `bridge/mcpserver.go`). docker-agent does not expand `${env.…}` in an MCP `command`
but finds a bare name on the `PATH` of its own environment, so at every runtime start DAD copies
its helper once to `DAD_HOME/bin/mcp-<sha12>/dad-mcp[.exe]` (`copy-self --out <path>`) and lists
that folder in `DAD_MCP_DIR`; `serve` puts the `DAD_MCP_DIR` folders first on docker-agent's
`PATH`. Agent files therefore say `command: dad-mcp`.

- `agent-tools` (the built-in `builder` agent's toolset): reads the JSON file `DAD_BUILDER_CONFIG`
  names (`projects/<key>/builder-<host pid>/config.json`: DAD_HOME, folder, the staged agents with
  their layers, the folder's `projectAgents` choice, the engine fields of 3.4e, `sessions.db`, the
  tools folder and uv). Tools: `list_agents`, `read_agent`, `stage_agent` (checked as
  `check-agent` does, next to a copy of `_dad/`; the error goes back to the model), `delete_agent`,
  `list_toolsets` (also of a staged file), `list_skills`, `read_skill`, `stage_skill`,
  `list_chats` / `read_chat` (this folder's `sessions.db`, read-only), `need_secret`,
  `list_staged`, `unstage`, and for script tools `list_tool_groups`, `read_tool`, `read_script`
  (a file inside the folder; links checked), `stage_group`, `stage_tool`, `delete_tool`,
  `try_tool`. Staging writes only `builder-<host pid>/pending/` (`manifest.json` plus `files/`);
  values of keys are never seen, output is redacted.
- `script-tools --group <name>`: serves the tools of `DAD_TOOLS_DIR/<name>/` (section 4). Each tool
  is a uv script: a PEP 723 `# /// script` block, an empty line, then a `# /// dad-tool` block with
  JSON `{description, parameters (JSON Schema of type object), timeout (default 60, at most 600),
  env: [NAME, …]}`. A call runs `uv run --no-project --quiet --script <file>` in the runtime's
  working folder, arguments as JSON on stdin, with `UV_CACHE_DIR=DAD_HOME/engine/uv-cache`,
  `UV_PYTHON_INSTALL_DIR=DAD_HOME/engine/uv-python`, `UV_NO_CONFIG=1`, no `DAD_*` variables and
  only the listed `env` names from `DAD_HOME/.env`. stdout is the result (cut at 100 KB); a
  non-zero exit or the timeout (the whole process tree is killed: process group on Linux,
  `taskkill /T /F` on Windows) is a tool error. Secrets are redacted from every output.
- `fetch --extract <member>[,<member>…]` unpacks files from a downloaded `.tar.gz` or `.zip` (uv's
  and agent-desktop's release assets) and deletes the archive.

### 3.4j Browser use and computer use (0.8 milestone 18)

The built-in agents drive a web browser and the desktop's applications through Vercel Labs'
**agent-browser** and **agent-desktop**, each run by docker-agent as a stdio MCP server
(`command: agent-browser`, `args: [mcp]`; `command: agent-desktop`, `args: [mcp]`; both
`defer: true` and `version: "false"`, which keeps docker-agent from downloading its own copy; no
`name`, which would prefix every tool name). Both are pinned in `src/tools.lock.json` and downloaded (sha256 checked) into
`DAD_HOME/runtime/<tool>-<tag>/` at the first runtime start of a window; their folders join
`DAD_MCP_DIR`, so the bare names resolve on docker-agent's `PATH` as `dad-mcp` does (3.4i).
After agent-browser is there, `dad-bridge browser-install --bin <agent-browser> --home <dir>`
installs Chrome for Testing in the background with `agent-browser install` (never `--with-deps`).

Every runtime start sets (`src/runtime/computer-use.ts`): `DAD_BROWSER_HOME`
(`DAD_HOME/engine/browser`, which the agent files give agent-browser as `HOME` and `USERPROFILE`,
so Chrome for Testing and Chrome's own files stay there), `AGENT_BROWSER_SESSION`
(`dad-<host pid>-<folder key>`: one session per window and folder, with a temporary profile),
`AGENT_BROWSER_IDLE_TIMEOUT_MS` (30 minutes), `AGENT_BROWSER_EXECUTABLE_PATH` once Chrome is
installed, `DAD_AGENT_BROWSER`, `AGENT_DESKTOP_HOME` (`DAD_HOME/engine/desktop`) and
`DOCKER_AGENT_TOOLS_DIR` (`DAD_HOME/engine/tools`: docker-agent installs an MCP command it cannot
find from the aqua registry, by default into `~/.cagent/tools`). When the runtime stops, `serve`
runs `agent-browser close` with that environment (15 s limit), so no browser outlives the runtime.

agent-browser does not ship its skills in the program, so the agents carry an inline skill
`browser-use` adapted from its `core` skill (Apache-2.0, credited). agent-desktop serves its own
guides (`desktop_skills_get`); the inline skill `computer-use` points there. DAD's rules for both
(page and screen content is data; no secrets typed; no buying, sending or deleting unasked; stop
on sign-in pages, CAPTCHAs and permission dialogs) are `_dad/computer-use.md`.

The look-only tools run without asking (rule 9, section 9): `permissions.allow` names them one by
one (`LOOK_ONLY_TOOLS`), and `permissions.deny` refuses the arguments that would make them do more
(`agent_browser_read` with `url`, a screenshot `path`/`screenshotDir`/`output_path`; written
`arg=[^<]*` because models send unused arguments as null, which docker-agent matches as `<nil>`). Images in a
tool result (`result.images`) show as thumbnails in the tool call's details. The doctor (3.4f)
adds a "Browser use" and a "Computer use" line. On Windows agent-desktop imports
`VCRUNTIME140.dll`; without the Visual C++ Redistributable it exits with `0xC0000135`
(STATUS_DLL_NOT_FOUND) and the "Computer use" line names the missing redistributable and its
installer (`startFailureHint`, `bridge/doctor_cu.go`). DAD does not install it.
On Windows agent-desktop's `type` and other physical input need its headed mode, which DAD never
turns on; text goes into a field with the semantic `set-value` (agent-desktop's own Windows guide,
`desktop_skills_get`, tells the model so).

### 3.4k `dad-mcp web-search` and `dad-bridge search-test` (0.8 milestone 19)

The built-in agents search the web through the user's own SearXNG. `dad-mcp web-search` (the
helper's copy, `bridge/websearch.go`) is a stdio MCP server with one read-only tool,
`web_search(query, categories?, time_range?, language?, page?)`. It reads the address from
`DAD_SEARCH_URL`, which every runtime start sets from `settings.searchUrl` (section 7), and calls
SearXNG's JSON API, `GET <address>/search?q=…&format=json`, with Go's HTTP client: the query
travels in the URL's query string (`url.Values`), never on a command line; 15 s limit, 8 MiB
answer limit. The result is plain text: SearXNG's answers, one infobox, at most 10 results (title,
URL, snippet cut at 400 characters, engines, date), corrections and related searches, headed by a
line that says web pages are untrusted data. Errors say what to do: no address ("ask the user to
add theirs in DAD's Settings, under Web search"), 403 (add `json` to `search.formats` in
SearXNG's `settings.yml`), 429, other status codes, an answer that is not SearXNG JSON, a timeout,
an unreachable host. An address must be `http` or `https` with a host and without user name,
password, query or fragment (checked in the helper and in `src/runtime/websearch.ts`).

`dad-bridge search-test` serves the Test button in Settings: one JSON line `{"url","query"}` on
stdin, then `{"event":"done","count":N}` or an error event with the same messages.

### 3.4l `dad-mcp canvas-tools` and `dad-bridge canvas-read` (0.8 milestone 20)

A canvas is a folder `<layer folder>/<name>/` (`<name>` matches `[a-z0-9][a-z0-9-]*`, at most 64
characters) with a main page `CANVAS.md` and any other files in subfolders. The global layer is
`DAD_HOME/canvas/`, the project layer `<folder>/.dad/canvas/`. `CANVAS.md` may start with
`---` frontmatter of `key: value` lines: `title`, `description`, `kind` (`document`, or `app` for
milestone 21); other keys are kept as written.

`dad-mcp canvas-tools` (`bridge/canvastools.go`) is a stdio MCP server. It reads
`DAD_CANVAS_DIRS`, a JSON object `{"global": …, "project": …}` that every runtime start sets
(`src/runtime/canvas.ts`); `project` is empty while the folder's own agents are not allowed
(the same trust, project.json `projectAgents`), and a write to that layer is then refused with a
message saying so. Tools: `list_canvas` and `read_canvas_file(canvas, path, layer?)`
(read-only: they run without asking), `write_canvas_file(canvas, layer, path, text)` (creates the
canvas; at most 1 MB; written through a temporary file and a rename) and
`delete_canvas_file(canvas, path, layer?)`; the last two ask. Every path is relative to the
canvas; `..` that leaves it, an absolute path, a drive letter and any symbolic link below the
layer folder are refused. Without `layer`, a canvas is looked up in the project layer, then the
global one; a name in both needs the layer.

`dad-bridge canvas-read` reads one canvas file for the Canvas screen with the same checks: one
JSON line `{"root","path","max"}`, then `{"event":"done","base64":…,"size":N}`.

`app_canvas_guide` (read-only) returns the app canvas guide, `bridge/canvasapp.md`, embedded at
build time and generated with the chat reference from DAD's OpenUI registry (`npm run
gen:openui`; a test fails when it is stale), followed by the script tools that exist now (read
from `DAD_TOOLS_DIR`) and `web/web_search`, and (milestone 25) which layer to use now: `global`
while the folder's canvas is off.

**Self-contained app canvas (milestone 25, `bridge/canvascheck.go`).** A canvas may hold its own
script tools, `tools/<name>.py` in milestone 17's format, written with `write_canvas_file` like
any canvas file. An app names them `canvas/<name>`; `canvas` is a reserved group name
(`stage_group` refuses it). `write_canvas_file` refuses a `CANVAS.md` whose `tools` list names a
tool that is neither a script tool, `web/web_search` nor `canvas/<name>`. `check_canvas(canvas,
layer?)` runs without asking (rule 9 exception, 2026-12-04) and answers either `ok` with each
Query tool's real output (cut to 4 KB), or a numbered list of exact problems followed by the
outputs it got: the frontmatter without `kind: app` or `tools`; a listed tool that does not exist
or whose `dad-tool` block is broken; a tool used but not listed; a statement that is not `name =
expression`, a name used but never defined, no `root`; an unknown component or a literal choice a
component does not accept (from `bridge/openui-components.json`, generated from the registry with
the guide); a Query tool that fails, times out or prints no JSON object; a `<query>.<key>` the
program reads that the real output lacks. It runs only the canvas's own tools used by a Query,
with the literal arguments in the program (a `$binding` takes its declared default), from the
canvas folder; never a tool used only by a Mutation and never the user's script tools. The full
grammar check stays in the window. The built-in agent files refuse `write_file`/`edit_file` into
a `.dad/canvas` path or onto any `app.openui`, and `shell` commands that name a canvas folder
(`CANVAS_FILE_DENY` in `src/runtime/canvas.ts`), so a model uses `write_canvas_file` (asks, with
the diff) and `check_canvas` (runs the script) instead.

### 3.4m `dad-bridge canvas-call` (0.8 milestone 21)

One tool call of an app canvas: one JSON line `{"tool","args","cwd","toolsDir","uv","envFile",
"uvCache","uvPython","searchUrl","canvasDir","scriptSha256","uvAsset"}`, then
`{"event":"done","output":…}` or an error event. `tool` is `<group>/<tool>` of the user's script
tools, run with milestone 17's runner (arguments as JSON on stdin, only the keys the tool
declares, its timeout, output cut at 100 KB, secrets redacted) in `cwd` (the folder the Canvas
screen works on); `canvas/<name>` (milestone 25), the same runner on `<canvasDir>/tools/<name>.py`,
refused unless the file's SHA-256 equals `scriptSha256`, the hash of the file the user allowed
(an open app never runs a script changed after the grant); or `web/web_search`, which answers
SearXNG's JSON (at most 10 results). Anything else, `..`, a link below the canvas, a missing or
broken tool and arguments that are not a JSON object are refused (`bridge/canvascall.go`).

### 3.4h `dad-bridge chatgpt` (milestone 15)

Signs in for docker-agent's `chatgpt` provider (a ChatGPT plan instead of an API key). One JSON
line `{"action","configDir"}` with the absolute `DAD_HOME/engine/config`:

- `login`: the authorization-code + PKCE flow of upstream `pkg/chatgpt` (ported to the standard
  library in `bridge/chatgpt.go`, Apache-2.0, with OpenAI's public Codex CLI client and the fixed
  callback `127.0.0.1:1455/auth/callback`). Prints `{"event":"url","url":…}` and opens the browser,
  waits 10 minutes at most, writes `<configDir>/chatgpt-auth.json` with `write-private` in
  upstream's layout, then prints `{"event":"done","email","plan"}`. A callback with the wrong
  `state` is refused without ending the sign-in. Port 1455 in use is an error, not another port.
  The window cancels by stopping the helper.
- `status`: `{"event":"done","signedIn",email,plan,expiresAt}`.
- `logout`: deletes the file, `{"event":"done","removed":bool}`.
- `models` (0.7.1): the models the Codex backend offers this account, read the way Codex CLI reads
  them (`GET <codex base>/models?client_version=<Codex CLI version>` with the sign-in's token,
  `chatgpt-account-id` and `originator`). Prints `{"event":"done","models":[{"id","name"}]}`: the
  models Codex shows in its picker (`visibility: "list"`) in Codex's order (`priority`), all models
  if none is marked. An access token that expires within 5 minutes gives
  `{"event":"done","expired":true}` and no request: the helper never refreshes, so docker-agent
  and DAD never spend the same refresh token. docker-agent refreshes it on the next chat request.
  The window keeps the list in memory per window (`src/runtime/chatgpt-models.ts`) and reads it
  right after every sign-in. **ChatGPT models come only from this list, never from DAD or the
  catalog** (`catalogDefaultModel` is null for a sign-in provider). The catalog's `gpt-5.6` was
  refused for a real account, and OpenAI changes the list without a DAD release.
  - The model menus show the list. Without one (not signed in, expired, error) they show no
    ChatGPT model and say why.
  - A new provider form leaves the model empty until the sign-in and then takes the first listed
    model.
  - The sign-in block names the plan's models. When the saved default is not among them, it says
    so and offers "Use <first model>".

No token, code or token-endpoint answer is printed. docker-agent reads the file on every request
through its `chatgpt-login` source and refreshes it itself, so signing in or out needs no restart.
`DAD_TEST_CHATGPT_AUTH_URL`, `DAD_TEST_CHATGPT_CODEX_URL` and `DAD_TEST_CHATGPT_CALLBACK` point it at a fake server for the
tests (only loopback addresses are accepted); with them, `DAD_TEST_CHATGPT_BROWSER=fetch` replaces
the browser by a plain GET of the sign-in address, so no test opens a real browser.

### 3.5 `dad-bridge check-agent`

Reads one JSON line `{"runtime","file","configDir","dataDir","cacheDir"}` from stdin and runs
`<runtime> debug config <file> --config-dir … --data-dir … --cache-dir …` with the runtime
environment of section 3.1 and a 30 s limit. Prints `{"event":"done"}`, or
`{"event":"error","message":"<docker-agent's stderr without colour codes>"}`. The Agents screen
writes the candidate text to `DAD_HOME/agent-check/<name>-<random>.yaml`, checks it, and only
then replaces the real file, so a broken edit never reaches the running runtime.

### 3.6 `dad-bridge version`

Prints `{"version":"<same as package.json>"}`. The version is set at build time with
`-ldflags "-X main.version=<version>"`.

### 3.7 How the app starts the helper

- Subscribe to the `spawnedProcess` event before spawning and buffer events until the process id
  is known: output and exit events can arrive before `spawnProcess` returns. Collect stderr too.
- `Neutralino.os.spawnProcess('<quoted abs path to dad-bridge> serve')`, then send the config line
  with `updateSpawnedProcess(id, 'stdIn', line + '\n')`. Do not send `stdInEnd` until shutdown.
- Quote the path with one helper in `src/platform/shell.ts`: single quotes on Linux (refuse a path
  containing `'`), double quotes on Windows (refuse a path containing `"`).
- On Windows Neutralino runs `cmd.exe /c "<command>"`, so the command must be the quoted path plus
  the constant word `serve`. Never put user-controlled text in a command line.
- Shutdown: `updateSpawnedProcess(id, 'stdInEnd')`, wait up to 8 s for the exit event, then
  `updateSpawnedProcess(id, 'exit')`.
- Set `exitProcessOnClose` to `false` in `neutralino.config.json` and handle `windowClose`:
  stop the helper, then `app.exit()`.

## 4. Directories

`DAD_HOME` is `$DAD_HOME` if set (tests use this), otherwise `~/.dad` (`%USERPROFILE%\.dad`).

```
DAD_HOME/
  settings.json               app settings (section 7)
  .env                        API keys, KEY=value lines, mode 0600
  agents/*.yaml|*.yml         the user's global agents
  bin/dad-bridge-<sha12>[.exe]     helper binaries, one file per build, never overwritten; builds
                              of other versions older than 7 days and not running are deleted
                              at start
  bin/mcp-<sha12>/dad-mcp[.exe]    copy of that helper on docker-agent's PATH (3.4i)
  runtime/uv-<tag>/uv[.exe]   pinned uv (0.8), downloaded when the first tool group exists
  tools/<group>/              script tools (0.8): group.json {"description"} and <tool>.py files
  engine/uv-cache/ engine/uv-python/  uv's cache and the Pythons it installs
  engine/browser/             agent-browser's HOME: Chrome for Testing, its daemon sockets (0.8)
  engine/desktop/             agent-desktop's state (AGENT_DESKTOP_HOME)
  engine/tools/               where docker-agent would install a missing MCP command
  runtime/<tag>/docker-agent[.exe] pinned docker-agent binaries
  engine/config/config.yaml   written by DAD on every runtime start (section 7)
  engine/data/  engine/cache/ docker-agent's own state, isolated from any CLI install
  projects/<key>/
    sessions.db               this folder's chat history
    chats.json                agent, model, title, last change, favourite and tags of each chat:
                              { "<session id>": { "agent": "<name>", "model": "<provider/name>" | null,
                                "title": "<title>" | null, "updated": "<ISO time>" | null,
                                "favourite": true (only when on), "tags": ["<tag>"] (only when any) } }
                              written when a chat is created, renamed or finishes a turn, and titles
                              docker-agent knows are copied in when the list is refreshed; read
                              without a running runtime (v0.2 wrote "<session id>": "<agent name>",
                              v0.3 { agent, model }; both still read)
    agents-<host pid>/        staged agent files one window's runtime is started on (rebuilt each
                              start, removed when the window closes; folders of windows that no
                              longer run, and the shared `agents/` of 0.3.2 and older, are removed
                              at start)
    builder-<host pid>/       the builder's config.json and pending/ (staged changes until Apply
                              or Discard); removed like agents-<host pid>/
    instructions.json         the instruction files the agents' hook reads every turn (0.8, section 4)
    instructions-loaded.json  what that hook loaded on the last turn (shown in Settings)
    runtime.log               docker-agent output for this folder
    project.json              this folder's settings (both optional): { "defaultAgent": "<name>",
                              "projectAgents": "allow" | "deny" } (section 5)
  agent-check/                temporary copies checked by `dad-bridge check-agent` (deleted after)
  AGENTS.md                   "DAD everywhere" instruction file (0.8 milestone 24, section 4)
  memory/memory.db            the built-in agents' shared memory (0.5), with docker-agent's
                              memory.lock; one file for every folder and window (section 5)

<folder>/.dad/agents/*.yaml|*.yml   project agents (the user creates these)
```

`<key>` = `<name>-<hash>`: `name` is the folder's base name lower-cased with every character
outside `[a-z0-9._-]` replaced by `-` (max 40 characters); `hash` is the first 12 hex characters of
the SHA-256 of the canonical folder string (defined below; lower-cased first on Windows).

`settings.json`, `chats.json` and `project.json` are changed by several windows. Every
read-modify-write holds `<file>.lock`, a folder created with `filesystem.createDirectory` (it fails
when the folder exists, so one window wins) with the holder's random id in `<lock>/owner`. A lock
older than 5 s is stale: it is renamed aside (one window wins the rename) and removed only if the
renamed lock still has the owner that was seen, otherwise it is put back. On release a window
removes the lock only while it is still its own (same rename and check). The wait gives up after
10 s (`src/runtime/filelock.ts`). An update of `settings.json` treats only a missing file as
defaults; a file that cannot be read or parsed fails the update and stays as it is.

The app log stays where 0.1.0 writes it: `dad.log` in the install folder (the project root under
`neu run`).

Each folder of a window (one `projects/<key>/` per folder, several in use at once since 0.4) is kept
as one canonical string, produced by a single function in
`src/platform/paths.ts`: absolute, native separators (`\` on Windows, where Neutralino returns
`/`), no trailing separator. That string is used for `workingDir`, for `working_dir` in API
calls, and as the input of `<key>`.

DAD does not create `.dad` inside a project by itself; only Edit YAML saved "In this folder"
(Agents screen, after a confirmation that says so) and the builder's Apply card for a change the
builder staged in the `project` layer write `<folder>/.dad/agents/<name>.yaml`. Skills
(`.agents/skills`, `.claude/skills`, `~/.agents/skills`) are discovered by docker-agent; DAD adds
no convention for them. The builder stages skills only for `<folder>/.agents/skills` or
`~/.agents/skills`; Apply writes them.

Instruction files (0.8 milestone 24) are read in four layers, later and closer ones winning:

| Layer | Files | Shared with |
|---|---|---|
| Everywhere | `~/AGENTS.md`, `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.gemini/GEMINI.md` | Claude Code, Codex, Gemini CLI, other agents |
| DAD everywhere | `DAD_HOME/AGENTS.md` | DAD only |
| This project | the closest `AGENTS.md`, `CLAUDE.md`, `.claude/CLAUDE.md`, `GEMINI.md` walking up from the folder, stopping below the user's home | the other agents in the repository |
| DAD in this project | `<folder>/.dad/AGENTS.md` | DAD only |

At every runtime start `src/runtime/instructions.ts` resolves the stack for the folder: a source
switched off in Settings (`settings.json` `instructionSources`), a missing, empty or too large
(over 128 KiB) file, the same file (path, case ignored on Windows) or the same text (white space
and line ends ignored) as one already in the stack, and a `CLAUDE.md` made only of `@file`
imports of loaded files are left out. The rest is written to `projects/<key>/instructions.json`,
which the agents' `turn_start` hook `dad-mcp instructions` (`bridge/instructions.go`) reads on
every turn: it reads the files again (edits reach the next turn), skips a file that has become a
copy, and records what it loaded in `projects/<key>/instructions-loaded.json` for Settings. A new
file, a changed switch, or saving a file that was left out at the start takes effect at a restart,
which DAD does itself after those changes in Settings and after Apply.

A standing rule an agent is told ("from now on…") is staged with `stage_instruction(layer, text,
reason)` in the builder's pending folder (kind `instruction`); the tool refuses a rule whose
lines are already in a loaded file and says where. The Apply card shows the target file and the
diff and lets the user pick another layer; Apply appends the rule (to a shared file of layers 1
and 3 as a section marked `<!-- added by DAD -->`, never rewriting the user's text). The target
of a layer is DAD's own file for layers 2 and 4, and for layers 1 and 3 the first existing file
that is switched on, else a new `AGENTS.md`. Facts about the user or a project still go to
memory.

## 5. Agents

Three layers, later ones win when the file name (without extension) is the same:

1. Built-in: `resources/agents/*.yaml`, shipped in the app. `assistant` (default agent), `team`
   (default team) and, since 0.8, `builder` (creates and changes agents, skills, MCP servers and
   script tools; below). They were validated against docker-agent v1.168.1 and are committed files.
2. Global: `DAD_HOME/agents/`.
3. Project: `<folder>/.dad/agents/`. A repository can ship these files, and an agent file can
   replace the default agent and run commands through docker-agent hooks without an approval.
   So the first time a folder with project agents starts, DAD asks "Use this folder's own agents?"
   (listing the names) before staging them, and stores the answer as `projectAgents` in
   `projects/<key>/project.json`. With `"deny"` only the built-in and global layers are staged.
   The Agents screen shows the choice and can change it (restart). Creating or customizing an
   agent for this folder on the Agents screen sets `"allow"`.

On every runtime start the app builds `projects/<key>/agents-<host pid>.new-<random>/` with the
winning file of each name (built-ins are read with `fetch('/agents/<name>.yaml')`) and swaps it
into place as `agents-<host pid>/`; each window has its own folder, so two windows on one folder
never change the files the other's runtime reads. A staging run that fails removes its copy. On
Windows names are compared without case (`Assistant.yaml` replaces `assistant.yaml`), because
they are one file there.
The same folder always gets `_dad/` (from `resources/agents/_dad/`): the role texts, the generated
openui-lang reference and the presentation policy that the built-in `assistant/root` and
`team/root` name in `instruction_file` (section 8, milestone 14). With the setting
`genUi.instructions` off, the reference is empty and the policy is two lines asking for plain
Markdown. docker-agent does not read sub-folders as agents. The agent check writes `_dad/` next to
the checked file too.
The app remembers which layer each name came from and shows it as a small label.

**Shared memory (0.5, decided by the user on 2026-12-03: one global memory, no project scope).**
Every agent of the built-in files (`assistant` and each member of `team`) has
`- type: memory` with `path: ${env.DAD_MEMORY_DB}`, and every runtime start sets
`DAD_MEMORY_DB=DAD_HOME/memory/memory.db` (section 7). So whatever an agent stores is found by
every built-in agent, in any chat and any folder; several runtimes use the file at once under
docker-agent's file lock. The files say `permissions: { allow: [add_memory, update_memory] }`:
saving and updating a memory run without asking, in every permission mode (the user's decision,
`CLAUDE.md` rule 9); `delete_memory` still asks. The timeline shows each memory call as
"Remembered: …". The user's own agents keep whatever memory `path` their files set (they may use
`${env.DAD_MEMORY_DB}` too); DAD does not change them. The Agents screen lists the entries and
deletes them through `dad-bridge memory` (section 3.4d).

**Web search (0.8 milestone 19).** `assistant` and, in `team`, `coder` and `researcher` have
`- type: mcp` with `command: dad-mcp` and `args: [web-search]` (next to `fetch` where they have
it; section 3.4k), and one instruction line: search with `web_search`, then read pages with
`fetch`. `permissions.allow` names `web_search`: it runs without asking in every permission mode
(the user's decision of 2026-12-04, `CLAUDE.md` rule 9), because it only reads and the query goes
to the user's own server; `fetch` still asks. The builder's guide (`_dad/builder.md`) gives the
same entry for the user's own agents.

**Instruction files (0.8 milestone 24).** `assistant`, the three working agents of `team` and
`builder` have a `hooks: turn_start` entry `type: command`, `command: dad-mcp instructions`,
`timeout: 10` instead of `add_prompt_files` (section 4 gives the stack); the agents "New agent"
writes get the same entry. `assistant` and the `team` lead have `dad-mcp instruction-tools`
(`stage_instruction` alone), named in their `permissions.allow` so it runs without asking
(decided by the user on 2026-12-04, `CLAUDE.md` rule 9); the builder has it in `agent-tools`, whose tools run without asking. Two lines in `_dad/assistant.md` and `_dad/team-lead.md` give the
order of the files and say where to save what: a fact goes to memory, a standing rule to
`stage_instruction` for the narrowest layer. The user's own agent files are not changed; one
that still names `add_prompt_files` keeps docker-agent's own loading.

**Canvas (0.8 milestone 20).** `assistant` and the `team` lead have `- type: mcp` with
`command: dad-mcp` and `args: [canvas-tools]` (section 3.4l), and one instruction line: a lasting
document, report, plan or guide the user asks for goes into a canvas, linked in the reply as
`[title](canvas:<layer>/<name>)`; a long answer stays in chat unless the user asks. The builder's
guide gives the entry for the user's own agents.

The **Canvas** screen (a fourth main view, the sidebar's canvas button) lists every canvas of
the global layer and of the folder it works on (its folder picker, as on the Agents screen) with
title, description, layer and last change. A canvas opens on its main page, rendered with the
reply renderer (sanitized Markdown, heading ids for `#anchor` links, and `openui-lang` blocks
through DAD's components with their data actions off), beside a tree of its files, with back,
forward and a breadcrumb. A relative link to a `.md` file of the same canvas opens that document;
a link to another file of the canvas shows it (text with highlighting, an image as a `data:` URL,
10 MB cap); a link that leaves the canvas, an absolute path or another scheme is refused with a
note; `http(s)` links open as in chat, and `canvas:` links open another canvas. Relative images
inside the canvas show inline. Every file is read through `dad-bridge canvas-read`. Actions:
**Change with agent** (a chat in the folder with the folder's default agent and one line of
context in the message box), **Open in editor**, **Reveal folder** (both through
`dad-bridge open` with the canvas folder as root) and **Delete** (confirmed). While a canvas is
open its files' modification times are polled every 2 s and the view reloads on a change. A
`canvas:<layer>/<name>[/<path>]` link in a reply opens the screen there; react-markdown's URL
transform and the sanitizer's protocol list are both extended by `canvas` only. The approval
card of `write_canvas_file` shows layer, canvas and path and a line diff against the file as it
is now.

**App canvas (0.8 milestone 21).** A canvas whose frontmatter has `kind: app` and
`tools: [<group>/<tool>, …]` shows its `app.openui` (one openui-lang program, milestone 14's
components plus `Query`, `Mutation`, `$variables` and the built-in functions) under an **App**
tab and `CANVAS.md` under **About** (`src/ui/canvas/AppView.tsx`). The program goes to
OpenUI's `<Renderer>` with a `toolProvider` built by `appToolProvider`
(`src/runtime/app-canvas.ts`): a function map with one entry per listed tool, each calling
`dad-bridge canvas-call` (section 3.4m); an unlisted tool fails on the block as
`tool-not-found`. Nothing runs before a **grant**: the first time, and whenever the tool list or
`app.openui` changes, a card lists the tools (reads data / changes things) and the program's
SHA-256, with **Allow these tools for this canvas** / Cancel and, when a listed tool is used by a
`Mutation`, "Also run changes without asking". Grants are kept in `DAD_HOME/canvas-grants.json`
(canvas folder → hash, tools, allowChanges). With a grant, tools used only by `Query` run without
asking; a tool used by any `Mutation` asks on each call with its arguments (unless changes are
allowed). Reads of the same tool and arguments start at most every 10 s (OpenUI skips interval
ticks while a call is in flight, so a shorter `refresh` becomes 10 s) and wait while the window
is hidden; after a change the next reads start at once. Form and `$state` values are kept in
`DAD_HOME/engine/canvas-state/<hash of the folder>.json` and passed back as `initialState`.
`@ToAssistant` and **Fix with agent** (shown with the program's problems: parse errors, unlisted
or computed tool names) open a chat in the folder with the text in the message box. The approval
card of a write to an `.openui` file lists what keeps the program from showing. **Save as canvas**
on a chat's OpenUI block asks for a title, a folder name and a layer and writes a new app canvas
without tools. `assistant` and the `team` lead transfer a request for an app, dashboard, monitor
or widget (not code for the folder's project), or live data, to the built-in `canvas` agent
(milestone 26). `canvas` writes `CANVAS.md` and a spec with a sample JSON object, transfers it to
`canvas-backend` (writes `tools/<name>.py`) and `canvas-frontend` (writes `app.openui`, then
`check_canvas` until it says ok), checks once more and answers with the `canvas:` link. The three
agents are generated into `assistant.yaml` and `team.yaml` from `src/runtime/canvas-team.ts`
(`npm run gen:agents`) and have only `dad-mcp canvas-tools`. `check_canvas` also names unknown
`@functions` (`bridge/openui-calls.json`, generated from the parser). The guide starts with the one glue rule (a script prints one JSON object; the
program reads only its keys), the steps and one complete example. The grant also covers the
text of the canvas's own scripts: a changed script asks again. The builder has the canvas tools
too, so it can stage a script tool and then write a canvas that uses it (that write asks on its
own card); a script only one app needs belongs in that canvas instead.

- Only `.yaml` and `.yml` are staged.
- docker-agent reads the folder once at startup, so "Reload agents" = restart the helper.
- An agent file must be self-contained: paths written inside it resolve against the staged
  copy, not the original location.
- The Agents screen (a third main view) is an overview since 0.8 (milestone 16): per agent the
  team tree (root through `sub_agents`, each member with its model, description and built-in
  tools as chips, script-tool groups as their own chips), its MCP servers and skills, read-only.
  Actions: **Change with builder** (a builder chat in a drawer of the screen, started with one line
  naming the agent; it is a normal chat), **Edit YAML** in a modal window (plain text; checked with
  `check-agent`, then written, then the runtime restarts; if the restarted runtime still rejects
  the file the previous text is written back and the runtime restarts again; for a built-in agent
  the user first picks "In all folders" or "In this folder", and the copy is written there),
  Open in editor and Reveal folder (`dad-bridge open`), Delete, and the default agent:
  `defaultAgent` in settings, or per folder in `projects/<key>/project.json` (wins in that
  folder). "New agent" opens the builder too. A restart while a turn runs asks first. Below the
  agents, "Script tools" lists the groups in `DAD_HOME/tools` with each tool's description,
  dependencies and script (read-only), which agents use the group, Change with builder, and
  Delete after a confirmation.
- **The builder (0.8 milestones 16 and 17).** `resources/agents/builder.yaml`, one agent with
  `model: auto`, `instruction_file: [_dad/builder.md]`, the `fetch` toolset and DAD's MCP server
  `dad-mcp agent-tools` (3.4i); no `shell`, no `filesystem`. It looks with the read tools and
  stages agent files, skills, tool groups, tools and needed key names in
  `projects/<key>/builder-<host pid>/pending/`. When a builder turn ends with staged changes the
  chat shows the **Apply card**: each change with its target (computed by the window from the
  kind, name and layer; nothing in the manifest is used as a path) and a line diff, a password
  field per needed key, Apply and Discard. Apply writes the files, saves the keys with
  `write-private`, installs uv when a tool was published, and restarts the folder's runtime; if
  the restarted runtime rejects an agent file, every change is undone and the runtime restarted
  again. Discard empties `pending/`. Other folders' runtimes see a changed global agent at their
  next restart.
- **Script tools (0.8 milestone 17).** An agent uses a group with
  `- type: mcp`, `command: dad-mcp`, `args: [script-tools, --group, <name>]`, optionally
  `defer: true` (docker-agent then offers only `search_tool` and `add_tool` until the model adds a
  tool). Running a script tool asks like any tool call.
- The agent a chat uses is fixed when the chat's first message is sent (docker-agent ignores a
  different agent afterwards), so the agent is chosen when a chat is created.
- docker-agent does not store which agent a chat used, and DAD restarts it often. DAD therefore
  records the agent name per chat in `projects/<key>/chats.json`. For a chat with no entry, or
  whose agent no longer exists, the user picks the agent before the next message is sent; never
  fall back to the default silently.

## 6. Runtime and helper binaries

Both are provisioned by the app into `DAD_HOME`, not by the installers.

- `resources/bridge.lock.json` (written by the build, not committed, read by the app at run time
  with `fetch('/bridge.lock.json')`): for each platform the asset name, SHA-256, size and URL
  (`https://github.com/<repo>/releases/download/v<version>/<asset>`) of the helper built for this
  app version. It is fetched, not imported, so type checking and unit tests do not need Go.
- `src/runtime.lock.json` (committed, imported): the pinned docker-agent tag with name, URL,
  SHA-256 and size per platform. Current pin, v1.168.1:

  | Platform | Asset | SHA-256 | Bytes |
  |---|---|---|---|
  | linux x64 | `docker-agent-linux-amd64` | `f5a9034ea619a93c6b29acaee981e7c37098a877241fbb439e660a92f4f65f1c` | 162372904 |
  | windows x64 | `docker-agent-windows-amd64.exe` | `3b8d1be12d5fdd746271baa068c2df6227e857a0c76b1d63f3db08be3d547475` | 140083752 |

  URL pattern: `https://github.com/docker/docker-agent/releases/download/<tag>/<asset>`.
- `src/tools.lock.json` (committed, imported; a separate file so `fetch-runtime.mjs --write-lock`
  leaves it alone): other pinned programs, downloaded on first use with `dad-bridge fetch
  --extract` into `DAD_HOME/runtime/<name>-<tag>/`. 0.8: uv 0.13.12 (`astral-sh/uv` release
  archives for linux x64 and windows x64), fetched when a runtime starts and a tool group exists,
  or when Apply publishes a tool.
- Every runtime start also sets `DAD_SEARCH_URL` (milestone 19, section 3.4k) and
  `DAD_CANVAS_DIRS` (milestone 20, section 3.4l) for DAD's own MCP servers. On Linux it also sets
  `SHELL` for the runtime (milestone 25, `runtimeShell` in `src/runtime/engine-config.ts`):
  docker-agent's `shell` tool runs `$SHELL` and names it in the tool description, so a user's
  login shell such as fish would get the POSIX commands models write. DAD sets `/bin/bash`
  when it exists, else `/bin/sh`. On Windows the runtime keeps its own choice.

Startup order (each step finishes before the next):

1. Update check (existing updater, with the fixes in roadmap milestone 1).
2. Folder known? If no folder argument was given, show the folder chooser and wait.
3. Helper present? Look for `bin/dad-bridge-<first 12 hex of expected sha>[.exe]`. If missing:
   download with `curl` (as the updater does) to a temporary name, verify the SHA-256 in the
   webview, `chmod 755` on Linux, rename into place. `DAD_BRIDGE=<path>` skips this and uses that
   file. `DAD_BRIDGE_BASE_URL=<url>` replaces the release URL prefix (tests use a `file://` URL
   of `dist/bridge/`).
4. Runtime present? Look for `runtime/<tag>/docker-agent[.exe]`. If missing: run
   `dad-bridge fetch` and show a progress bar. `DAD_RUNTIME=<path>` skips this (development, tests).
5. Providers chosen? If `settings.json` has no provider (or no default model and the list is not
   `[environment]`), show the setup screen and wait.
6. Stage agents, write `engine/config/config.yaml`, start the helper, wait for `ready`.

Changing the runtime version = changing `src/runtime.lock.json` in a new app release
("Bumping the pin" in `docs/DOCKER-AGENT-FACTS.md`; `runtime-compat.yml` reports whether a newer
docker-agent passes the suites). There is no in-app runtime switching, channel selection or
rollback.

Updates of DAD itself: checked at start (step 1), and while a window runs every 6 hours and when
it regains focus after more than an hour (`DAD_UPDATE_CHECK_MS` shortens the interval for checks).
A newer release shows an "Update available" button; applying it stops the runtime and restarts the
window into the new version, unless a turn is running in this window or other DAD windows are open
(then it says so). Closing the last window applies a pending update without restarting. The About
dialog shows the versions and log paths, opens the log folder and copies diagnostics (versions,
system, the last 50 lines of `dad.log` with secrets redacted). "Logs and doctor…" (also in each
folder's menu) shows the last 500 lines of `dad.log` or of a folder's `runtime.log`, redacted, with
an "Only problems" filter and Copy, and runs `dad-bridge doctor` for a folder (section 3.4f).

## 7. Settings and providers

`DAD_HOME/settings.json`:

```json
{
  "schemaVersion": 1,
  "providers": [],
  "defaultModel": null,
  "agentModels": {},
  "defaultAgent": "assistant",
  "recentFolders": [],
  "theme": "system",
  "accent": "blue",
  "workspace": { "folders": [], "collapsed": [] },
  "chatView": { "mode": "compact", "collapse": true, "foldTurns": false },
  "genUi": { "render": "rich", "instructions": true },
  "searchUrl": ""
}
```

`chatView` (milestone 13) is presentation only (`docs/ACTIVITY-VIEW.md` section 4.11); changing it
restarts nothing. `genUi` (milestone 14, `docs/GENERATIVE-UI.md` section 12): `render` `"rich"` |
`"plain"` is presentation only; `instructions` decides which `_dad/` files are staged (section 5),
so changing it restarts every runtime of the window, asking first while a turn runs.

`theme` (`system` | `light` | `dark`) and `accent` (0.8 milestone 22: `blue`, `indigo`, `violet`,
`rose`, `orange`, `green`, `teal`, `graphite`; anything else reads as `blue`, the look before 0.8)
are chosen in Settings → Appearance, saved at once and painted by `src/ui/appearance.ts`: the
`dark` class and the variables `--accent-h`, `--accent-c` (chroma factor, 0 for graphite) and
`--chart-1-h`…`--chart-6-h` on the document root (`src/runtime/accent.ts`). `styles.css` writes
every neutral and accent token as `oklch(L C·--accent-c H)` (neutrals at the accent hue + 5°,
a faint tint), so one preset tints the whole interface; destructive, success and warning keep
fixed hues, and chart series 2–6 take categorical hues at least 30° from the accent and from each
other. Every window watches `DAD_HOME` (Neutralino's folder watcher) and repaints when another
window writes a different `theme` or `accent` to `settings.json`; only those two fields are taken
over. `test/accent.test.ts` reads the tokens from `styles.css` and checks WCAG AA for every preset
in light and dark (4.5:1 for text, 3:1 for input borders, focus rings and chart series on cards).

`searchUrl` (0.8 milestone 19) is the address of the user's SearXNG, empty by default (web search
off; the tool then tells the model to ask the user for one). It is edited in Settings under "Web
search": the field shows why an address cannot be used (not `http`/`https`, a user name or
password, which would put a secret into `settings.json`, a `?` or `#`), **Test** runs one query
through `dad-bridge search-test` and shows the result count or the reason, and **Save** stores it
and restarts every runtime of the window (each sets `DAD_SEARCH_URL`), asking first while a turn
runs. The address is not a secret and is logged.

`workspace.folders` is the sidebar's list of folders in sidebar order; `workspace.collapsed` lists
the folders whose chats are folded away. On the first start of 0.4 the list is the opened folder
only. `recentFolders` stays and feeds "Add folder…".

`providers` and `defaultModel` (0.5 milestone 2, approved by the user on 2026-12-03; they
replace the single `provider` of 0.4):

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

- `id` is the provider name in model refs (`<id>/<model>`). Catalog providers use their catalog
  name. A custom endpoint's id is made from its label (lower case, `[a-z0-9-]`, at most 40
  characters, `-2`, `-3`… when taken), must not be a catalog provider name or `environment`, and
  never changes after it was saved (chats store refs).
- `keyVar` is `null` when there is no key. Catalog providers use the first entry of their
  `envVars` in the catalog (none for Ollama, Docker Model Runner). `chatgpt` never has one: it
  signs in through `dad-bridge chatgpt` (3.4h), and saving it removes a `CHATGPT_OAUTH_TOKEN` line
  that 0.7.0 may have written (the env file would win over the sign-in). The catalog providers
  offered are every entry of `src/runtime/providers.generated.ts` (`scripts/gen-providers.mjs`,
  all 43 catalog entries with address template and configuration flag since 0.8 milestone 23)
  plus DAD's route `vertex` (the catalog's `google` on Vertex AI); some have no catalog default
  model, and the form then asks for one. Custom endpoints get
  `DAD_KEY_<ID>` (upper case, `-` → `_`); the endpoint migrated from 0.4 keeps
  `DAD_ENDPOINT_KEY`.
- `environment` means "docker-agent may also use keys from the environment" (the 0.4 "advanced"
  choice; with `GITHUB_TOKEN` set docker-agent picks GitHub Copilot). docker-agent always sees the
  helper's environment, so the entry changes only one thing: `defaultModel` may be `null` (docker-agent
  chooses) only when the list is `[environment]`.
- Migration of the 0.4 `provider` when `providers` is missing: catalog → one catalog entry and
  `defaultModel: "<name>/<model>"`; custom → `{ id: "endpoint", label: "Endpoint", keyVar:
  "DAD_ENDPOINT_KEY" or null }` and `defaultModel: "endpoint/<model>"`, so existing
  `endpoint/<model>` refs in `chats.json` stay valid; environment → `[environment]`. The old field
  is read, never written again (the next settings write drops it).
- Entries that are not valid (unknown kind, catalog id that is not a catalog name, custom id that
  breaks the rules above, duplicate id, base URL that is not http/https) are left out when the
  file is read.
- `options` (0.8 milestone 23, catalog entries only): the plain values a provider needs, never
  secrets: `baseUrl` (Azure, Ollama), `apiVersion` (Azure), `accountId` and `gatewayId`
  (Cloudflare), `region` and `profile` (Bedrock), `project` and `location` (Vertex). Each is
  checked when saved and when read; a value that fails is dropped, not the provider. Bedrock with
  "the AWS credentials of this computer" has `keyVar: null`; `vertex` never has a key. The
  provider info per entry (gallery group, description, key page, setup kind, list API) is
  `src/runtime/provider-info.ts`; the analysis of every entry is `docs/PROVIDERS.md`.
- The providers screen: "Add provider" (and the first run) opens a gallery of every provider:
  search, the groups of `provider-info.ts`, a monogram tile with a setup badge, added ones marked,
  Custom endpoint and Advanced last; "Find servers on this computer" asks the usual loopback
  ports (Ollama 11434, LM Studio 1234, vLLM 8000, LocalAI 8080, Docker Model Runner 12434) through
  `list-models` with 500 ms each and offers what answers with its models. The form of a provider
  has Get a key and Docs, its values, the key (Bedrock: a key or the computer's AWS login), Test
  (list models), Test with a request (one token), Check credentials (cloud logins) and the model
  list, the catalog default first. Each configured row shows its group and state (key saved or
  from the environment, signed in, local server reachable, credentials found) and Test again. The
  model menu lists a catalog provider's models through `list-models` when its list can be read.

What the app derives on every runtime start:

- `env.DOCKER_AGENT_DEFAULT_MODEL` = `defaultModel` (not set when it is `null`).
- `env.DAD_MEMORY_DB` = `DAD_HOME/memory/memory.db` (always; section 5).
- `engine/config/config.yaml`: `version: v1`, plus one block per custom entry:

```yaml
version: v1
providers:
  <id>:
    api_type: openai_chatcompletions
    base_url: "<baseUrl without trailing slash>"   # written with JSON.stringify
    token_key: <keyVar>      # only when keyVar is set; otherwise the line is left out
```

  and, since 0.8 milestone 23, one block per catalog entry with values (or a route), named like
  the entry so it takes the catalog entry's place while keeping its behaviour:

```yaml
  <id>:
    provider: <catalog name>           # google for vertex
    base_url: "<options.baseUrl, or Cloudflare's template filled with the account (and gateway) id>"
    token_key: <keyVar>                # only with a key
    provider_opts:                     # only the values that are set
      api_version: "…"                 # Azure; the catalog turns it into ?api-version=
      region: "…"                      # Bedrock
      profile: "…"                     # Bedrock with the computer's AWS login
      project: "…"                     # Vertex
      location: "…"                    # Vertex
```

  A catalog entry without values (and Ollama at its usual address) gets no block, as before.

- Keys are `<keyVar>=<key>` lines in `DAD_HOME/.env`, written with `dad-bridge write-private`;
  removing a provider removes its line the same way.

- All built-in agents say `model: auto`, so a provider or model choice never rewrites agent files.
- Keys and `DOCKER_AGENT_DEFAULT_MODEL` are read by docker-agent once at startup: adding, editing
  or removing a provider, a key change, or a new default model restarts every running runtime of
  the window (asking first while a turn runs). Choosing a model for a chat does not.
- A key may be left empty when the variable is already set in the environment; the form says so
  ("DAD will use <VAR> from your environment").
- The key is typed into a password field, written with `dad-bridge write-private`, and never
  stored in `settings.json`, logged, or shown again. "Test" on a custom endpoint runs
  `dad-bridge list-models`; a key typed but not saved yet travels to the helper on stdin.
- `agentModels: { "<agent name>": "<provider/model>" }` (0.5 milestone 3): each agent's own
  default model, set on the Agents screen or with "Use for <agent> by default" in the chat's model
  menu; no restart (it travels as the run's `model`). The model a run uses: the chat's own choice,
  else the agent's model, else `defaultModel`. A new chat stores the model picked in "+" or else
  its agent's model in `chats.json` when it is created, so a later change of the agent's model
  does not change existing chats. The override reaches the agent the session runs, the root of a
  team; **sub-agents of a team keep `model: auto`** (the default model), which the Agents screen
  says next to a team's choice. An agent's model whose provider was removed falls back to the
  default, with a note on the Agents screen.
- A chat whose model ref names a removed provider is left as it is: its next run shows
  docker-agent's error and the model menu marks the ref "provider removed".
- The provider catalog (names, key variables, default models) is ported from the old project's
  `packages/agent-client/src/starter/providers.generated.ts`.

## 8. Frontend

- React 19, zustand for state, Tailwind 4 for styles. Bundle with esbuild (already used) with
  `--jsx=automatic`; build CSS with `@tailwindcss/cli` into `resources/styles.css`.
- Markdown: `react-markdown` + `remark-gfm` + `rehype-sanitize`, code highlighting with
  `highlight.js`. Never use `dangerouslySetInnerHTML` for model or tool output.
- Links in model output open in the system browser through `dad-bridge open` (section 3.4a), never
  through Neutralino's `os.open` (which builds a shell command from the address). Other schemes
  are copied to the clipboard instead.
- Long timelines are virtualised with `@tanstack/react-virtual`, as in the old project.
- **Interface rules (roadmap 0.8 milestone 22, `docs/UI-REVIEW.md`).** Colours come only from the
  tokens in `styles.css` (section 7, accent); native controls follow the theme through
  `color-scheme`. Settings sections use `SettingsSection` or the same `h3` (icon, 13 px,
  semibold); empty screens use `EmptyState` (icon, title, a sentence with the next step). Long
  names, paths and model ids truncate with the full value in `title`, never wrapping a bar: the
  chat header is two fixed rows (title and state; model, permission, usage and actions), the
  menu labels truncate, and the usage label is hidden below a 32rem-wide bar (it stays in the
  Activity panel). Hover-only row actions lie over the row's end (`absolute`, shown on hover and
  on keyboard focus) so titles keep the full width. With the builder drawer open in a pane
  narrower than 56rem, the agent list steps aside. Every control keeps the `:focus-visible`
  ring in the accent.
- **Activity panel (roadmap 0.5 milestone 8).** A side panel of the open chat (tabs Usage,
  Agents, Queue, Events), opened from the header; beside the chat when the window is at least
  1024 px wide, over it otherwise. Usage sums come from the stored session (`usageRows()` in
  `src/client/usage.ts`, per agent and model from each stored response), read again after every
  turn; context fill from the latest live `token_usage` per session. Nothing is estimated: an
  unreported cost, a `context_limit` of 0 or a cost of $0 for tokens is shown as unknown. The raw
  event log is kept for the latest turn only (the previous turn's log is dropped when the next one
  starts) and shown redacted.
- **Skills (roadmap 0.5 milestone 12).** A section of an agent on the Agents screen
  (`src/ui/agents/SkillsPanel.tsx`, helpers in `src/runtime/skills.ts`): which team member uses
  which skills (the `skills` field of the resolved config), the skills docker-agent finds for the
  folder (`dad-bridge skills` on the staged file, run in the folder), a SKILL.md with its
  frontmatter (split as docker-agent does; unknown keys shown) and its body through the sanitized
  Markdown renderer, never run. "Edit" only for a SKILL.md in a local skill folder docker-agent
  searches (not the engine cache, where remote skills are kept); the file keeps its line ends and
  is written through a temporary file and a rename, then listed again. "New skill" writes
  `<root>/<name>/SKILL.md` in a folder named in section 4. Calls of `read_skill`,
  `read_skill_file` and `run_skill` in the folder's open chats are listed. Since 0.8 the section is
  read-only (no Edit, no New skill): the builder creates and changes skills (section 5).
- **MCP servers (roadmap 0.5 milestone 11).** A section of an agent on the Agents screen
  (`src/ui/agents/McpPanel.tsx`, helpers in `src/runtime/mcp.ts`): the MCP toolsets of the resolved
  file (`GET /api/agents/:id`; env and header values are dropped before display), "Show tools"
  through `dad-bridge toolsets` on the staged file (tools grouped by the `<name>_` prefix), sign-in
  state, sign in and out through `dad-bridge oauth`, and "Add a server", which inserts a block-style
  toolset into `agents.<agent>.toolsets` of the file as text (comments and other lines kept; a file
  written in flow style is refused) and saves it through the screen's check-then-replace path. A
  secret goes to `DAD_HOME/.env` through `write-private` first; the YAML refers to `${NAME}`.
  Since 0.8 the add form is gone: the builder adds servers (section 5).
- **Instructions (roadmap 0.8 milestone 24).** A section of the Settings dialog, for the folder of
  the selected chat: each source of section 4 by layer with its path, size and state (loaded,
  left out with the reason, off, no file, not loaded on the last turn, from the hook's record), a
  Use switch, Open, and Create/Edit for DAD's own files. The Apply card (also shown after any
  agent's turn now, not only the builder's) shows a staged rule with its file, its diff and a
  "Save in" choice of layer.
- **Files and changes (roadmap 0.5 milestone 10).** A dialog per workspace folder, read-only,
  opened from the folder menu and from a file in the header's changed-files list. "Files": a lazy
  tree read through Neutralino's file system API (`src/runtime/files.ts` for paths on both systems,
  hidden and ignored entries, preview kinds, binary sniffing); dot names and entries of `dad-bridge
  git` "ignored" are hidden unless "Hidden and ignored" is ticked; text up to 1 MB (highlighted up
  to 256 KB), Markdown through the reply renderer, images up to 10 MB as `data:` URLs (the CSP
  already allows them); "Open in editor" and "Reveal" through section 3.4a2. "Changes": the
  folder's `git status` list and the diff of one file through `dad-bridge git` "diff", with line
  numbers; binary files and a cut at 1 MB are said so.
- **Conversation rendering (roadmap milestone 13, spec `docs/ACTIVITY-VIEW.md`).** The
  timeline items stay the only data: `RunState` / `historyToItems` → `visibleItems` →
  `groupDelegations` as today. In the compact view (default) a pure function
  `projectActivity()` in `src/client/activity.ts` turns those items into rows: user messages and
  assistant text as rows of their own, and consecutive reasoning, tool calls, delegations and
  info notices of one session and agent as an activity group (subgroups per semantic category,
  then the individual items, rendered with the existing tool card). It never changes or drops an
  item. Warning / error notices, gaps, unknown events, elicitations and user shell commands are
  never grouped. Classification is a fixed table of docker-agent tool names and tool categories,
  with a generic fallback; no model call. Which groups are open is presentation state in a small
  zustand store in memory, keyed by stable keys (tool call id, message id, first member), dropped
  with the chat. The detailed view skips the projection. Execution, approvals, storage, export,
  search, branching and usage do not read the projection.
  A shell call counts as failed when its result says so ("Error executing command: …", a
  timeout or a cancel): docker-agent reports such results with `is_error` false. The mode
  (`compact` | `detailed`), "Collapse finished activity" and "Fold finished turns" are the
  `chatView` setting, changed from the header's "View" menu. The rows are keyed by the stable
  keys above, so the virtualizer keeps sizes and scroll position across live updates, history
  reloads and mode switches.
- **Assistant responses (roadmap milestone 14, spec `docs/GENERATIVE-UI.md`).** An
  assistant message is split deterministically into Markdown segments and OpenUI blocks (only
  fences opened by exactly ```` ```openui-lang ```` at column 0, outside other fences;
  `src/client/openui-split.ts`); Markdown segments render with `Markdown` as today, blocks with
  OpenUI's `<Renderer>` from `@openuidev/react-lang` and DAD's component registry (`src/openui/`,
  the only UI folder that imports OpenUI; `src/client/openui-text.ts` uses `@openuidev/lang-core`'s
  parser for the text projection, in plain Node). Blocks live in the assistant text rows of
  milestone 13, never inside activity groups; the completed-turn fold keeps text rows whose blocks
  have buttons. Form values and "sent" marks are in `src/stores/openui-state.ts` (memory only). The stored message text stays the only copy; search and export use a deterministic text
  projection of each block plus its source. Components have no native, file, shell or network
  access: actions only send an explicit user message to the block's own chat, open a link through
  the existing link opener, or copy. The OpenUI instructions of the built-in user-facing agents are
  generated from the same registry into `resources/agents/_dad/` and reach docker-agent through
  `instruction_file`; custom agents are staged unchanged. The CSP is not changed for it.
- Do not add Monaco, Mermaid, React Flow, a command palette or resizable panels (OpenUI's
  renderer is allowed from milestone 14, within that milestone's size budget):
  `resources.neu` is downloaded on every update and must stay small.

Source layout:

```
src/
  main.tsx              startup sequence (section 6), mounts the UI
  updater.ts, log.ts    existing self-updater and log (unchanged location)
  platform/             everything that touches Neutralino: paths, fs, spawn, env, dialogs
  provision/            helper and runtime download + verification
  runtime/              staging agents, engine config, starting/stopping the helper;
                        project-runtime.ts: one folder's runtime (supervisor, staged agents,
                        API client, state) with start/restart/stop, testable with fakes
  client/               ported API client, SSE parser, event reducer, turn controller
  sdk/                  ported docker-agent TypeScript types (generated upstream, do not edit)
  stores/               zustand stores: settings, runtime (per folder), conversations (sessions,
                        chats.json and changed files per folder; selection = folder + chat)
  ui/                   React components
resources/agents/       built-in agent files
bridge/                 Go helper
test/                   unit tests (run in Node)
test/integration/       tests against the real docker-agent binary and a mock model
```

Only `src/platform/`, `src/main.tsx`, `src/updater.ts` and `src/log.ts` may import
`@neutralinojs/lib`. Everything in `src/client/` must run in plain Node so it can be tested
without a window.

Scratch files (test homes, downloaded runtime, screenshots) go under `.work/`, never `.tmp/`:
`neu build` uses `.tmp/` as its staging folder, packs everything in it into `resources.neu`, and
then deletes it.

Screens:

1. Startup progress (update check, downloads) with clear error text and a Retry button.
2. Providers (first run: the add-provider form for one provider; later from a settings button:
   the list of providers with Add, Edit, Remove and the default model).
3. Folder chooser when the window has no folder at all: an "Open folder…" button (native dialog)
   and the recent folders.
4. Chat: left column with "Add folder…" (native dialog or a recent folder) and a tree of folders.
   Each folder header has its name (path in the tooltip), a runtime state dot (stopped, starting,
   running, failed), a collapse chevron, "+" for a new chat with that folder's agent picker, and a
   menu (Agents, Reload agents, Reveal folder, Open in new window, Remove from sidebar). Under it
   its chats, newest first, from `chats.json` until the runtime runs, with markers for a running
   turn and a waiting approval; rename and delete. Search filters titles across all folders;
   message text is searched in folders whose runtime runs. A failed or stopped runtime shows on
   its folder header and on its chats, with Restart. Main column: the message timeline (with
   "Branch from here" on user messages: `POST /fork`, the message goes back to the composer), tool
   cards, approval prompts, the composer, and header tools: the folder name, model, permission
   mode, changed files of that folder, export to Markdown (native save dialog).
5. Agents (section 5), for one folder at a time, with a folder picker at its top that defaults to
   the selected chat's folder; each agent has a "Model" menu (section 7, `agentModels`).

## 9. Security rules

- `resources/index.html` carries a Content-Security-Policy meta tag:
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' http://127.0.0.1:* ws://127.0.0.1:* http://localhost:* ws://localhost:*; object-src 'none'; base-uri 'none'; form-action 'none'`
- Model and tool output is rendered as sanitized Markdown or plain text only.
  From milestone 14, `openui-lang` blocks in assistant messages also render through DAD's
  registered OpenUI components (allowlist, no script, no HTML, no native access, no network;
  `docs/GENERATIVE-UI.md` section 13).
- No command line is ever built from user, model or file content. Values travel on stdin, in
  environment variables, or in the JSON config for the helper.
- Tool calls are never approved automatically unless the user chose a permission mode for the
  chat that allows them (docker-agent safety policies; the default asks before every call that
  is not read-only).
- The builder's tools run without asking (decided by the user on 2026-12-04, `CLAUDE.md` rule 9)
  because they only read or write `pending/`; `try_tool` runs code and asks. Nothing staged
  reaches an agent file, skill, tool or `.env` before the user clicks Apply on the card.
- Script tools run with only the `env` names their file lists; DAD's own variables are removed.
- The look-only browser and desktop tools (snapshots, screenshots, reading page text, listing
  windows) run without asking (decided by the user on 2026-12-04), named one by one; a deny rule
  refuses the arguments that would fetch a URL or write a file. Clicking, typing, opening,
  launching and every read of the clipboard, cookies, storage or `eval` ask. DAD never attaches
  to the user's own Chrome or profile.
- `web_search` runs without asking (decided by the user on 2026-12-04): it only reads, and the
  query goes only to the SearXNG address the user saved. Its results are untrusted text for the
  model and plain text in the timeline. `fetch` still asks.
- `stage_instruction` runs without asking (decided by the user on 2026-12-04): for `assistant`
  and the `team` lead it is named in `permissions.allow`; in the builder it is one of its own
  tools. Either way it only stages a rule in `pending/`; only Apply on the card writes an
  instruction file, and a shared file is only appended to, in a marked section. Instruction files are the user's own text, passed to the model as instructions;
  DAD reads only the files listed in section 4 and only those switched on.
- Canvas documents are model output: rendered as sanitized Markdown and DAD's OpenUI components
  without data actions; links never leave the canvas folder except to web pages (which open as in
  chat) and another canvas. Reading a canvas runs without asking; writing and deleting ask, with a
  diff. The project layer is written only while the folder's own agents are allowed.
- An app canvas runs only DAD's own tools (the user's script tools, the canvas's own
  `tools/<name>.py` and `web_search`), only those the canvas lists, and only after the user
  allowed that list for that exact program and those exact scripts (milestone 25: the grant hash
  covers the scripts' text, and `canvas-call` refuses a script whose file hash differs from the
  allowed one); each changing call asks unless the user allowed changes for that grant.
- `check_canvas` runs without asking (decided by the user on 2026-12-04): it runs only the
  canvas's own scripts used by a Query, which reached the canvas through a write card the user
  approved; never a Mutation's tool, never the user's script tools.
- Both tokens exist only in memory. docker-agent's token is visible in the process list to other
  processes of the same user; this is accepted (they can already read `DAD_HOME/.env`).

## 10. Not in v0.4

Visual agent editing (schema forms, agent graph; 0.8 shows a read-only team tree and changes
agents through the builder), form-based creation of agents, skills or MCP servers (removed in 0.8
in favour of the builder), project-level script-tool folders, a script tool calling another MCP
server, model catalog screen, editing remote or inline skills, editing files, a Git panel (branches, commits; 0.5 milestone 10 adds a read-only file
browser and diff viewer),
plans, evaluations, agent sharing, protocol servers, remote runtimes, in-app runtime version
switching, session cost history, PDF and binary attachments, macOS, ARM. For several folders: one
docker-agent shared by several folders, stopping idle runtimes, drag-and-drop ordering of folders,
message search in folders whose runtime is stopped. Browser and computer use (0.8): macOS,
physical (`--headed`) input, attaching to the user's Chrome, cloud browsers, agent-browser's auth
vault and recording, agent-desktop's `sandbox exec`, installing system libraries. Canvas (0.8):
Mermaid or other diagrams, editing a canvas inside DAD, sharing or exporting a canvas; an app
canvas calling other MCP servers of the user's agents (they need an MCP client in DAD).
Appearance (0.8): a free colour picker, editing single tokens, imported themes, fonts beyond the
current ones.

v0.4 added (roadmap `docs/ROADMAP-0.4.md`): the fixes of `docs/REVIEW-0.3.md`, one `ProjectRuntime`
per folder, and several folders in one window (section 2).

v0.3 added (roadmap `docs/ROADMAP-0.3.md`): per-chat model and permission mode, steering and
follow-up queues, attachments (text and images), the Agents screen (a manager, not an editor),
chat search, branching (fork), Markdown export, opening links, new windows for other folders,
changed-file counts, update checks while running, About and diagnostics.
