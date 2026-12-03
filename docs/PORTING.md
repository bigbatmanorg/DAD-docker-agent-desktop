# Porting from the old project

The old project is at `/home/toor/projects/docker-agent-desktop/` (called OLD below). It is a
Linux-only reference, read-only. Never edit it and never import from it; copy files into this
repository and adapt them. If that path does not exist on your machine, stop and ask the user.

Rules for every ported file:

- Keep a first-line comment `// Ported from <old path> (old project, MIT).`
- Replace imports of `@dad/agent-client`, `@dad/platform-contract`, `@docker/docker-agent-ts-sdk`
  with relative imports to the new locations below. The folder layout is flatter than the old
  one, so every relative import in a ported file needs checking ("None" in the tables means
  "nothing besides import paths").
- The old UI and stores reach into modules that are not ported. Replace them as listed under
  "Replacements" below; do not port the old module to satisfy an import.
- The old code imports with the `.ts`/`.tsx` extension. Keep that; `tsconfig.json` gets
  `"allowImportingTsExtensions": true` (milestone 0.1.3).
- Delete code for features outside v0.2 instead of leaving it unused (list in
  `docs/ARCHITECTURE.md` section 10).
- Port the matching test file together with the source file.

## Copy with small changes

| Old file (under OLD) | New file | Changes |
|---|---|---|
| `packages/docker-agent-ts-sdk/src/generated/*.ts`, `src/index.ts`, `LICENSE`, `PROVENANCE.json` | `src/sdk/` | None. Types only. Do not edit generated files. |
| `packages/agent-client/src/events/sse.ts` | `src/client/sse.ts` | None. |
| `packages/agent-client/src/events/known-types.generated.ts` | `src/client/known-types.generated.ts` | None. |
| `packages/agent-client/src/events/decode.ts` | `src/client/decode.ts` | None. |
| `packages/agent-client/src/events/reducer.ts` | `src/client/reducer.ts` | Change the default `maxLog` from `20_000` to `2_000` (line ~190). |
| `packages/agent-client/src/events/history.ts`, `events/parts.ts` | `src/client/` | None. |
| `packages/agent-client/src/errors/index.ts`, `errors/redact.ts` | `src/client/errors/` | `PlatformError` now comes from `src/client/transport.ts`. |
| `packages/platform-neutralino/src/url.ts` | not ported | Links are not opened in v0.2 (architecture section 8). |
| `packages/agent-client/src/api/client.ts` | `src/client/api.ts` | See "API client" below. |
| `packages/agent-client/src/controller/turn.ts` | `src/client/turn.ts` | See "Turn controller" below. |
| `packages/agent-client/src/starter/providers.generated.ts` | `src/runtime/providers.generated.ts` | None. |
| `packages/agent-client/test/{sse,reducer,history,errors}.test.ts` | `test/` | Fix import paths. They use vitest. In `errors.test.ts` delete the block that tests `buildServeArgs` and `parseVersionOutput` (from the supervisor, which is not ported). |
| `packages/test-fixtures/src/mock-model-server.ts` | `test/integration/mock-model-server.ts` | Fix imports. Keep the `hello`, `write`, `ask`, `slow`, `shell`, `delegate`, `flood` scenarios. A scenario is selected by a `[[name]]` marker in the last user message. `delegate` targets a sub-agent named `helper`; `ask` needs the `user_prompt` toolset. Do not use its `mockAgentYaml` helper: the fixture agent file is given in roadmap milestone 5. |
| `packages/test-fixtures/src/synthetic-events.ts` | `test/synthetic-events.ts` | Only if a ported test needs it. |
| `apps/desktop/src/styles/globals.css` | `src/ui/styles.css` | None (Tailwind 4 theme tokens). |
| `apps/desktop/src/components/ui/{badge,button,dialog,input,menu,misc,confirm}.tsx` | `src/ui/kit/` | None. |
| `apps/desktop/src/lib/utils.ts` | `src/ui/utils.ts` | None. |
| `apps/desktop/src/components/content/Markdown.tsx` | `src/ui/Markdown.tsx` | Remove the Mermaid branch. Keep `rehype-sanitize` and `highlight.js`. Links: copy the address to the clipboard and show a toast instead of calling `openLink`. |
| `apps/desktop/src/stores/toasts.ts` | `src/stores/toasts.ts` | None. Add a small toast list component if the old one lived in `App.tsx`. |
| `apps/desktop/src/features/conversations/TimelineItems.tsx` | `src/ui/chat/TimelineItems.tsx` | Remove attachment, generated-media, fork and edit actions. Clipboard goes through `src/platform`. |
| `apps/desktop/src/features/conversations/ConversationView.tsx` | `src/ui/chat/ConversationView.tsx` | Remove tabs and `SessionActions`. |
| `apps/desktop/src/features/conversations/Composer.tsx` | `src/ui/chat/Composer.tsx` | Keep text box, Send, Stop. Remove steer/follow-up modes, attachments, slash commands, model picker. |
| `apps/desktop/src/features/conversations/ApprovalPanel.tsx` | `src/ui/chat/ApprovalPanel.tsx` | Keep `approve`, `approve-tool`, `reject`. Remove `approve-balanced` and `approve-autonomous`. |
| `apps/desktop/src/features/conversations/ElicitationCard.tsx` + `components/content/SchemaForm.tsx` | `src/ui/chat/` | `ElicitationCard` uses `lib/links.ts` (`openLink`): replace with the copy-to-clipboard behaviour. |
| `apps/desktop/src/features/conversations/SessionSidebar.tsx` | `src/ui/chat/SessionList.tsx` | Keep list, select, rename, delete. Remove export, favourites, tags, search. Filter to the open folder. |
| `apps/desktop/src/stores/conversations.ts` | `src/stores/conversations.ts` | Keep `refreshSessions`, `select`, `createSession`, `loadHistory`, `send` (run mode only), `cancel`, `approve`, `answerElicitation`, `rename`, `remove`, `visibleItems`. Remove tabs, fork, append, editAndBranch, clear, regenerateTitle, steer, follow-up. |

