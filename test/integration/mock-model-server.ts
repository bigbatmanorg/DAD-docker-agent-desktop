// Ported from packages/test-fixtures/src/mock-model-server.ts (old project, MIT).
// DEV/CI ONLY. A deterministic OpenAI-compatible /v1/chat/completions server
// used as the model backend for real docker-agent integration tests (spec 06
// §3: "local mock model endpoint implementing verified provider contract").
// docker-agent talks to it through a `providers:` entry with `base_url`
// (api_type openai_chatcompletions). It is never shipped in the desktop app.
//
// Scenario selection: the LAST user message is matched against `[[scenario]]`
// markers; tool results after a scripted tool call continue the same script.

import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface MockToolCall {
  name: string;
  args: Record<string, unknown>;
}

export type MockStep =
  | { kind: 'text'; chunks: string[]; delayMs?: number; reasoning?: string[] }
  | { kind: 'tools'; calls: MockToolCall[]; preText?: string; /** Pause before the calls are sent. */ delayMs?: number; reasoning?: string[] };

export interface MockScenario {
  /** Steps keyed by number of tool-result rounds already seen in this turn (0 = first response). */
  steps: MockStep[];
}

function bigOutput(bytes: number): MockScenario {
  const cmd = process.platform === 'win32'
    ? `[Console]::Out.Write('x' * ${bytes})`
    : `head -c ${bytes} /dev/zero | tr '\\0' x`;
  return { steps: [{ kind: 'tools', calls: [{ name: 'shell', args: { cmd } }] }, { kind: 'text', chunks: ['Big ', 'done.'] }] };
}

/**
 * A long autonomous turn (roadmap 0.5 milestone 13, compact activity view): reasoning, eight
 * reads, a search, a listing, text, an edit, a write, two shell commands (the second fails), a
 * parallel batch of three, an unknown tool, a delegation to "helper" (which reads two files) and
 * a final answer. The files f1.txt … f8.txt are expected in the chat folder.
 */
function activityScenario(): MockScenario {
  const read = (n: number): MockStep => ({ kind: 'tools', delayMs: 120, calls: [{ name: 'read_file', args: { path: `f${n}.txt` } }] });
  return {
    steps: [
      { kind: 'tools', reasoning: ['Let me ', 'look at ', 'the files ', 'first.'], delayMs: 120, calls: [{ name: 'read_file', args: { path: 'f1.txt' } }] },
      ...[2, 3, 4, 5, 6, 7, 8].map(read),
      { kind: 'tools', delayMs: 120, calls: [{ name: 'search_files_content', args: { path: '.', query: 'line' } }] },
      { kind: 'tools', delayMs: 120, calls: [{ name: 'list_directory', args: { path: '.' } }] },
      { kind: 'tools', preText: 'I read the files; now I change one. ', reasoning: ['The first ', 'file needs ', 'an edit.'], delayMs: 120, calls: [{ name: 'edit_file', args: { path: 'f1.txt', edits: [{ oldText: 'line 1', newText: 'LINE 1' }] } }] },
      { kind: 'tools', delayMs: 120, calls: [{ name: 'write_file', args: { path: 'summary.txt', content: 'eight files read\n' } }] },
      { kind: 'tools', delayMs: 120, calls: [{ name: 'shell', args: { cmd: 'echo checked' } }] },
      { kind: 'tools', delayMs: 120, calls: [{ name: 'shell', args: { cmd: 'exit 3' } }] },
      { kind: 'tools', preText: 'One command failed; I look again in parallel. ', delayMs: 120, calls: [
        { name: 'read_file', args: { path: 'f2.txt' } },
        { name: 'search_files_content', args: { path: '.', query: 'LINE' } },
        { name: 'list_directory', args: { path: '.' } },
      ] },
      { kind: 'tools', delayMs: 120, calls: [{ name: 'no_such_tool', args: { x: 1 } }] },
      { kind: 'tools', delayMs: 120, calls: [{ name: 'transfer_task', args: { agent: 'helper', task: '[[subread]] read f3 and f4', expected_output: 'what they say' } }] },
      { kind: 'text', reasoning: ['Everything ', 'is done.'], chunks: ['All ', 'done: ', 'eight files read, ', 'one edited, ', 'a summary written.'], delayMs: 40 },
    ],
  };
}

