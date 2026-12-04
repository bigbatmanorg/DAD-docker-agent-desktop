// The Canvases screen (roadmap 0.8 milestone 20): the canvases of the global layer and of the folder,
// and a view of one canvas: its main page CANVAS.md and the documents it links, rendered with the
// reply renderer (sanitized Markdown and DAD's OpenUI components, without data actions). Links stay
// inside the canvas; files are read through `dad-bridge canvas-read`. While a canvas is open its
// folder is polled and the view reloads when a file changes. An app canvas (milestone 21) shows its
// app (AppView.tsx) with the main page under an "About" tab.
import { ArrowLeft, ArrowRight, ChevronRight, ExternalLink, FileText, FolderOpen, LayoutTemplate, RefreshCw, Trash2, Wand2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { splitResponse } from '../../client/openui-split.ts';
import { log } from '../../log.ts';
import { list, modifiedAt, remove } from '../../platform/fs.ts';
import { join } from '../../platform/paths.ts';
import { effectiveDefault } from '../../runtime/agent-files.ts';
import { canvasRead, openInFolder } from '../../runtime/agent-ops.ts';
import {
  CANVAS_MAIN, canvasChangePrompt, canvasTree, globalCanvasDir, headingSlug, parseCanvasFront, projectCanvasDir, resolveCanvasLink, type CanvasLayer, type CanvasTreeNode,
} from '../../runtime/canvases.ts';
import { bytesToBase64, decodeText, formatBytes, highlightLang, IMAGE_MAX, imageMime, isBinary, TEXT_MAX } from '../../runtime/files.ts';
import { useAgentControl, useAgents, useFolderDefault } from '../../stores/agents.ts';
import { canvasFiles, listCanvases, useCanvasView, type CanvasInfo, type CanvasIo, type CanvasPlace } from '../../stores/canvases.ts';
import { errText, useConversations } from '../../stores/conversations.ts';
import { useFolderAgents } from '../../stores/runtime.ts';
import { useSettings } from '../../stores/settings.ts';
import { useToasts } from '../../stores/toasts.ts';
import { LIMITS, OpenUIBlock, ReplyContext } from '../../openui/Renderer.tsx';
import { FolderPicker } from '../agents/AgentsScreen.tsx';
import { Badge } from '../kit/badge.tsx';
import { Button } from '../kit/button.tsx';
import { confirmAction } from '../kit/confirm.tsx';
import { EmptyState, Spinner, Tabs, TabsContent, TabsList, TabsTrigger } from '../kit/misc.tsx';
import { openLink } from '../links.tsx';
import { CodeBlock, Markdown } from '../Markdown.tsx';
import { AppView } from './AppView.tsx';
import { cn } from '../utils.ts';

const POLL_MS = 2000;
const CANVAS_REPLY = { chatId: '', latestReply: null, turnActive: false, actionsOff: 'Canvas interfaces only show data' };

function canvasIo(bridge: string): CanvasIo {
  return {
    list: (d) => list(d),
    modifiedAt: (p) => modifiedAt(p),
    readText: async (dir, path) => decodeText(await canvasRead(bridge, dir, path, TEXT_MAX)).text,
  };
}

/** The canvases of both layers for the folder the screen works on. */
function useCanvasList(rev: number): { canvases: CanvasInfo[] | null; error: string | null; reload(): void } {
  const control = useAgentControl();
  const bridge = useAgents((s) => s.app?.bridge);
  const [canvases, setCanvases] = useState<CanvasInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!control || !bridge) return;
    let live = true;
    const io = canvasIo(bridge);
    void Promise.all([listCanvases(io, 'project', projectCanvasDir(control.folder)), listCanvases(io, 'global', globalCanvasDir(control.home))]).then(
      ([p, g]) => live && (setCanvases([...p, ...g]), setError(null)),
      (e) => live && (setError(errText(e)), setCanvases([])),
    );
    return () => {
      live = false;
    };
  }, [control, bridge, rev, n]);
  return { canvases, error, reload: () => setN((x) => x + 1) };
}

