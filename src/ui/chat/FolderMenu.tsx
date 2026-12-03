// The folder name in the sidebar is a menu (roadmap 0.3 milestone 4): the recent folders and
// "Open another folder…", each opening a new DAD window; this window stays on its folder.
import { ChevronDown, FolderOpen } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { log } from '../../log.ts';
import { openNewWindow } from '../../platform/app.ts';
import { pickFolder } from '../../platform/dialogs.ts';
import { basename } from '../../platform/paths.ts';
import { useSettings } from '../../stores/settings.ts';
import { useToasts } from '../../stores/toasts.ts';
import { cn } from '../utils.ts';

const sameFolder = (a: string, b: string) => (/^[a-zA-Z]:\\/.test(a) ? a.toLowerCase() === b.toLowerCase() : a === b);

export function FolderMenu({ folder }: { folder: string | null }) {
  const recent = useSettings((s) => s.settings.recentFolders);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);
  const others = recent.filter((f) => !folder || !sameFolder(f, folder));
  const go = async (target: string) => {
    setOpen(false);
    try {
      await log(`folder: opening a new window on ${target}`);
      await openNewWindow(target);
      useToasts.getState().push({ level: 'info', title: 'Opening a new window', body: target });
    } catch (e) {
      useToasts.getState().push({ level: 'error', title: 'Could not open a new window', body: e instanceof Error ? e.message : String(e) });
    }
  };
  const another = async () => {
    setOpen(false);
    const picked = await pickFolder('Open another folder').catch(() => null);
    if (picked) await go(picked);
  };
  return (
    <div className="relative min-w-0 flex-1" ref={ref}>
      <button className="flex w-full min-w-0 flex-col items-start rounded-md px-1 text-left hover:bg-accent" aria-expanded={open} aria-label="Folder menu" onClick={() => setOpen(!open)}>
        <span className="flex w-full items-center gap-1 text-[13px] font-semibold">
          <span className="truncate">{folder ? basename(folder) || folder : ''}</span>
          <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
        </span>
        <span className="w-full truncate font-mono text-[10px] text-muted-foreground">{folder}</span>
      </button>
      {open ? (
        <div role="group" aria-label="Folders" className="absolute left-0 top-10 z-40 flex w-72 flex-col gap-0.5 rounded-md border bg-popover p-1 shadow-md">
          <button className={cn('flex items-center gap-2 rounded-sm px-2 py-1.5 text-left text-[12px] hover:bg-accent')} onClick={() => void another()}>
            <FolderOpen className="size-3.5" /> Open another folder…
          </button>
          {others.length ? <div className="px-2 pt-1 text-[11px] text-muted-foreground">Recent folders (each opens a new window)</div> : null}
          {others.map((f) => (
            <button key={f} className="flex flex-col items-start rounded-sm px-2 py-1 text-left hover:bg-accent" title={f} onClick={() => void go(f)}>
              <span className="text-[12px]">{basename(f) || f}</span>
              <span className="w-full truncate font-mono text-[10px] text-muted-foreground">{f}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