## Replacements for modules that are not ported

| Old import | Used by | Replace with |
|---|---|---|
| `app/services.ts` → `platform()` | TimelineItems, Composer, SessionSidebar | Functions from `src/platform/` (`clipboard.ts`, `dialogs.ts`). Remove calls that belong to removed features (export, attachments). |
| `lib/links.ts` → `openLink` | Markdown, ElicitationCard | Copy the address to the clipboard + toast. |
| `stores/runtime.ts` → `useRuntime` | SessionSidebar, Composer, conversations store | The new `src/stores/runtime.ts` (roadmap milestone 5): `api`, `agents`, `state`. |
| `stores/settings.ts` → `useSettings` | SessionSidebar, Composer, conversations store | The new `src/stores/settings.ts`. `settings.lastAgentId` no longer exists: `send()` takes the chat's agent from `chats.json` (`src/runtime/chats.ts`). |
| `lib/agents.ts` | conversations store (`regenerateTitle`) | Removed with `regenerateTitle`. |
| `useAgentConfig.ts`, `controller/attachments.ts`, `controller/commands.ts` | Composer | Removed with attachments, slash commands and the model picker. |
| `SessionActions.tsx`, `Inspector.tsx` | ConversationView, App | Not ported. |

## API client (`src/client/api.ts`)

The old client calls `platform.request()` and `platform.stream()` and passes `endpoint` and
`bearerToken` on every call. Keep the public methods and their route logic; replace the transport
plumbing.

