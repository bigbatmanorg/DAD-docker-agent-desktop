// The app of an app canvas (roadmap 0.8 milestone 21): `app.openui` rendered with DAD's OpenUI
// components and a tool provider for the tools its frontmatter lists. Nothing runs before the user
// allowed those tools for this program (the grant is bound to a hash of the tool list and the
// source); queries then run without asking, each change asks unless the grant allows changes.
import type { OpenUIError, ParseResult } from '@openuidev/lang-core';
import { Renderer } from '@openuidev/react-lang';
import { CircleAlert, ShieldCheck, Wand2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parseBlock } from '../../client/openui-text.ts';
import { log } from '../../log.ts';
import { BlockActionsContext, dadLibrary } from '../../openui/components.tsx';
import { actionMessage, LIMITS, measure } from '../../openui/Renderer.tsx';
import { canvasCall, canvasRead } from '../../runtime/agent-ops.ts';
import { APP_FILE, appHash, appToolProvider, appToolUse, CANVAS_TOOL_GROUP, canvasToolNames, grantFor, parseToolList, sha256, sourceProblems, type CanvasGrant } from '../../runtime/app-canvas.ts';
import { decodeText } from '../../runtime/files.ts';
import { canvasCallBase, loadAppState, loadGrants, saveAppState, saveGrant } from '../../stores/app-canvas.ts';
import type { CanvasInfo } from '../../stores/canvas.ts';
import { errText } from '../../stores/conversations.ts';
import { useSettings } from '../../stores/settings.ts';
import { Button } from '../kit/button.tsx';
import { confirmAction } from '../kit/confirm.tsx';
import { Spinner } from '../kit/misc.tsx';
import { openLink } from '../links.tsx';

const ACTIONS_ON = { disabledReason: null, sent: false };

/** Resolves after ms, and not before the window is visible again. */
function waitVisible(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const go = () => {
      if (typeof document === 'undefined' || !document.hidden) return resolve();
      const on = () => {
        if (document.hidden) return;
        document.removeEventListener('visibilitychange', on);
        resolve();
      };
      document.addEventListener('visibilitychange', on);
    };
    if (ms > 0) setTimeout(go, ms);
    else go();
  });
}

export interface AppViewProps {
  canvas: CanvasInfo;
  bridge: string;
  home: string;
  /** The folder tools run in (the Canvas screen's folder). */
  folder: string;
  /** Opens a chat in the folder with this text in the message box. */
  onChat(text: string): void;
}

export function AppView({ canvas, bridge, home, folder, onChat }: AppViewProps) {
  const [source, setSource] = useState<{ text: string } | { error: string } | null>(null);
  useEffect(() => {
    let live = true;
    void canvasRead(bridge, canvas.dir, APP_FILE, LIMITS.sourceChars + 1).then(
      (b) => live && setSource({ text: decodeText(b).text }),
      (e) => live && setSource({ error: errText(e) }),
    );
    return () => {
      live = false;
    };
  }, [bridge, canvas.dir, canvas.modified]);
  if (!source) return <Spinner />;
  if ('error' in source) return <p role="alert" className="text-sm text-destructive">This app canvas has no {APP_FILE} that DAD can read: {source.error}</p>;
  return <AppBody key={source.text} canvas={canvas} bridge={bridge} home={home} folder={folder} onChat={onChat} source={source.text} />;
}