export const DEFAULT_SCENARIOS: Record<string, MockScenario> = {
  activity: activityScenario(),
  // The helper's part of [[activity]]: two reads, then its answer.
  subread: {
    steps: [
      { kind: 'tools', delayMs: 120, calls: [{ name: 'read_file', args: { path: 'f3.txt' } }] },
      { kind: 'tools', delayMs: 120, calls: [{ name: 'read_file', args: { path: 'f4.txt' } }] },
      { kind: 'text', chunks: ['f3 and f4 ', 'have one line each.'] },
    ],
  },
  // Incremental streaming with multibyte content.
  hello: { steps: [{ kind: 'text', reasoning: ['Thinking ', 'about ', 'it.'], chunks: ['Hello', ', ', 'naïve ', 'wörld ', '🚀', '!'], delayMs: 40 }] },
  // A write_file call that needs approval, then a final answer.
  write: {
    steps: [
      { kind: 'tools', calls: [{ name: 'write_file', args: { path: 'approved.txt', content: 'written after approval' } }] },
      { kind: 'text', chunks: ['File ', 'written.'] },
    ],
  },
  // The user_prompt tool triggers an elicitation request.
  ask: {
    steps: [
      { kind: 'tools', calls: [{ name: 'user_prompt', args: { message: 'What is your favourite colour?', title: 'Colour', schema: { type: 'object', properties: { colour: { type: 'string', enum: ['red', 'green', 'blue'] } }, required: ['colour'] } } }] },
      { kind: 'text', chunks: ['Thanks ', 'for answering.'] },
    ],
  },
  // A slow stream (cancellation target): 200 chunks, 100 ms apart.
  slow: { steps: [{ kind: 'text', chunks: Array.from({ length: 200 }, (_, i) => `tick${i} `), delayMs: 100 }] },
  // A short slow stream (3 s): target for steering and follow-up messages.
  slow3: { steps: [{ kind: 'text', chunks: Array.from({ length: 30 }, (_, i) => `t${i} `), delayMs: 100 }] },
  // A call of the MCP fixture's write_note (destructive: needs approval), then a final answer.
  mcpnote: {
    steps: [
      { kind: 'tools', calls: [{ name: 'fixture_write_note', args: { note: 'from DAD' } }] },
      { kind: 'text', chunks: ['Note ', 'stored.'] },
    ],
  },
  // docker-agent's read_skill of the skill the skills integration test creates.
  readskill: {
    steps: [
      { kind: 'tools', calls: [{ name: 'read_skill', args: { name: 'it-notes' } }] },
      { kind: 'text', chunks: ['Skill ', 'read.'] },
    ],
  },
  // A read-only tool call (read_file is annotated read-only).
  read: {
    steps: [
      { kind: 'tools', calls: [{ name: 'read_file', args: { path: 'notes.txt' } }] },
      { kind: 'text', chunks: ['Read ', 'done.'] },
    ],
  },
  // Shell command needing approval; the command works in sh, cmd and PowerShell.
  shell: {
    steps: [
      { kind: 'tools', calls: [{ name: 'shell', args: { cmd: 'echo shell-ran > shell-marker.txt' } }] },
      { kind: 'text', chunks: ['Shell ', 'done.'] },
    ],
  },
  // Long-running shell command (stop test): a foreground sleep, plus on Linux a background job
  // in its own session (outside the process group docker-agent stops).
  sleeper: {
    steps: [
      {
        kind: 'tools',
        calls: [{
          name: 'shell',
          args: { cmd: process.platform === 'win32' ? 'Start-Sleep -Seconds 3011' : 'setsid sleep 3021 & sleep 3011' },
        }],
      },
      { kind: 'text', chunks: ['Slept.'] },
    ],
  },
  // Large tool output (memory checks): a shell command printing about 2 MB or 20 MB.
  big: bigOutput(2_000_000),
  big20: bigOutput(20_000_000),
  // A Markdown link in the reply (link checks).
  link: { steps: [{ kind: 'text', chunks: ['See ', '[the example page](https://example.com/dad-link-check) ', 'for details.'] }] },
  // Delegation to a sub-agent named "helper".
  delegate: {
    steps: [
      { kind: 'tools', calls: [{ name: 'transfer_task', args: { agent: 'helper', task: '[[hello]] say hello', expected_output: 'a greeting' } }] },
      { kind: 'text', chunks: ['Delegation ', 'complete.'] },
    ],
  },
  // Memory toolset (0.5 milestone 4): store, recall, many stores at once, delete.
  memory: {
    steps: [
      { kind: 'tools', calls: [{ name: 'add_memory', args: { memory: 'favourite editor is Helix', category: 'preference' } }] },
      { kind: 'text', chunks: ['Noted.'] },
    ],
  },
  recall: {
    steps: [
      { kind: 'tools', calls: [{ name: 'search_memories', args: { query: 'editor' } }] },
      { kind: 'text', chunks: ['Recalled.'] },
    ],
  },
  memmany: {
    steps: [
      { kind: 'tools', calls: Array.from({ length: 5 }, (_, i) => ({ name: 'add_memory', args: { memory: `parallel fact ${i}`, category: 'fact' } })) },
      { kind: 'text', chunks: ['Stored five.'] },
    ],
  },
  forget: {
    steps: [
      { kind: 'tools', calls: [{ name: 'delete_memory', args: { id: 'no-such-id' } }] },
      { kind: 'text', chunks: ['Forgotten.'] },
    ],
  },
  // Todo toolset (0.5 milestone 5): create a list, start one item, finish it, with slow text in
  // between so a GUI check can watch the list change during the turn.
  todo: {
    steps: [
      { kind: 'tools', calls: [{ name: 'create_todos', args: { descriptions: ['Read the code', 'Write the fix', 'Run the tests'] } }] },
      { kind: 'tools', preText: 'Starting. ', delayMs: 1500, calls: [{ name: 'update_todos', args: { updates: [{ id: 'todo_1', status: 'in-progress' }] } }] },
      { kind: 'tools', delayMs: 1500, calls: [{ name: 'update_todos', args: { updates: [{ id: 'todo_1', status: 'completed' }, { id: 'todo_2', status: 'in-progress' }, { id: 'todo_9', status: 'completed' }] } }] },
      { kind: 'text', chunks: Array.from({ length: 20 }, (_, i) => `step${i} `), delayMs: 150 },
    ],
  },
  // Unknown ids only: update_todos fails with not_found and changes nothing.
  todobad: {
    steps: [
      { kind: 'tools', calls: [{ name: 'update_todos', args: { updates: [{ id: 'todo_42', status: 'completed' }] } }] },
      { kind: 'text', chunks: ['Nothing to update.'] },
    ],
  },
  // Long stream: 1000 small deltas at 10 ms.
  flood: { steps: [{ kind: 'text', chunks: Array.from({ length: 1000 }, (_, i) => `w${i} `), delayMs: 10 }] },
  // Longer stream: 5000 small deltas at 2 ms.
  flood5k: { steps: [{ kind: 'text', chunks: Array.from({ length: 5000 }, (_, i) => `w${i} `), delayMs: 2 }] },
  // Markup that must not execute: rendered as text or removed by the sanitizer.
  xss: {
    steps: [{ kind: 'text', chunks: ['Before <script>window.__dadXss = 1</script> ', 'and <img src=x onerror="window.__dadXss = 2"> ', '[link](javascript:window.__dadXss=3) after.'] }],
  },
};

