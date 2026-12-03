# Roadmap: v0.4.0 → v0.5.0

v0.4.0 is released. Its finished plan is kept in `docs/ROADMAP-0.4.md`; the 0.3 and 0.2 plans are
in `docs/ROADMAP-0.3.md` and `docs/ROADMAP-0.2.md`. The section "Checks used in every milestone"
in `docs/ROADMAP-0.2.md` (GUI check, mock model, scratch folder) still applies.

v0.5.0 has one goal, asked for by the user on 2026-12-03:

> Manage models: see every model an endpoint offers, use several providers at once, and choose
> easily in the UI which model runs a chat and which model each agent starts with.

Read first: `CLAUDE.md`, `docs/ARCHITECTURE.md` (sections 4 and 7), `docs/DOCKER-AGENT-FACTS.md`
("Models and credentials", "Model per chat"), `docs/WINDOWS-TESTING.md`.

**What exists in 0.4 (do not rebuild it):** a model menu in the chat header
(`src/ui/chat/ChatMenus.tsx`) that sets a per-chat model, stored in `chats.json` and sent as
`model` with each run (`src/stores/conversations.ts`). Its list comes only from
`GET /api/sessions/:id/models`. That route returns docker-agent's models.dev catalog for providers
with a key and the refs the chat already used, never the models of a custom endpoint, and 404
before the chat's first run (`pkg/runtime/modelcatalog/catalog.go`). So for a custom endpoint the
user has to type model names. There is one provider in `settings.json`.

**Design change, to be approved by the user before milestone 2 starts:** `settings.json`
`provider` (one) becomes `providers` (a list) plus `defaultModel`, and `config.yaml` gets one
block per custom provider instead of the fixed `endpoint` block (architecture section 7).
Everything else stays: one runtime per folder, keys only in `DAD_HOME/.env` through
`dad-bridge write-private`, agent files say `model: auto` and are never rewritten for a model
choice. Milestone 1 does not change the design beyond one new helper sub-command.

**Releases:** the advance approval in `CLAUDE.md` ("Releasing") ends at v0.4.0. Ask the user
before the first release of this roadmap whether it extends to 0.4.x and 0.5.0.

| Milestone | Version | Status |
|---|---|---|
| 1. Models of an endpoint in the model menu | 0.4.1 | planned |
| 2. Several providers at once | 0.4.2 | planned |
| 3. A model for each agent | 0.5.0 | planned |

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

- [ ] Go tests: list, key sent only when `keyVar` is given, key not in any output line, redirect
      to another host refused, timeout, oversized response, non-JSON response.
- [ ] Component test: the menu lists the fake endpoint's models in a chat that has not run,
      chooses one, and the next run request carries `model: "endpoint/<id>"`.
- [ ] Integration test: the mock model answers `GET /v1/models` (add it to the mock); a chat
      started on a listed non-default model reaches the mock with that model name.
- [ ] Real check on the development endpoint: the menu lists its models; a chat on a second model
      is answered by that model (the endpoint's log or reply names it).

Check on Windows: the menu lists the mock's models through the real helper; an endpoint with a
key (mock with a key check) works and the key is absent from `dad.log`; layout not verified on
Windows.

---

## Milestone 2 — Several providers at once (0.4.2)

Goal: the user adds several providers (catalog providers and custom endpoints), picks a default
model among all of them, and switches a chat between providers from the model menu.

Design (update architecture sections 4 and 7 in the first commit of this milestone, after the
user approved the design change above):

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

- [ ] Unit tests: migration of all 0.4 shapes; `engineSetup` cases; id rules (catalog name
      refused, duplicate refused); key line removed on Remove.
- [ ] Integration test: two mock endpoints on different ports, each recording its requests; one
      chat runs on `a/m1`, then `b/m2`, then the default, with no restart in between, and each
      request reaches the right mock.
- [ ] GUI check (Linux): add a second custom provider, set it as default, switch a chat between
      both providers from the menu; restart the app: providers, default and the chat's model are
      kept.
- [ ] Real check: the development endpoint plus a second provider entry for it under another id;
      a chat switches between them.

Check on Windows: migration of a 0.4 `settings.json` copied from the lab machine's test
`DAD_HOME`; two providers with keys, `.env` holds both lines and `dad.log` neither key; switching
a chat between providers; layout not verified on Windows.

---

## Milestone 3 — A model for each agent (0.5.0)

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

- [ ] Unit tests: the run-model rule in all combinations; removed provider falls back.
- [ ] Component test: set an agent's model on the Agents screen; a new chat with that agent sends
      that model in its first run; an existing chat is unchanged.
- [ ] Integration test against the mock: two agents with different models in one folder, each
      chat reaches the mock with its agent's model.
- [ ] GUI check (Linux): set models for two agents, start a chat with each, switch one chat's
      model by hand, restart the app: all three choices are kept.

Check on Windows: per-agent model for a chat started from the "+" picker; restart keeps it;
layout not verified on Windows.

Release with `npm run release -- minor` (0.5.0), then the final report in `docs/PROGRESS.md`.

---

Out of scope for 0.5: a model for each sub-agent of a team (would mean writing models into the
staged agent files), reasoning effort and thinking switches, model prices and context sizes in
the menu, editing a provider's id, models from providers that have no OpenAI-compatible
`GET /models` (they are typed by name as today).

## After 0.5

Candidates, to be planned after real use:

- **Reasoning effort / thinking.** docker-agent's provider config has `thinking_budget` (an
  effort name or a token count; `pkg/config/latest/types.go` `ProviderConfig` and
  `ThinkingBudget`), and the user config's `providers:` use that shape, so a per-provider setting
  is one more line in `config.yaml`. A per-model or per-chat switch needs named model entries and
  is a larger step.
- **A model for each sub-agent** of a team, through the staged agent files.
- Stop idle runtimes (open problem of 0.4 milestone 5).
- A full diff viewer and file browser, MCP server management, a skills list, session cost
  history, visual agent editing, macOS.
