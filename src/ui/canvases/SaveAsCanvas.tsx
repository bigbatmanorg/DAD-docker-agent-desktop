// "Save as canvas" on an OpenUI block in a chat (roadmap 0.8 milestone 21): asks for a name and
// a layer and writes a new app canvas (CANVAS.md with `kind: app`, no tools, and app.openui).
import { useState } from 'react';
import { log } from '../../log.ts';
import { globalCanvasDir, isCanvasName, projectCanvasDir, type CanvasLayer } from '../../runtime/canvases.ts';
import { saveAppCanvas } from '../../stores/app-canvas.ts';
import { useAgents, useProjectAgents } from '../../stores/agents.ts';
import { errText } from '../../stores/conversations.ts';
import { useToasts } from '../../stores/toasts.ts';
import { Button } from '../kit/button.tsx';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../kit/dialog.tsx';
import { Input, Label } from '../kit/input.tsx';
import { openCanvas } from './open.ts';

export function SaveAsCanvasDialog({ source, folder, onClose }: { source: string; folder: string | null; onClose(): void }) {
  const home = useAgents((s) => s.app?.home ?? null);
  const projectAllowed = useProjectAgents(folder).choice === 'allow';
  const [title, setTitle] = useState('');
  const [name, setName] = useState('');
  const [layer, setLayer] = useState<CanvasLayer>('global');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const autoName = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  const finalName = name || autoName;
  const save = async () => {
    if (!home) return;
    const layerDir = layer === 'project' && folder ? projectCanvasDir(folder) : globalCanvasDir(home);
    setBusy(true);
    try {
      await saveAppCanvas(layerDir, finalName, title.trim(), source);
      await log(`canvases: saved a chat block as ${layer}/${finalName}`);
      useToasts.getState().push({ level: 'info', title: 'Saved as a canvas', body: `${title.trim() || finalName} is on the Canvases screen.` });
      onClose();
      openCanvas(layer, finalName);
    } catch (e) {
      setProblem(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Save as canvas</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-2 text-[13px]">
          <Label htmlFor="canvas-title">Title</Label>
          <Input id="canvas-title" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} />
          <Label htmlFor="canvas-name">Folder name</Label>
          <Input id="canvas-name" placeholder={autoName || 'my-app'} value={name} onChange={(e) => setName(e.target.value)} />
          <div role="radiogroup" aria-label="Layer" className="flex gap-3">
            <label className="flex items-center gap-1"><input type="radio" checked={layer === 'global'} onChange={() => setLayer('global')} /> All folders</label>
            <label className="flex items-center gap-1" title={projectAllowed ? undefined : "Allow this folder's own agents on the Agents screen first"}>
              <input type="radio" disabled={!projectAllowed || !folder} checked={layer === 'project'} onChange={() => setLayer('project')} /> This folder
            </label>
          </div>
          {finalName && !isCanvasName(finalName) ? <p className="text-xs text-warning">Use lower-case letters, digits and dashes for the folder name.</p> : null}
          {problem ? <p role="alert" className="text-xs text-destructive">{problem}</p> : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !home || !isCanvasName(finalName)} onClick={() => void save()}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
