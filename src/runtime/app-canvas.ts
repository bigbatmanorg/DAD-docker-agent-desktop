// App canvas (roadmap 0.8 milestone 21, architecture section 5 "App canvas"): a canvas with
// `kind: app` whose `app.openui` reads and changes data through DAD's own tools. This module is
// pure: the tool list of the frontmatter, which tools a program reads with and which it changes
// with, the hash a grant is bound to, the grants file, and the tool provider handed to OpenUI's
// <Renderer> (a function map: OpenUI 1.2.0 calls `map[name](args)`; an unlisted name fails as
// `tool-not-found`).
import type { ASTNode, ParseResult } from '@openuidev/lang-core';

export const APP_FILE = 'app.openui';
/** The one built-in tool an app may list next to the user's script tools (bridge/canvascall.go). */
export const SEARCH_TOOL = 'web/web_search';
const TOOL = /^[a-z][a-z0-9-]{0,31}\/[a-z][a-z0-9_]{0,47}$/;
/** Queries refresh at most this often (a shorter interval in the program waits). */
export const MIN_REFRESH_MS = 10_000;

/** `tools: [text/word_count, web/web_search]` from the frontmatter; bad entries are reported. */
export function parseToolList(raw: string | undefined): { tools: string[]; problems: string[] } {
  const tools: string[] = [];
  const problems: string[] = [];
  const s = (raw ?? '').trim();
  if (!s) return { tools, problems };
  const inner = s.startsWith('[') && s.endsWith(']') ? s.slice(1, -1) : s;
  for (const part of inner.split(',')) {
    const t = part.trim().replace(/^(["'])(.*)\1$/, '$2');
    if (!t) continue;
    if (!TOOL.test(t)) problems.push(`"${t}" is not a tool: write canvas/<name> for the canvas's own tools/<name>.py, <group>/<tool> of a script tool, or ${SEARCH_TOOL}`);
    else if (!tools.includes(t)) tools.push(t);
  }
  return { tools, problems };
}

const literal = (n: ASTNode | null): string | null => (n && n.k === 'Str' ? n.v : null);

/**
 * The tools a program calls: `reads` only from Query statements, `changes` from any Mutation (a tool
 * used by both is a changing tool, so its queries ask too). Problems: a tool name that is not a
 * string literal, and a tool the canvas does not list.
 */
export function appToolUse(parsed: ParseResult, listed: string[]): { reads: string[]; changes: string[]; problems: string[] } {
  const problems: string[] = [];
  const reads = new Set<string>();
  const changes = new Set<string>();
  const take = (id: string, ast: ASTNode | null, into: Set<string>) => {
    const name = literal(ast);
    if (name === null) return problems.push(`${id}: the tool name must be written as a string`);
    if (!listed.includes(name)) problems.push(`${id}: "${name}" is not in this canvas's tools list`);
    into.add(name);
  };
  for (const q of parsed.queryStatements) take(q.statementId, q.toolAST, reads);
  for (const m of parsed.mutationStatements) take(m.statementId, m.toolAST, changes);
  for (const c of changes) reads.delete(c);
  return { reads: [...reads].sort(), changes: [...changes].sort(), problems };
}

/** What keeps a parsed program from showing: no root, and the parser's prop errors. */
export function sourceProblems(parsed: ParseResult): string[] {
  return [
    ...(parsed.root ? [] : [`${APP_FILE} has no root = Stack(...) that DAD can show`]),
    ...parsed.meta.errors.map((e) => `${e.component ?? ''} ${e.message}`.trim()),
  ];
}

/** CANVAS.md of an app saved from a chat block ("Save as canvas"): no tools until the user lists some. */
export function savedAppMain(title: string): string {
  const t = title.replace(/[\r\n]+/g, ' ').trim();
  return `---\ntitle: ${JSON.stringify(t)}\ndescription: Saved from a chat\nkind: app\ntools: []\n---\n# ${t}\n\nSaved from a chat. To let it fetch live data, ask an agent to add tools to it.\n`;
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** SHA-256 of a text, hex. */
export async function sha256(text: string | Uint8Array): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', typeof text === 'string' ? new TextEncoder().encode(text) : new Uint8Array(text)));
}

/**
 * What a grant is bound to: the tool list, the program and (milestone 25) the text of the canvas's
 * own scripts, `tools/<name>.py` by name. A change to any asks again. Without scripts the hash is
 * the one of 0.8.0, so earlier grants hold.
 */
export const appHash = (tools: string[], source: string, scripts: Record<string, string> = {}): Promise<string> => {
  const names = Object.keys(scripts).sort();
  return sha256(JSON.stringify(names.length ? [[...tools].sort(), source, names.map((n) => [n, scripts[n]])] : [[...tools].sort(), source]));
};

/** The group of a canvas's own tools: `canvas/<name>` runs `<canvas>/tools/<name>.py` (milestone 25). */
export const CANVAS_TOOL_GROUP = 'canvas';
/** The names of the canvas's own tools in a tool list. */
export const canvasToolNames = (tools: string[]): string[] => tools.filter((t) => t.startsWith(`${CANVAS_TOOL_GROUP}/`)).map((t) => t.slice(CANVAS_TOOL_GROUP.length + 1));

export interface CanvasGrant {
  hash: string;
  tools: string[];
  /** Mutations run without asking. */
  allowChanges: boolean;
  at: string;
}
/** DAD_HOME/canvas-grants.json: canvas folder → grant. */
export type CanvasGrants = Record<string, CanvasGrant>;

export function parseGrants(text: string): CanvasGrants {
  try {
    const v = JSON.parse(text) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: CanvasGrants = {};
    for (const [k, g] of Object.entries(v as Record<string, Partial<CanvasGrant>>)) {
      if (g && typeof g.hash === 'string' && Array.isArray(g.tools)) out[k] = { hash: g.hash, tools: g.tools.filter((t) => typeof t === 'string'), allowChanges: g.allowChanges === true, at: String(g.at ?? '') };
    }
    return out;
  } catch {
    return {};
  }
}

/** The grant that still holds for this canvas folder and hash, or null. */
export const grantFor = (grants: CanvasGrants, dir: string, hash: string): CanvasGrant | null => (grants[dir]?.hash === hash ? grants[dir]! : null);

/** The output of a tool: JSON when it is JSON, the text otherwise. */
export function toolResult(text: string): unknown {
  const t = text.trim();
  if (t.startsWith('{') || t.startsWith('[')) {
    try {
      return JSON.parse(t) as unknown;
    } catch {
      /* text */
    }
  }
  return text;
}

export interface AppProviderDeps {
  tools: string[];
  /** Tools of Mutation statements: each call asks unless `allowChanges`. */
  changes: string[];
  allowChanges: boolean;
  call(tool: string, args: Record<string, unknown>): Promise<string>;
  /** Asks the user to run one changing call; false: refused. */
  ask(tool: string, args: Record<string, unknown>): Promise<boolean>;
  now(): number;
  /** Resolves when the app may fetch: after `ms`, and once it is visible. */
  wait(ms: number): Promise<void>;
}

/**
 * The function map for <Renderer toolProvider>. Reading calls of one tool with the same arguments
 * start at most every 10 s (OpenUI skips its interval ticks while a call is in flight, so a shorter
 * refresh becomes 10 s); changing calls ask first, and after one the next reads start at once.
 */
export function appToolProvider(d: AppProviderDeps): Record<string, (args: Record<string, unknown>) => Promise<unknown>> {
  const last = new Map<string, number>();
  const map: Record<string, (args: Record<string, unknown>) => Promise<unknown>> = {};
  for (const tool of d.tools) {
    map[tool] = async (args) => {
      const a = args ?? {};
      if (d.changes.includes(tool)) {
        if (!d.allowChanges && !(await d.ask(tool, a))) throw new Error('You did not allow this change.');
        const out = toolResult(await d.call(tool, a));
        last.clear(); // the data changed: the next reads (an @Run after the change) need not wait
        return out;
      } else {
        const key = `${tool} ${JSON.stringify(a)}`;
        const prev = last.get(key);
        const due = prev === undefined ? 0 : prev + MIN_REFRESH_MS - d.now();
        await d.wait(Math.max(0, due));
        last.set(key, d.now());
      }
      return toolResult(await d.call(tool, a));
    };
  }
  return map;
}