1. Create `src/client/transport.ts` containing the types `HttpMethod`, `HttpResponse`, `HttpStream`,
   `StreamEnd`, `PlatformError`, `PlatformErrorCode` copied from
   `OLD/packages/platform-contract/src/index.ts`, and:

   ```ts
   export interface Endpoint { baseUrl: string; token: string }   // http://127.0.0.1:<port>, helper token
   export interface Transport {
     request(req: HttpRequest): Promise<HttpResponse>;
     stream(req: HttpRequest): Promise<HttpStream>;
   }
   export function fetchTransport(endpoint: Endpoint): Transport
   ```

   `HttpRequest` keeps `method`, `path`, `headers`, `body`, `timeoutMs`, `maxBytes`, `signal`
   (drop `endpoint`, `bearerToken`, `connectTimeoutMs`).
2. `fetchTransport.request`: `fetch(baseUrl + path)` with `Authorization: Bearer <token>`, an
   `AbortController` that fires on `timeoutMs` or on `req.signal`, read the body fully, enforce
   `maxBytes`. Map failures: aborted by signal → `PlatformError('cancelled')`; timeout →
   `'timeout'`; network error → `'connect_failed'`.
3. `fetchTransport.stream`: same request without a timeout. Return `status`, `headers`, a `body`
   async iterable reading `response.body.getReader()`, `cancel()` that aborts the controller, and
   `done` resolving to `{kind:'eof'}`, `{kind:'cancelled'}` or `{kind:'transport-error', ...}`.
   Every exit path must settle `done`; the old transport had a bug where cancelling before the
   response headers arrived left a promise pending forever.
4. In `api.ts`: the constructor becomes `constructor(transport: Transport, opts?: { timeoutMs?: number })`.
   Delete `ApiTarget` and remove `endpoint`/`bearerToken` from the private `call()` and
   `openStream()` (the transport already knows both).
5. Remove methods DAD does not call. Keep: `health`, `listAgents`, `listSessions`,
   `getSession`, `getStatus`, `createSession`, `deleteSession`, `updateTitle`, `toggleToolsApproved`,
   `resume`, `respondElicitation`, `run`.

This code must run unchanged in the webview and in Node 22.22+ (tests; `package.json` engines).

## Turn controller (`src/client/turn.ts`)

Fix the two cancel defects while porting:

- Create an `AbortController` at the top of `start()`, before `api.run(...)`, and pass its signal.
- `cancel()` must work while the turn is still starting: if there is no handle yet, set
  `cancelRequested` and abort the controller. `start()` then resolves (it does not throw); the
  state goes `cancelling` → `reconcile()` (asks the server whether a run is still streaming) →
  `cancelled`. It must not end in `failed`.
- `active` must be true from the moment `start()` is called until the turn has ended.

Add tests for: cancel before the stream opens, cancel during streaming, normal completion.

## Do not port

- `OLD/apps/desktop/libexec/*`, `OLD/packages/platform-neutralino/src/{http,process,codec}.ts`
  (shell + curl + awk transport; replaced by the helper).
- `OLD/packages/agent-client/src/runtime/updates.ts` and the channel/rollback parts of
  `installer.ts` (the runtime is pinned per app release).
- The serve-flag parsing and remote-runtime code in `runtime/supervisor.ts`.
- `cli/`, `config/`, `capabilities/`, `diagnostics/`, `evals/`, `library/`, `servers/`, `schemas/`.
- Every UI feature folder except `conversations`.
- `contracts/`, `docs/evidence/`, `scripts/` of the old project.

## Worth reading before writing new code

- `OLD/packages/agent-client/src/runtime/supervisor.ts` lines 440–570: start-up sequence and the
  state machine names (`stopped`, `starting`, `running`, `stopping`, `failed`).
- `OLD/packages/agent-client/src/starter/index.ts`: validation of provider input (URL, model name,
  key characters). Reuse the checks in the provider setup screen.
- `OLD/docs/adr/0002-native-transport.md`: why the webview cannot call the API and what Neutralino
  does to process output.