interface ChatMessage {
  role: string;
  content?: unknown;
  tool_calls?: unknown[];
}

export interface MockModelServer {
  url: string;
  port: number;
  requests: { path: string; body: unknown; authorization?: string }[];
  close(): Promise<void>;
}

function lastUserText(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === 'user') return typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
  }
  return '';
}

/** Number of tool-result messages after the last user message. */
function toolRounds(messages: ChatMessage[]): number {
  let rounds = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === 'user') break;
    if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) rounds++;
  }
  return rounds;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The models GET /v1/models lists (roadmap 0.5 milestone 1). */
export const MOCK_MODELS = ['mock-model', 'mock-model-2'];

export async function startMockModelServer(opts: { scenarios?: Record<string, MockScenario>; port?: number; models?: string[]; requireKey?: string } = {}): Promise<MockModelServer> {
  const scenarios = { ...DEFAULT_SCENARIOS, ...(opts.scenarios ?? {}) };
  const requests: { path: string; body: unknown; authorization?: string }[] = [];
  let callSeq = 0;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      void (async () => {
        const url = req.url ?? '';
        let body: { model?: string; messages?: ChatMessage[]; stream?: boolean } = {};
        try {
          body = raw ? JSON.parse(raw) : {};
        } catch {
          res.writeHead(400).end('bad json');
          return;
        }
        requests.push({ path: url, body, ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}) });
        // With requireKey every request must carry it (key checks of list-models and the runtime).
        if (opts.requireKey && req.headers.authorization !== `Bearer ${opts.requireKey}`) {
          res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"missing or wrong key"}');
          return;
        }
        if (req.method === 'GET' && url.endsWith('/models')) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ object: 'list', data: (opts.models ?? MOCK_MODELS).map((id) => ({ id, object: 'model', owned_by: 'dad-tests' })) }));
          return;
        }
        if (!url.endsWith('/chat/completions')) {
          res.writeHead(404).end('not found');
          return;
        }
        // A model that is always rate limited (fallback checks, 0.5 milestone 8): 429 is not retried,
        // docker-agent goes to the agent's next fallback model at once.
        if (body.model === 'rate-limited') {
          res.writeHead(429, { 'content-type': 'application/json' }).end('{"error":{"message":"rate limited (mock)","type":"rate_limit"}}');
          return;
        }
        const messages = body.messages ?? [];
        const text = lastUserText(messages);
        // The last marker wins: after a cancelled turn docker-agent merges consecutive user messages.
        // A sub-agent gets its task in the system prompt and "Please proceed." as the user message.
        const systemText = messages.filter((m) => m.role === 'system').map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');
        const name = [...text.matchAll(/\[\[(\w+)\]\]/g)].pop()?.[1] ?? [...systemText.matchAll(/\[\[(\w+)\]\]/g)].pop()?.[1];
        // The runtime's title generator (pkg/sessiontitle) sends the user text too; answer it with plain text.
        const isTitle = messages.some((m) => m.role === 'system' && typeof m.content === 'string' && /generates concise, descriptive titles/.test(m.content));
        const scenario: MockScenario = isTitle
          ? { steps: [{ kind: 'text', chunks: [`Mock title ${name ?? ''}`.trim()] }] }
          : name && scenarios[name] ? scenarios[name]! : { steps: [{ kind: 'text', chunks: ['OK'] }] };
        const step = scenario.steps[Math.min(toolRounds(messages), scenario.steps.length - 1)]!;
        const id = `chatcmpl-mock-${++callSeq}`;
        const created = Math.floor(Date.now() / 1000);
        const model = body.model ?? 'mock-model';
        const frame = (delta: Record<string, unknown>, finish: string | null = null) =>
          `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        let closed = false;
        res.on('close', () => (closed = true));
        res.write(frame({ role: 'assistant', content: '' }));
        let outTokens = 0;
        if (step.kind === 'text') {
          for (const r of step.reasoning ?? []) {
            if (closed) return;
            res.write(frame({ reasoning_content: r }));
            if (step.delayMs) await sleep(step.delayMs);
          }
          for (const c of step.chunks) {
            if (closed) return;
            res.write(frame({ content: c }));
            outTokens++;
            if (step.delayMs) await sleep(step.delayMs);
          }
          res.write(frame({}, 'stop'));
        } else {
          for (const r of step.reasoning ?? []) res.write(frame({ reasoning_content: r }));
          if (step.preText) res.write(frame({ content: step.preText }));
          if (step.delayMs) await sleep(step.delayMs);
          step.calls.forEach((c, i) => {
            const argText = JSON.stringify(c.args);
            const callId = `call_mock${callSeq}x${i}`;
            res.write(frame({ tool_calls: [{ index: i, id: callId, type: 'function', function: { name: c.name, arguments: '' } }] }));
            // Split arguments to exercise partial_tool_call events.
            const mid = Math.floor(argText.length / 2);
            res.write(frame({ tool_calls: [{ index: i, function: { arguments: argText.slice(0, mid) } }] }));
            res.write(frame({ tool_calls: [{ index: i, function: { arguments: argText.slice(mid) } }] }));
            outTokens += 5;
          });
          res.write(frame({}, 'tool_calls'));
        }
        res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [], usage: { prompt_tokens: 100 + messages.length, completion_tokens: outTokens, total_tokens: 100 + messages.length + outTokens } })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
      })();
    });
  });
  await new Promise<void>((r) => server.listen(opts.port ?? 0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    port,
    requests,
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}