function AppBody({ canvas, bridge, home, folder, onChat, source }: AppViewProps & { source: string }) {
  const searchUrl = useSettings((s) => s.settings.searchUrl);
  const listed = useMemo(() => parseToolList(canvas.fields.tools), [canvas.fields.tools]);
  const tooLong = source.length > LIMITS.sourceChars;
  const parsed: ParseResult | null = useMemo(() => {
    if (tooLong) return null;
    try {
      return parseBlock(source);
    } catch {
      return null;
    }
  }, [source, tooLong]);
  const use = useMemo(() => (parsed ? appToolUse(parsed, listed.tools) : { reads: [], changes: [], problems: [] }), [parsed, listed.tools]);
  const size = useMemo(() => measure(parsed?.root ?? null), [parsed]);
  const [hash, setHash] = useState<string | null>(null);
  const [scriptSums, setScriptSums] = useState<Record<string, string>>({});
  const [grant, setGrant] = useState<CanvasGrant | null | undefined>(undefined);
  const [initial, setInitial] = useState<Record<string, unknown> | undefined | null>(null);
  const [renderErrors, setRenderErrors] = useState<string[]>([]);
  const [dismissed, setDismissed] = useState(false);
  const [allowChanges, setAllowChanges] = useState(false);
  const [changedSince, setChangedSince] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      // Milestone 25: the canvas's own scripts are part of what the user allows ('' when missing).
      const scripts: Record<string, string> = {};
      const sums: Record<string, string> = {};
      for (const n of canvasToolNames(listed.tools)) {
        const raw = await canvasRead(bridge, canvas.dir, `tools/${n}.py`, 1 << 20).catch(() => null);
        scripts[n] = raw ? decodeText(raw).text : '';
        // GUI finding F7: each call names the file the user allowed; the helper refuses another one.
        sums[`${CANVAS_TOOL_GROUP}/${n}`] = raw ? await sha256(raw) : '';
      }
      const h = await appHash(listed.tools, source, scripts);
      const all = await loadGrants(home);
      const st = await loadAppState(home, canvas.dir);
      if (!live) return;
      setScriptSums(sums);
      setHash(h);
      setChangedSince(!!all[canvas.dir] && !grantFor(all, canvas.dir, h));
      setGrant(grantFor(all, canvas.dir, h));
      setInitial(st);
    })();
    return () => {
      live = false;
    };
  }, [bridge, home, canvas.dir, listed.tools, source]);

  const problems = [
    ...(tooLong ? [`${APP_FILE} is larger than ${LIMITS.sourceChars} characters`] : []),
    ...(!tooLong && !parsed ? [`${APP_FILE} could not be read as openui-lang`] : []),
    ...(parsed ? sourceProblems(parsed) : []),
    ...(size.elements > LIMITS.elements || size.depth > LIMITS.depth ? ['the interface is too large to show'] : []),
    ...listed.problems,
    ...use.problems,
    ...renderErrors,
  ];
  const blocking = tooLong || !parsed?.root || size.elements > LIMITS.elements || size.depth > LIMITS.depth;

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onStateUpdate = useCallback((state: Record<string, unknown>) => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void saveAppState(home, canvas.dir, state).catch((e) => log(`canvas: could not keep the app state ${errText(e)}`)), 500);
  }, [home, canvas.dir]);
  useEffect(() => () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
  }, []);
  const onError = useCallback((errors: OpenUIError[]) => {
    const next = errors.filter((e) => e.severity !== 'warning').map((e) => `${e.code}${e.component ? ` (${e.component})` : ''}: ${e.message}`);
    setRenderErrors((cur) => (cur.length === next.length && cur.every((x, i) => x === next[i]) ? cur : next));
  }, []);
  const onAction = useCallback((event: { type: string; params?: Record<string, unknown>; humanFriendlyMessage?: string; formState?: Record<string, unknown>; formName?: string }) => {
    if (event.type === 'open_url') {
      const url = event.params?.url;
      if (typeof url === 'string') void openLink(url);
      return;
    }
    if (event.type !== 'continue_conversation') return;
    const text = actionMessage(event.humanFriendlyMessage ?? '', event.formState, event.formName, parsed?.root ?? null);
    onChat(`About the app canvas \`${canvas.name}\` (${canvas.layer} layer): ${text}`);
  }, [canvas.layer, canvas.name, onChat, parsed]);

  const provider = useMemo(() => {
    if (!grant) return null;
    return appToolProvider({
      tools: listed.tools,
      changes: use.changes,
      allowChanges: grant.allowChanges,
      call: (tool, args) => canvasCall(bridge, canvasCallBase(home, searchUrl), tool, args, folder, canvas.dir, scriptSums[tool] ?? ''),
      ask: (tool, args) => confirmAction({
        title: `Run ${tool}?`,
        body: (
          <span className="flex flex-col gap-1">
            <span>The app canvas “{canvas.title}” wants to change something with this tool.</span>
            <pre aria-label="Arguments" className="max-h-60 overflow-auto rounded bg-muted p-2 text-[11px]">{JSON.stringify(args, null, 2)}</pre>
          </span>
        ),
        confirmLabel: 'Run',
      }).then(async (ok) => {
        await log(`canvas: ${ok ? 'ran' : 'refused'} ${tool} for ${canvas.layer}/${canvas.name}`);
        return ok;
      }),
      now: () => Date.now(),
      wait: waitVisible,
    });
  }, [grant, listed.tools, use.changes, bridge, home, searchUrl, folder, canvas.dir, scriptSums, canvas.title, canvas.layer, canvas.name]);

  const allow = async () => {
    if (!hash) return;
    const g: CanvasGrant = { hash, tools: listed.tools, allowChanges, at: new Date().toISOString() };
    try {
      await saveGrant(home, canvas.dir, g);
      await log(`canvas: allowed ${listed.tools.join(', ')} for ${canvas.layer}/${canvas.name}${allowChanges ? ' (changes too)' : ''}`);
      setGrant(g);
    } catch (e) {
      setRenderErrors((r) => [...r, `could not save the grant: ${errText(e)}`]);
    }
  };
  // Milestone 26: the chat starts with the folder's agent, and the text names the canvas team.
  const fix = () => onChat(`Ask \`canvas\` to fix the app canvas \`${canvas.name}\` (${canvas.layer} layer). DAD reports:\n${problems.map((p) => `- ${p}`).join('\n')}\n`);

  if (hash === null || grant === undefined || initial === null) return <Spinner />;
  const needsGrant = !grant && listed.tools.length > 0;
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-3" aria-label={`App ${canvas.title}`}>
      {needsGrant && !dismissed ? (
        <section aria-label="Tool grant" className="flex flex-col gap-2 rounded-md border border-primary/40 bg-primary/5 p-3 text-[13px]">
          <div className="flex items-center gap-1.5 font-medium"><ShieldCheck aria-hidden className="size-4" />{changedSince ? 'This app changed since you allowed its tools' : 'This app wants to use tools'}</div>
          <ul className="flex flex-col gap-0.5 pl-1">
            {listed.tools.map((t) => (
              <li key={t} className="flex items-center gap-2">
                <code className="text-[12px]">{t}</code>
                <span className="text-[11px] text-muted-foreground">{use.changes.includes(t) ? 'changes things: asks each time' : use.reads.includes(t) ? 'reads data' : 'listed, not used'}</span>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-muted-foreground">Program {hash.slice(0, 12)}. Allowing covers this program and this tool list; a change to either asks again.</p>
          {use.changes.some((t) => listed.tools.includes(t)) ? (
            <label className="flex items-center gap-2 text-[12px]">
              <input type="checkbox" checked={allowChanges} onChange={(e) => setAllowChanges(e.target.checked)} />
              Also run changes without asking
            </label>
          ) : null}
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void allow()}>Allow these tools for this canvas</Button>
            <Button size="sm" variant="outline" onClick={() => setDismissed(true)}>Cancel</Button>
          </div>
        </section>
      ) : null}
      {needsGrant && dismissed ? (
        <p className="flex items-center gap-2 text-[12px] text-muted-foreground">
          The app shows no data until you allow its tools.
          <Button size="sm" variant="outline" onClick={() => setDismissed(false)}>Review tools</Button>
        </p>
      ) : null}
      {problems.length ? (
        <div role="note" className="flex flex-col gap-1 rounded-md border border-warning/50 bg-warning/10 px-2.5 py-1.5 text-xs">
          <div className="flex items-center gap-1.5 font-medium"><CircleAlert aria-hidden className="size-3.5" />{blocking ? 'This app could not be shown' : 'Problems in this app'}</div>
          <ul className="list-disc pl-5 font-mono text-[11px]">{problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
          <div><Button size="sm" variant="outline" onClick={fix}><Wand2 /> Fix with agent</Button></div>
        </div>
      ) : null}
      {blocking ? null : (
        <BlockActionsContext.Provider value={ACTIONS_ON}>
          <Renderer key={grant ? grant.hash : 'no-grant'} response={source} library={dadLibrary} toolProvider={provider}
            onAction={onAction as never} onError={onError} onStateUpdate={onStateUpdate} {...(initial ? { initialState: initial } : {})} />
        </BlockActionsContext.Provider>
      )}
    </div>
  );
}