const layerLabel = (l: CanvasLayer) => (l === 'global' ? 'global' : 'this folder');

export function CanvasesScreen() {
  const control = useAgentControl();
  const place = useCanvasView((s) => s.place);
  const [rev, setRev] = useState(0);
  const { canvases, error, reload } = useCanvasList(rev);
  const current = place && canvases ? canvases.find((c) => (place.layer === null || c.layer === place.layer) && c.name === place.name) ?? null : null;
  return (
    <div className="flex h-full min-h-0">
      <div className="flex w-60 shrink-0 flex-col gap-1 border-r p-2">
        <FolderPicker label="Canvases of folder" />
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[13px] font-semibold">Canvases</h2>
          <Button size="icon-sm" variant="ghost" aria-label="Reload the canvases" onClick={reload}>
            <RefreshCw />
          </Button>
        </div>
        {error ? <div role="alert" className="rounded bg-destructive/10 px-2 py-1 text-xs text-destructive">{error}</div> : null}
        <nav aria-label="Canvas list" className="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
          {canvases === null ? <Spinner /> : !canvases.length ? (
            <p className="px-1 text-[12px] text-muted-foreground">No canvases yet. Ask an agent for a lasting document, for example “write an onboarding guide for this project as a canvas”.</p>
          ) : canvases.map((c) => (
            <button
              key={`${c.layer}/${c.name}`}
              className={cn('flex flex-col items-start rounded-md px-2 py-1.5 text-left hover:bg-accent', current === c && 'bg-accent')}
              aria-current={current === c ? 'page' : undefined}
              aria-label={`Canvas ${c.title}`}
              onClick={() => useCanvasView.getState().go({ layer: c.layer, name: c.name, path: CANVAS_MAIN, anchor: null }, true)}
            >
              <span className="flex items-center gap-1.5 text-[13px] font-medium">
                {c.title}
                <Badge variant={c.layer === 'global' ? 'default' : 'primary'}>{layerLabel(c.layer)}</Badge>
              </span>
              {c.description ? <span className="line-clamp-2 text-[11px] text-muted-foreground">{c.description}</span> : null}
              <span className="text-[10px] text-muted-foreground">{c.modified ? new Date(c.modified).toLocaleString() : ''}</span>
            </button>
          ))}
        </nav>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        {!control ? <EmptyState icon={<LayoutTemplate />} title="No folder">Add a folder to see its canvases.</EmptyState>
          : place && current ? <CanvasView key={`${current.layer}/${current.name}`} canvas={current} place={place} onChanged={() => setRev((r) => r + 1)} />
            : place && canvases ? <EmptyState icon={<LayoutTemplate />} title="Canvas not found">There is no canvas “{place.name}”{place.layer ? ` in the ${layerLabel(place.layer)} layer` : ''}.</EmptyState>
              : <EmptyState icon={<LayoutTemplate />} title="No canvas selected">Choose a canvas on the left.</EmptyState>}
      </div>
    </div>
  );
}

/** Polls the canvas folder; calls onChange when a file was added, removed or changed. */
function useCanvasPoll(canvas: CanvasInfo, onChange: () => void) {
  const last = useRef(`${canvas.modified}:${canvas.files.join('|')}`);
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => {
    const io: CanvasIo = { list: (d) => list(d), modifiedAt: (p) => modifiedAt(p), readText: async () => '' };
    const t = setInterval(() => {
      void canvasFiles(io, canvas.dir).then(({ files, modified }) => {
        const key = `${modified}:${files.join('|')}`;
        if (key !== last.current) {
          last.current = key;
          cb.current();
        }
      });
    }, POLL_MS);
    return () => clearInterval(t);
  }, [canvas.dir]);
}

