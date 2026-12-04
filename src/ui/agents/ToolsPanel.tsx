// Script tools on the Agents screen (roadmap 0.8 milestone 17): the groups in DAD_HOME/tools, each
// tool's description and dependencies, which agents use a group, and the script read-only.
// Change with builder opens a builder chat; Delete removes a tool or a group after a confirmation.
import { ChevronDown, ChevronRight, Package, RefreshCw, Trash2, Wand2, Wrench } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { log } from '../../log.ts';
import { readText, remove } from '../../platform/fs.ts';
import { builderToolPrompt } from '../../runtime/overview.ts';
import { groupsOfConfig, listToolGroups, type ScriptTool, type ToolGroup } from '../../runtime/scripttools.ts';
import { useAgentControl } from '../../stores/agents.ts';
import { errText } from '../../stores/conversations.ts';
import { useFolderAgents, useFolderApi } from '../../stores/runtime.ts';
import { Badge } from '../kit/badge.tsx';
import { Button } from '../kit/button.tsx';
import { confirmAction } from '../kit/confirm.tsx';
import { Spinner } from '../kit/misc.tsx';
import { CodeBlock } from '../Markdown.tsx';

/** Agents (of the folder the screen shows) per group they use. */
function useGroupUsers(): Record<string, string[]> {
  const control = useAgentControl();
  const api = useFolderApi(control?.folder);
  const agents = useFolderAgents(control?.folder);
  const [users, setUsers] = useState<Record<string, string[]>>({});
  useEffect(() => {
    if (!api) return;
    let live = true;
    void Promise.all(agents.map(async (a) => ({ a: a.name, groups: groupsOfConfig(await api.getAgentConfig(a.name).catch(() => null)) }))).then((rows) => {
      if (!live) return;
      const out: Record<string, string[]> = {};
      for (const r of rows) for (const g of r.groups) (out[g] ??= []).push(r.a);
      setUsers(out);
    });
    return () => {
      live = false;
    };
  }, [api, agents]);
  return users;
}

function ToolRow({ group, tool, busy, onBuilder, onDelete }: { group: string; tool: ScriptTool; busy: boolean; onBuilder(): void; onDelete(): void }) {
  const [text, setText] = useState<string | null>(null);
  const open = text !== null;
  const toggle = async () => setText(open ? null : await readText(tool.path).catch((e) => `# Could not read the file: ${String(e)}`));
  return (
    <li className="flex flex-col gap-1" aria-label={`Tool ${tool.name}`}>
      <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
        <button type="button" className="flex items-center gap-1 font-mono font-medium" aria-expanded={open} onClick={() => void toggle()}>
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          {tool.name}
        </button>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{tool.description}</span>
        {tool.dependencies.map((d) => <Badge key={d} variant="outline" className="font-mono text-[10px]"><Package className="size-2.5" /> {d}</Badge>)}
        {tool.problem ? <Badge variant="warning" className="text-[10px]" title="The bridge does not serve this tool">{tool.problem}</Badge> : null}
        <Button size="icon-sm" variant="ghost" disabled={busy} aria-label={`Change ${tool.name} with builder`} title="Change with builder" onClick={onBuilder}>
          <Wand2 />
        </Button>
        <Button size="icon-sm" variant="ghost" disabled={busy} aria-label={`Delete tool ${tool.name}`} title="Delete" onClick={onDelete}>
          <Trash2 />
        </Button>
      </div>
      {open ? <div className="text-xs" aria-label={`Script of ${group}/${tool.name}`}><CodeBlock code={text} lang="python" /></div> : null}
    </li>
  );
}

export function ToolsPanel({ onBuilder }: { onBuilder(prompt: string): void }) {
  const control = useAgentControl();
  const users = useGroupUsers();
  const [groups, setGroups] = useState<ToolGroup[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const home = control?.home;
  // A restart (after Apply) replaces the folder's api object: read the tools folder again then.
  const api = useFolderApi(control?.folder);
  const load = useCallback(async () => {
    if (!home) return;
    setError(null);
    try {
      setGroups(await listToolGroups(home));
    } catch (e) {
      setError(errText(e));
      setGroups([]);
    }
  }, [home]);
  useEffect(() => void load(), [load, api]);

  const del = async (what: string, path: string, body: string) => {
    const ok = await confirmAction({ title: `Delete ${what}?`, body, confirmLabel: 'Delete', destructive: true });
    if (!ok) return;
    setBusy(true);
    try {
      await remove(path);
      await log(`tools: deleted ${path}`);
      await load();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4" aria-label="Script tools">
      <div className="flex flex-wrap items-center gap-2">
        <Wrench className="size-5 text-muted-foreground" />
        <h2 className="text-[15px] font-semibold">Script tools</h2>
        <Button size="icon-sm" variant="ghost" aria-label="Reload the tools" onClick={() => void load()}>
          <RefreshCw />
        </Button>
        <Button size="sm" className="ml-auto" disabled={!control} onClick={() => onBuilder(builderToolPrompt(null))}>
          <Wand2 /> New tool with builder
        </Button>
      </div>
      <p className="text-[12px] text-muted-foreground">
        Small Python scripts that DAD serves as MCP tools, in groups, for every folder. An agent uses a group when its file names it; running a tool asks first.
      </p>
      {error ? <div role="alert" className="rounded bg-destructive/10 px-2 py-1 text-xs text-destructive">{error}</div> : null}
      {groups === null ? <Spinner /> : !groups.length ? (
        <p className="text-xs text-muted-foreground">No script tools yet. Ask the builder, for example: “write a tool that counts the words of a file, in group text, and give it to assistant”.</p>
      ) : groups.map((g) => (
        <section key={g.name} aria-label={`Group ${g.name}`} className="flex flex-col gap-1.5 rounded-md border p-2">
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <span className="font-mono font-semibold">{g.name}</span>
            <span className="text-muted-foreground">{g.description}</span>
            <span className="ml-auto text-[11px] text-muted-foreground">
              {users[g.name]?.length ? `used by ${users[g.name]!.join(', ')}` : 'no agent uses it'}
            </span>
            <Button size="icon-sm" variant="ghost" disabled={busy} aria-label={`Change group ${g.name} with builder`} title="Change with builder" onClick={() => onBuilder(builderToolPrompt(g.name))}>
              <Wand2 />
            </Button>
            <Button size="icon-sm" variant="ghost" disabled={busy} aria-label={`Delete group ${g.name}`} title="Delete the group"
              onClick={() => void del(`the group “${g.name}”`, g.path, `${g.path} and its ${g.tools.length} tool${g.tools.length === 1 ? '' : 's'} are deleted.${users[g.name]?.length ? ` ${users[g.name]!.join(', ')} still name the group; ask the builder to take it out.` : ''}`)}>
              <Trash2 />
            </Button>
          </div>
          {g.tools.length ? (
            <ul className="flex flex-col gap-1 pl-1">
              {g.tools.map((t) => (
                <ToolRow key={t.name} group={g.name} tool={t} busy={busy}
                  onBuilder={() => onBuilder(builderToolPrompt(g.name, t.name))}
                  onDelete={() => void del(`the tool “${t.name}”`, t.path, `${t.path} is deleted. Agents that use the group “${g.name}” no longer get this tool.`)} />
              ))}
            </ul>
          ) : <span className="text-[11px] text-muted-foreground">No tools in this group.</span>}
        </section>
      ))}
    </div>
  );
}
