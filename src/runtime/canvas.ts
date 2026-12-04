// Canvas (roadmap 0.8 milestone 20): folders of Markdown documents with a main page CANVAS.md,
// global in DAD_HOME/canvas/<name>/ and per folder in <folder>/.dad/canvas/<name>/. This module
// is pure: names, frontmatter, link resolution inside a canvas, `canvas:` links and the runtime
// environment of `dad-mcp canvas-tools` (bridge/canvastools.go, which applies the same rules).
import { join } from '../platform/paths.ts';

export type CanvasLayer = 'global' | 'project';
export const CANVAS_MAIN = 'CANVAS.md';
export const CANVAS_NAME = /^[a-z0-9][a-z0-9-]*$/;
export const isCanvasName = (s: string): boolean => s.length <= 64 && CANVAS_NAME.test(s);

export const globalCanvasDir = (home: string): string => join(home, 'canvas');

/**
 * Deny rules of the built-in agent files (roadmap milestone 25, GUI findings F3 and F4): the file
 * tools may not write into a canvas folder (`.dad/canvas/` of a project, and of the default
 * DAD_HOME), and shell commands may not touch one, so a model that tries gets an error and uses
 * write_canvas_file (asks with the diff) and check_canvas (runs the script). docker-agent's glob:
 * case-insensitive, `*` and `?` also match path separators and line breaks. `app.openui` is a
 * canvas-only file, refused under any path (finding F8: a model edited "global/<name>/app.openui").
 */
export const CANVAS_FILE_DENY = [
  'write_file:path=*.dad?canvas?*', 'edit_file:path=*.dad?canvas?*', 'shell:cmd=*.dad?canvas?*',
  'write_file:path=*app.openui', 'edit_file:path=*app.openui',
] as const;
export const projectCanvasDir = (folder: string): string => join(folder, '.dad', 'canvas');

/**
 * DAD_CANVAS_DIRS for a runtime start: the global folder always; the folder's own only while its
 * project agents are allowed (the same trust, review S2).
 */
export function canvasEnv(home: string, folder: string, projectAgents: 'allow' | 'deny' | null): Record<string, string> {
  return { DAD_CANVAS_DIRS: JSON.stringify({ global: globalCanvasDir(home), project: projectAgents === 'allow' ? projectCanvasDir(folder) : '' }) };
}

export interface CanvasFront {
  title: string;
  description: string;
  kind: 'document' | 'app';
  /** Every key of the frontmatter as written (unknown keys kept). */
  fields: Record<string, string>;
  /** The document without its frontmatter. */
  body: string;
}