function CanvasView({ canvas, place, onChanged }: { canvas: CanvasInfo; place: CanvasPlace; onChanged(): void }) {
  const bridge = useAgents((s) => s.app?.bridge);
  const control = useAgentControl();
  const back = useCanvasView((s) => s.back.length > 0);
  const forward = useCanvasView((s) => s.forward.length > 0);
  const [rev, setRev] = useState(0);
  useCanvasPoll(canvas, () => {
    setRev((r) => r + 1);
    onChanged();
  });
  const tree = useMemo(() => canvasTree(canvas.files), [canvas.files]);
  const isApp = canvas.kind === 'app' && place.path === CANVAS_MAIN;
  const [tab, setTab] = useState<'app' | 'about'>('app');
  const crumbs = place.path.split('/');

  const folder = control?.folder ?? null;
  const agents = useFolderAgents(folder);
  const folderDefault = useFolderDefault(folder);
  const globalDefault = useSettings((s) => s.settings.defaultAgent);
  const startChat = async (text: string) => {
    if (!folder) return;
    const agent = effectiveDefault(folderDefault, globalDefault, agents.map((a) => a.name));
    const conv = useConversations.getState();
    const id = await conv.createSession(folder, agent);
    if (!id) {
      useToasts.getState().push({ level: 'error', title: 'Could not start a chat', body: useConversations.getState().createError ?? undefined });
      return;
    }
    conv.setDraft(id, { text, files: [] });
    await log(`canvases: chat ${id} for ${canvas.layer}/${canvas.name}`);
    useAgents.getState().setView('chats');
  };
  const open = async (path: string, what: string) => {
    if (!bridge) return;
    try {
      await openInFolder(bridge, path, canvas.dir);
    } catch (e) {
      useToasts.getState().push({ level: 'error', title: `Could not open the ${what}`, body: errText(e) });
    }
  };
  const del = async () => {
    const ok = await confirmAction({ title: `Delete the canvas “${canvas.title}”?`, body: `${canvas.dir} and its ${canvas.files.length} file${canvas.files.length === 1 ? '' : 's'} are deleted.`, confirmLabel: 'Delete', destructive: true });
    if (!ok) return;
    try {
      await remove(canvas.dir);
      await log(`canvases: deleted ${canvas.layer}/${canvas.name}`);
      useCanvasView.getState().close();
      onChanged();
    } catch (e) {
      useToasts.getState().push({ level: 'error', title: 'Could not delete the canvas', body: errText(e) });
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-label={`Canvas ${canvas.title}`}>
      <div className="flex flex-col gap-1 border-b px-3 py-2">
        <div className="flex min-w-0 items-center gap-1">
          <Button size="icon-sm" variant="ghost" aria-label="Back" disabled={!back} onClick={() => useCanvasView.getState().goBack()}><ArrowLeft /></Button>
          <Button size="icon-sm" variant="ghost" aria-label="Forward" disabled={!forward} onClick={() => useCanvasView.getState().goForward()}><ArrowRight /></Button>
          <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-0.5 text-[13px]">
            <button type="button" className="truncate font-semibold hover:underline" onClick={() => useCanvasView.getState().go({ ...place, path: CANVAS_MAIN, anchor: null })}>{canvas.title}</button>
            {place.path !== CANVAS_MAIN ? crumbs.map((c, i) => (
              <span key={i} className="flex shrink-0 items-center gap-0.5 text-muted-foreground"><ChevronRight className="size-3" />{c}</span>
            )) : null}
            <Badge variant={canvas.layer === 'global' ? 'default' : 'primary'} className="ml-1 shrink-0">{layerLabel(canvas.layer)}</Badge>
          </nav>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button size="sm" disabled={!folder} onClick={() => void startChat(canvasChangePrompt(canvas.layer, canvas.name))}><Wand2 /> Change with agent</Button>
          <Button size="sm" variant="outline" onClick={() => void open(join(canvas.dir, ...place.path.split('/')), 'file')}><ExternalLink /> Open in editor</Button>
          <Button size="sm" variant="outline" onClick={() => void open(canvas.dir, 'folder')}><FolderOpen /> Reveal folder</Button>
          <Button size="sm" variant="ghost" className="ml-auto text-destructive" aria-label="Delete the canvas" onClick={() => void del()}><Trash2 /> Delete</Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Canvas documents" className="w-52 shrink-0 overflow-y-auto border-r p-2 text-[12px]">
          <Tree nodes={tree} current={place.path} onOpen={(p) => useCanvasView.getState().go({ ...place, path: p, anchor: null })} />
        </nav>
        <div className="min-w-0 flex-1 overflow-y-auto p-4">
          {!bridge ? <Spinner /> : isApp ? (
            <Tabs value={tab} onValueChange={(v) => setTab(v as 'app' | 'about')} className="flex flex-col gap-3">
              <TabsList aria-label="App canvas" className="self-start">
                <TabsTrigger value="app">App</TabsTrigger>
                <TabsTrigger value="about">About</TabsTrigger>
              </TabsList>
              <TabsContent value="app">
                {control ? <AppView canvas={canvas} bridge={bridge} home={control.home} folder={control.folder} onChat={(t) => void startChat(t)} /> : null}
              </TabsContent>
              <TabsContent value="about">
                <Doc key={`${place.path}#${rev}`} canvas={canvas} place={place} bridge={bridge} />
              </TabsContent>
            </Tabs>
          ) : <Doc key={`${place.path}#${rev}`} canvas={canvas} place={place} bridge={bridge} />}
        </div>
      </div>
    </div>
  );
}

function Tree({ nodes, current, onOpen, depth = 0 }: { nodes: CanvasTreeNode[]; current: string; onOpen(path: string): void; depth?: number }) {
  return (
    <ul className="flex flex-col gap-0.5">
      {nodes.map((n) => (
        <li key={n.path} style={{ paddingLeft: depth * 10 }}>
          {n.children ? (
            <>
              <span className="flex items-center gap-1 text-muted-foreground"><FolderOpen className="size-3" />{n.name}</span>
              <Tree nodes={n.children} current={current} onOpen={onOpen} depth={depth + 1} />
            </>
          ) : (
            <button type="button" className={cn('flex w-full items-center gap-1 truncate rounded px-1 text-left hover:bg-accent', n.path === current && 'bg-accent font-medium')}
              aria-current={n.path === current ? 'page' : undefined} onClick={() => onOpen(n.path)}>
              <FileText className="size-3 shrink-0" />{n.path === CANVAS_MAIN ? 'Main page' : n.name}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

type Loaded = { kind: 'markdown'; text: string } | { kind: 'text'; text: string } | { kind: 'image'; url: string } | { kind: 'binary'; size: number } | { kind: 'error'; message: string };

function Doc({ canvas, place, bridge }: { canvas: CanvasInfo; place: CanvasPlace; bridge: string }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const prefix = 'canvas-';
  useEffect(() => {
    let live = true;
    const mime = imageMime(place.path);
    void canvasRead(bridge, canvas.dir, place.path, mime ? IMAGE_MAX : TEXT_MAX).then(
      (bytes) => {
        if (!live) return;
        if (mime) return setLoaded({ kind: 'image', url: `data:${mime};base64,${bytesToBase64(bytes)}` });
        if (isBinary(bytes)) return setLoaded({ kind: 'binary', size: bytes.length });
        const { text } = decodeText(bytes);
        setLoaded(/\.md$/i.test(place.path) ? { kind: 'markdown', text: parseCanvasFront(text).body } : { kind: 'text', text });
      },
      (e) => live && setLoaded({ kind: 'error', message: errText(e) }),
    );
    return () => {
      live = false;
    };
  }, [bridge, canvas.dir, place.path]);
  useEffect(() => {
    if (loaded?.kind !== 'markdown') return;
    if (place.anchor) root.current?.querySelector(`#${CSS.escape(prefix + headingSlug(place.anchor))}`)?.scrollIntoView();
    else root.current?.parentElement?.scrollTo?.({ top: 0 });
  }, [loaded, place.anchor]);

  const onLink = useCallback((href: string) => {
    const l = resolveCanvasLink(place.path, href);
    setRefused(null);
    switch (l.kind) {
      case 'external':
        return void openLink(l.href);
      case 'canvas':
        return useCanvasView.getState().go({ layer: l.layer ?? (l.name === canvas.name ? canvas.layer : null), name: l.name, path: l.path ?? CANVAS_MAIN, anchor: null });
      case 'anchor':
        return useCanvasView.getState().go({ ...place, anchor: l.anchor });
      case 'doc':
        return useCanvasView.getState().go({ ...place, path: l.path, anchor: l.anchor });
      case 'file':
        return useCanvasView.getState().go({ ...place, path: l.path, anchor: null });
      case 'refused':
        void log(`canvases: refused a link in ${canvas.layer}/${canvas.name}/${place.path}`);
        return setRefused(l.reason);
    }
  }, [canvas.layer, canvas.name, place]);
  const image = useCallback((src: string, alt: string): ReactNode => <CanvasImage canvas={canvas} from={place.path} src={src} alt={alt} bridge={bridge} />, [canvas, place.path, bridge]);

  if (!loaded) return <Spinner />;
  return (
    <div ref={root} className="mx-auto flex max-w-3xl flex-col gap-2" aria-label={`Document ${place.path}`}>
      {refused ? <div role="alert" className="rounded bg-destructive/10 px-2 py-1 text-xs text-destructive">{refused}</div> : null}
      {loaded.kind === 'error' ? <div role="alert" className="text-sm text-destructive">{loaded.message}</div>
        : loaded.kind === 'image' ? <img src={loaded.url} alt={place.path} className="max-w-full rounded border" />
          : loaded.kind === 'binary' ? <p className="text-sm text-muted-foreground">{place.path} is not a text file ({formatBytes(loaded.size)}). Use “Open in editor”.</p>
            : loaded.kind === 'text' ? <CodeBlock code={loaded.text} lang={highlightLang(place.path)} />
              : (
                <ReplyContext.Provider value={CANVAS_REPLY}>
                  {splitResponse(loaded.text).map((s, i) => s.kind === 'markdown' ? (
                    <Markdown key={`md${i}`} text={s.text} onLink={onLink} image={image} anchorPrefix={prefix} />
                  ) : (
                    <OpenUIBlock key={`ui${i}`} source={s.source} closed={s.closed} done blockKey={`canvas:${canvas.layer}/${canvas.name}/${place.path}#${s.index}`}
                      responseKey={`canvas:${canvas.layer}/${canvas.name}/${place.path}`} overLimit={s.index >= LIMITS.blocksPerMessage} />
                  ))}
                </ReplyContext.Provider>
              )}
    </div>
  );
}

/** A relative image of the canvas, as a data: URL (10 MB cap); anything else is not loaded. */
function CanvasImage({ canvas, from, src, alt, bridge }: { canvas: CanvasInfo; from: string; src: string; alt: string; bridge: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const l = resolveCanvasLink(from, src);
    const mime = l.kind === 'file' ? imageMime(l.path) : null;
    if (l.kind !== 'file' || !mime) {
      setProblem('Only images inside the canvas are shown');
      return;
    }
    let live = true;
    void canvasRead(bridge, canvas.dir, l.path, IMAGE_MAX).then(
      (b) => live && setUrl(`data:${mime};base64,${bytesToBase64(b)}`),
      (e) => live && setProblem(errText(e)),
    );
    return () => {
      live = false;
    };
  }, [bridge, canvas.dir, from, src]);
  if (url) return <img src={url} alt={alt} className="max-w-full rounded" />;
  return <span title={problem ?? 'Loading'} className="text-muted-foreground">[image: {alt || src}]</span>;
}
