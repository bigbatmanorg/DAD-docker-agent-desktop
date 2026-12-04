// Opening the Canvases screen (roadmap 0.8 milestone 20): from the sidebar, or from a
// `canvas:<layer>/<name>[/<path>]` link in a reply, on the folder of the chat it came from.
import { CANVAS_MAIN, parseCanvasHref, type CanvasLayer } from '../../runtime/canvases.ts';
import { useAgents } from '../../stores/agents.ts';
import { useCanvasView } from '../../stores/canvases.ts';
import { useConversations } from '../../stores/conversations.ts';
import { useRuntime } from '../../stores/runtime.ts';
import { workspaceActions } from '../../stores/workspace.ts';

/** The folder the screen works on: the selected chat's, else the folder last used. */
function currentFolder(): string | null {
  return useConversations.getState().selected?.folder ?? useAgents.getState().folder ?? useRuntime.getState().folder;
}

export function showCanvases(): void {
  const folder = currentFolder();
  if (folder) {
    useAgents.getState().setFolder(folder);
    void workspaceActions().ensureStarted(folder);
  }
  useAgents.getState().setView('canvases');
}

export function openCanvas(layer: CanvasLayer | null, name: string, path: string = CANVAS_MAIN, anchor: string | null = null): void {
  showCanvases();
  useCanvasView.getState().go({ layer, name, path, anchor }, true);
}

/** Opens a `canvas:` link; false when it is not a valid one. */
export function openCanvasHref(href: string): boolean {
  const c = parseCanvasHref(href);
  if (!c) return false;
  openCanvas(c.layer, c.name, c.path ?? CANVAS_MAIN);
  return true;
}