/** Reads `---` frontmatter of simple `key: value` lines; anything else is body. */
export function parseCanvasFront(text: string): CanvasFront {
  const t = text.replace(/^﻿/, '');
  const fields: Record<string, string> = {};
  let body = t;
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(t);
  if (m) {
    for (const line of m[1]!.split(/\r?\n/)) {
      const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
      if (kv) fields[kv[1]!] = kv[2]!.trim().replace(/^(["'])(.*)\1$/, '$2');
    }
    body = t.slice(m[0].length);
  }
  return { title: fields.title ?? '', description: fields.description ?? '', kind: fields.kind === 'app' ? 'app' : 'document', fields, body };
}

/** Joins a relative path to a folder inside a canvas ('' is the canvas root); null when it leaves it. */
export function canvasJoin(dir: string, rel: string): string | null {
  const parts = dir ? dir.split('/') : [];
  for (const seg of rel.replace(/\\/g, '/').split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.join('/');
}

export const canvasDirOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

export type CanvasLink =
  | { kind: 'external'; href: string }
  | { kind: 'anchor'; anchor: string }
  | { kind: 'doc'; path: string; anchor: string | null }
  | { kind: 'file'; path: string }
  | { kind: 'canvas'; layer: CanvasLayer | null; name: string; path: string | null }
  | { kind: 'refused'; reason: string };

/**
 * A `canvas:<layer>/<name>[/<path>]` link, or null. Models also write `canvas:<name>/<doc>` (seen
 * with the dev model): without a layer the canvas is found by name (layer null), and a document
 * path without an extension means its `.md` file.
 */
export function parseCanvasHref(href: string): { layer: CanvasLayer | null; name: string; path: string | null } | null {
  const m = /^canvas:(?:(global|project)\/)?([^/#?]+)(?:\/([^#?]+))?$/.exec(href.trim());
  if (!m || !isCanvasName(m[2]!)) return null;
  let path: string | null = null;
  if (m[3]) {
    let raw: string;
    try {
      raw = decodeURIComponent(m[3]);
    } catch {
      return null;
    }
    path = canvasJoin('', raw);
    if (!path) return null;
    if (!path.split('/').pop()!.includes('.')) path += '.md';
  }
  return { layer: (m[1] as CanvasLayer | undefined) ?? null, name: m[2]!, path };
}

/** What a link in the canvas document at `from` (a path inside the canvas) points to. */
export function resolveCanvasLink(from: string, href: string): CanvasLink {
  const h = href.trim();
  if (/^https?:\/\//i.test(h) || /^mailto:/i.test(h)) return { kind: 'external', href: h };
  if (h.startsWith('canvas:')) {
    const c = parseCanvasHref(h);
    return c ? { kind: 'canvas', ...c } : { kind: 'refused', reason: 'This canvas link is not valid.' };
  }
  if (h.startsWith('#')) return { kind: 'anchor', anchor: decodeSafe(h.slice(1)) };
  if (/^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith('/') || h.startsWith('\\') || h.startsWith('//')) {
    return { kind: 'refused', reason: 'Links in a canvas can only open documents and files of the same canvas, or web pages.' };
  }
  const [rawPath, rawAnchor] = splitOnce(h.replace(/\?[^#]*/, ''), '#');
  const rel = decodeSafe(rawPath);
  const path = canvasJoin(canvasDirOf(from), rel);
  if (path === null) return { kind: 'refused', reason: 'This link leaves the canvas folder.' };
  if (!path) return rawAnchor !== null ? { kind: 'anchor', anchor: decodeSafe(rawAnchor) } : { kind: 'refused', reason: 'This link names no file.' };
  if (/\.md$/i.test(path)) return { kind: 'doc', path, anchor: rawAnchor !== null ? decodeSafe(rawAnchor) : null };
  return { kind: 'file', path };
}

function splitOnce(s: string, sep: string): [string, string | null] {
  const i = s.indexOf(sep);
  return i < 0 ? [s, null] : [s.slice(0, i), s.slice(i + 1)];
}

function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** GitHub-style heading anchor: lower case, spaces to dashes, punctuation removed. */
export function headingSlug(text: string): string {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
}

/** The tree of a canvas's files (paths with "/"), folders first, for the side list. */
export interface CanvasTreeNode { name: string; path: string; children: CanvasTreeNode[] | null }
export function canvasTree(paths: string[]): CanvasTreeNode[] {
  const root: CanvasTreeNode[] = [];
  for (const p of [...paths].sort()) {
    let level = root;
    const segs = p.split('/');
    segs.forEach((seg, i) => {
      const path = segs.slice(0, i + 1).join('/');
      const leaf = i === segs.length - 1;
      let node = level.find((n) => n.name === seg && (n.children === null) === leaf);
      if (!node) {
        node = { name: seg, path, children: leaf ? null : [] };
        level.push(node);
      }
      if (node.children) level = node.children;
    });
  }
  const sort = (ns: CanvasTreeNode[]) => {
    ns.sort((a, b) => (a.children ? 0 : 1) - (b.children ? 0 : 1) || (a.path === CANVAS_MAIN ? -1 : b.path === CANVAS_MAIN ? 1 : a.name.localeCompare(b.name)));
    for (const n of ns) if (n.children) sort(n.children);
  };
  sort(root);
  return root;
}

/** The one line of context a "Change with agent" chat starts with. */
export const canvasChangePrompt = (layer: CanvasLayer, name: string): string =>
  `Change canvas \`${name}\` (${layer === 'global' ? 'global' : 'this folder\'s'} layer): `;
