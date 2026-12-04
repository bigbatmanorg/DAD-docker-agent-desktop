// The Canvases screen's data (roadmap 0.8 milestone 20): the canvases of both layers, their files,
// and what the screen shows. Files are read through `dad-bridge canvas-read` (no `..`, no symbolic
// link); folders are listed with the platform's file system. `listCanvases` takes its I/O as an
// argument so that it runs in plain Node in tests.
import { create } from 'zustand';
import { CANVAS_MAIN, isCanvasName, parseCanvasFront, type CanvasLayer } from '../runtime/canvases.ts';
import { join } from '../platform/paths.ts';

export interface CanvasInfo {
  layer: CanvasLayer;
  name: string;
  /** The canvas folder. */
  dir: string;
  title: string;
  description: string;
  kind: 'document' | 'app';
  fields: Record<string, string>;
  /** Newest modification time of its files (ms). */
  modified: number;
  /** File paths inside the canvas, with "/". */
  files: string[];
}

export interface CanvasIo {
  list(dir: string): Promise<{ name: string; isFile: boolean; isDirectory: boolean }[]>;
  modifiedAt(path: string): Promise<number>;
  /** A text file of a canvas (dir = canvas folder, path with "/"). */
  readText(dir: string, path: string): Promise<string>;
}

export const MAX_CANVAS_FILES = 500;

/** Every file of a canvas (no hidden names, no temporary files of the tools), with the newest time. */
export async function canvasFiles(io: CanvasIo, dir: string): Promise<{ files: string[]; modified: number }> {
  const files: string[] = [];
  let modified = 0;
  const walk = async (rel: string, depth: number) => {
    if (depth > 8 || files.length >= MAX_CANVAS_FILES) return;
    const entries = await io.list(rel ? join(dir, rel) : dir).catch(() => []);
    for (const e of entries) {
      if (e.name.startsWith('.') || files.length >= MAX_CANVAS_FILES) continue;
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory) await walk(p, depth + 1);
      else if (e.isFile) {
        files.push(p);
        modified = Math.max(modified, await io.modifiedAt(join(dir, ...p.split('/'))).catch(() => 0));
      }
    }
  };
  await walk('', 0);
  return { files: files.sort(), modified };
}

/** The canvases of one layer folder, newest first. A folder without a valid name is skipped. */
export async function listCanvases(io: CanvasIo, layer: CanvasLayer, layerDir: string): Promise<CanvasInfo[]> {
  const entries = await io.list(layerDir).catch(() => []);
  const out: CanvasInfo[] = [];
  for (const e of entries) {
    if (!e.isDirectory || !isCanvasName(e.name)) continue;
    const dir = join(layerDir, e.name);
    const { files, modified } = await canvasFiles(io, dir);
    const front = files.includes(CANVAS_MAIN) ? parseCanvasFront(await io.readText(dir, CANVAS_MAIN).catch(() => '')) : parseCanvasFront('');
    out.push({ layer, name: e.name, dir, title: front.title || e.name, description: front.description, kind: front.kind, fields: front.fields, modified, files });
  }
  return out.sort((a, b) => b.modified - a.modified || a.name.localeCompare(b.name));
}

/** What the screen shows: a canvas and one of its documents, with back and forward. */
/** layer null: a link without a layer; the screen opens the canvas of that name (this folder's first). */
export interface CanvasPlace { layer: CanvasLayer | null; name: string; path: string; anchor: string | null }

interface CanvasView {
  place: CanvasPlace | null;
  back: CanvasPlace[];
  forward: CanvasPlace[];
  /** Opens a place; `fresh` starts a new history (a canvas picked from the list). */
  go(place: CanvasPlace, fresh?: boolean): void;
  goBack(): void;
  goForward(): void;
  close(): void;
}

export const useCanvasView = create<CanvasView>((set, get) => ({
  place: null,
  back: [],
  forward: [],
  go: (place, fresh = false) => {
    const cur = get().place;
    if (fresh || !cur) return set({ place, back: [], forward: [] });
    if (cur.layer === place.layer && cur.name === place.name && cur.path === place.path && cur.anchor === place.anchor) return;
    set({ place, back: [...get().back, cur], forward: [] });
  },
  goBack: () => {
    const { back, place, forward } = get();
    if (!back.length || !place) return;
    set({ place: back[back.length - 1]!, back: back.slice(0, -1), forward: [place, ...forward] });
  },
  goForward: () => {
    const { back, place, forward } = get();
    if (!forward.length || !place) return;
    set({ place: forward[0]!, back: [...back, place], forward: forward.slice(1) });
  },
  close: () => set({ place: null, back: [], forward: [] }),
}));
