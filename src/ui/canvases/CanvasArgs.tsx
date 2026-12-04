// The arguments of a canvas tool call (roadmap 0.8 milestone 20), in the approval card and the
// tool's details: canvas, layer and path, and for a write the diff against the file as it is now.
import { useEffect, useMemo, useState } from 'react';
import { diffHunks, lineDiff } from '../../client/line-diff.ts';
import { parseBlock } from '../../client/openui-text.ts';
import { canvasRead } from '../../runtime/agent-ops.ts';
import { sourceProblems } from '../../runtime/app-canvas.ts';
import { globalCanvasDir, isCanvasName, projectCanvasDir } from '../../runtime/canvases.ts';
import { decodeText, TEXT_MAX } from '../../runtime/files.ts';
import { useAgents } from '../../stores/agents.ts';
import { useConversations } from '../../stores/conversations.ts';

export const CANVAS_TOOLS = new Set(['write_canvas_file', 'delete_canvas_file', 'read_canvas_file']);
const MAX_LINES = 400;

/** The file as it is now: null while loading, '' when it does not exist yet. */
function useCurrentText(layer: unknown, name: unknown, path: unknown, enabled: boolean): string | null {
  const app = useAgents((s) => s.app);
  const folder = useConversations((s) => s.selected?.folder ?? null);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled || !app || typeof name !== 'string' || !isCanvasName(name) || typeof path !== 'string') return setText('');
    const base = layer === 'project' ? (folder ? projectCanvasDir(folder) : null) : layer === 'global' ? globalCanvasDir(app.home) : null;
    if (!base) return setText('');
    let live = true;
    void canvasRead(app.bridge, `${base}${base.includes('\\') ? '\\' : '/'}${name}`, path, TEXT_MAX).then(
      (b) => live && setText(decodeText(b).text),
      () => live && setText(''),
    );
    return () => {
      live = false;
    };
  }, [app, folder, layer, name, path, enabled]);
  return text;
}

function appSourceProblems(text: string): string[] {
  try {
    return sourceProblems(parseBlock(text));
  } catch (e) {
    return [String(e)];
  }
}

export function CanvasArgs({ name, a, live }: { name: string; a: Record<string, unknown>; live: boolean }) {
  const write = name === 'write_canvas_file';
  const current = useCurrentText(a.layer, a.canvas, a.path, write && live);
  const newText = typeof a.text === 'string' ? a.text : '';
  const ops = useMemo(() => (current === null ? null : diffHunks(lineDiff(current, newText))), [current, newText]);
  // An app program (milestone 21) is parsed here, so the card lists what would keep it from showing.
  const appProblems = useMemo(() => (write && typeof a.text === 'string' && typeof a.path === 'string' && /\.openui$/i.test(a.path) ? appSourceProblems(a.text) : null), [write, a.text, a.path]);
  const where = `${typeof a.layer === 'string' ? a.layer : '?'} / ${String(a.canvas ?? '?')} / ${String(a.path ?? '?')}`;
  return (
    <div className="flex flex-col gap-1 text-xs">
      <div className="font-mono">{where}</div>
      {name === 'delete_canvas_file' ? <div className="text-destructive">The file is deleted.</div> : null}
      {write && typeof a.text !== 'string' ? <div className="text-warning">This call has no text, so it will fail.</div> : null}
      {appProblems?.length ? (
        <div role="note" aria-label="Problems in the app" className="text-warning">
          This app will not show as written:
          <ul className="list-disc pl-5 font-mono text-[11px]">{appProblems.map((p, i) => <li key={i}>{p}</li>)}</ul>
        </div>
      ) : null}
      {write && !live ? <pre className="max-h-64 overflow-auto rounded-md border bg-code p-2 font-mono">{newText}</pre> : null}
      {write && live && typeof a.text === 'string' ? (
        ops === null ? <div className="text-muted-foreground">Reading the current file…</div> : (
          <>
            {current === '' ? <div className="text-muted-foreground">New file.</div> : null}
            <pre aria-label="Changes" className="max-h-80 overflow-auto rounded-md border bg-code p-2 font-mono">
              {ops.slice(0, MAX_LINES).map((o, i) => o === null ? <div key={i} className="text-muted-foreground">…</div> : (
                <div key={i} className={o.op === '-' ? 'bg-destructive/10 text-destructive' : o.op === '+' ? 'bg-success/10 text-success' : ''}>{o.op} {o.line}</div>
              ))}
              {ops.length > MAX_LINES ? <div className="text-muted-foreground">{ops.length - MAX_LINES} more lines not shown.</div> : null}
            </pre>
          </>
        )
      ) : null}
    </div>
  );
}
