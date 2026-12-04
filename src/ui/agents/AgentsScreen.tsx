// The Agents view (roadmap 0.3 milestone 3): a manager for agent files, not a visual editor. YAML
// stays the format and is edited as text. Actions: customize a built-in or global agent into a
// writable layer, create one from a template, edit, open in the system editor, delete, reveal the
// folder, and choose the default agent (global or for this folder). Every change restarts the
// runtime, because docker-agent reads agent files once at start.
import { Bot, Copy, FolderOpen, Pencil, Plus, Save, Star, Trash2, X, ExternalLink } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AgentFileConfig } from '../../client/api.ts';
import { log } from '../../log.ts';
import { exists, readText, remove, writeText } from '../../platform/fs.ts';
import { basename, dirname, join } from '../../platform/paths.ts';
import { agentNameProblem, agentsDir, agentTemplate, customizeTargets, instructionFiles, type AgentKind, type AgentLocation } from '../../runtime/agent-files.ts';
import { checkAgentText, openWithSystem, saveFolderDefault, saveProjectAgents } from '../../runtime/agent-ops.ts';
import { dadFiles, fsStageOps } from '../../runtime/staging.ts';
import { setFolderAgents, useAgentControl, useAgents, useFolderDefault, useProjectAgents } from '../../stores/agents.ts';
import { useFolderAgents, useFolderApi, useProject, type AgentInfo } from '../../stores/runtime.ts';
import { workspaceActions } from '../../stores/workspace.ts';
import { useSettings } from '../../stores/settings.ts';
import { useToasts } from '../../stores/toasts.ts';
import { useDefaultAgent } from '../chat/AgentPicker.tsx';
import { Badge } from '../kit/badge.tsx';
import { AgentModelMenu } from '../chat/ChatMenus.tsx';
import { McpPanel } from './McpPanel.tsx';
import { SkillsPanel } from './SkillsPanel.tsx';
import { MemoryNavItem, MemoryPanel } from './MemoryPanel.tsx';

/** The Agents screen's selection that shows the shared memory instead of an agent. */
const MEMORY_VIEW = '\u0000memory';
import { Button } from '../kit/button.tsx';
import { confirmAction } from '../kit/confirm.tsx';
import { Input, Textarea } from '../kit/input.tsx';
import { CodeBlock } from '../Markdown.tsx';
import { cn } from '../utils.ts';

const LOCATION_LABEL: Record<AgentLocation, string> = { project: 'this folder', global: 'all folders (global)' };

async function readAgentText(a: AgentInfo): Promise<string> {
  if (a.source === 'built-in') {
    const r = await fetch(a.path);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
  }
  return readText(a.path);
}

/** Restart after a change; returns the rejection text for `file` (or null) and tells the user. */
/** The control of the folder the Agents screen shows. */
const screenControl = () => {
  const s = useAgents.getState();
  return s.folder ? s.controls[s.folder] ?? null : null;
};
const screenProjectAgents = () => {
  const s = useAgents.getState();
  return (s.folder ? s.projectAgents[s.folder] : undefined) ?? { names: [], choice: null };
};

async function restartAfter(reason: string, file: string | null): Promise<string | null | 'cancelled'> {
  const control = screenControl();
  if (!control) return 'The runtime is not running.';
  const r = await control.restart(reason);
  if (r === 'cancelled') return r;
  // Nothing was restarted: say so instead of "Runtime restarted" (review U14).
  if (r === 'busy') return 'The runtime is starting right now; nothing was restarted. Try again in a moment.';
  if (r && file && r.includes(file)) return r;
  useToasts.getState().push({ level: 'success', title: 'Runtime restarted', body: `${reason} Chats now use the new agent definitions.` });
  if (r) useToasts.getState().push({ level: 'warning', title: 'Some agent files were not loaded', body: r.slice(0, 400) });
  return null;
}

/**
 * Writing a project agent is the user's own choice, so it switches this folder's own agents on
 * (review S2). Returns the sentence the confirmation adds when others were switched off.
 */
function folderAgentsNote(): string {
  const { names, choice } = screenProjectAgents();
  return choice === 'deny' && names.length ? ` This also switches this folder's other agents on again (${names.join(', ')}).` : '';
}
async function allowFolderAgents(folder: string, projectDir: string): Promise<void> {
  const cur = screenProjectAgents();
  if (cur.choice === 'allow') return;
  await saveProjectAgents(projectDir, 'allow');
  setFolderAgents(folder, { projectAgents: { ...cur, choice: 'allow' } });
}

/** Shown when the folder has its own agent files: whether they are used, and a switch. */
function FolderAgentsChoice() {
  const control = useAgentControl();
  const { names, choice } = useProjectAgents(control?.folder);
  const [busy, setBusy] = useState(false);
  if (!names.length || !control) return null;
  const used = choice === 'allow';
  const change = async () => {
    const next = used ? 'deny' : 'allow';
    if (next === 'allow') {
      const ok = await confirmAction({
        title: 'Use this folder\'s own agents?',
        body: `${names.join(', ')} from ${join(control.folder, '.dad', 'agents')}. An agent file can replace the default agent and can run commands through hooks without asking you. Use them only if you trust this folder.`,
        confirmLabel: 'Use them',
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      await saveProjectAgents(control.projectDir, next);
      setFolderAgents(control.folder, { projectAgents: { names, choice: next } });
      await log(`agents: folder agents ${next === 'allow' ? 'allowed' : 'denied'} on the Agents screen`);
      await restartAfter(next === 'allow' ? 'This folder\'s own agents are used now.' : 'This folder\'s own agents are no longer used.', null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-1 mb-1 flex flex-col gap-1 rounded-md border p-2 text-[11px]" aria-label="This folder's own agents">
      <span>
        This folder has its own agents ({names.join(', ')}): <strong>{used ? 'used' : 'not used'}</strong>.
      </span>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void change()}>
        {used ? 'Stop using them' : 'Use them'}
      </Button>
    </div>
  );
}

function NewAgentForm({ onDone }: { onDone: () => void }) {
  const control = useAgentControl();
  const agents = useFolderAgents(control?.folder);
  const select = useAgents((s) => s.select);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [kind, setKind] = useState<AgentKind>('single');
  const [location, setLocation] = useState<AgentLocation>('project');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    if (!control) return;
    const n = name.trim();
    const p = agentNameProblem(n, agents.map((a) => a.name));
    if (p) return setProblem(p);
    const dir = agentsDir(location, control.home, control.folder, join);
    const file = join(dir, `${n}.yaml`);
    if (await exists(file)) return setProblem(`${file} already exists.`);
    if (location === 'project') {
      const ok = await confirmAction({
        title: 'Create the agent in this folder?',
        body: `DAD writes ${file}. It creates the .dad folder in your project only when you add a project agent like this.${folderAgentsNote()}`,
        confirmLabel: 'Create',
      });
      if (!ok) return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const text = agentTemplate(n, description, kind);
      const err = await checkAgentText(control.bridge, control.runtime, control.home, n, text, useSettings.getState().settings.genUi.instructions);
      if (err) return setProblem(err);
      await writeText(file, text);
      if (location === 'project') await allowFolderAgents(control.folder, control.projectDir);
      await log(`agents: created ${file}`);
      const r = await restartAfter(`Added the agent “${n}”.`, file);
      if (r && r !== 'cancelled') return setProblem(r);
      select(n);
      onDone();
    } catch (e) {
      // The form never stays busy (review U14).
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-label="New agent" className="flex max-w-xl flex-col gap-3">
      <h3 className="text-[13px] font-semibold">New agent</h3>
      <label className="flex flex-col gap-1 text-xs">
        Name (file name)
        <Input id="agentName" value={name} onChange={(e) => setName(e.target.value)} placeholder="my-agent" autoFocus />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        Description (one line)
        <Input id="agentDescription" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this agent is for" />
      </label>
      <fieldset className="flex flex-wrap gap-4 text-xs">
        <legend className="mb-1">Kind</legend>
        {(['single', 'team'] as const).map((k) => (
          <label key={k} className="flex items-center gap-1.5">
            <input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} aria-label={k === 'single' ? 'Single agent' : 'Team'} />
            {k === 'single' ? 'Single agent' : 'Team (a lead with a worker and a reviewer)'}
          </label>
        ))}
      </fieldset>
      <fieldset className="flex flex-wrap gap-4 text-xs">
        <legend className="mb-1">Where</legend>
        {(['project', 'global'] as const).map((l) => (
          <label key={l} className="flex items-center gap-1.5">
            <input type="radio" name="location" checked={location === l} onChange={() => setLocation(l)} aria-label={l === 'project' ? 'This folder' : 'All folders'} />
            {l === 'project' ? 'This folder (.dad/agents)' : 'All folders (~/.dad/agents)'}
          </label>
        ))}
      </fieldset>
      {problem ? <pre className="whitespace-pre-wrap rounded-md bg-destructive/10 p-2 text-xs text-destructive" role="alert">{problem}</pre> : null}
      <div className="flex gap-2">
        <Button onClick={() => void create()} disabled={busy || !name.trim()}>
          <Plus /> Create
        </Button>
        <Button variant="ghost" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
      </div>
    </section>
  );
}

function AgentDetail({ agent }: { agent: AgentInfo }) {
  const control = useAgentControl();
  const api = useFolderApi(control?.folder);
  const folderDefault = useFolderDefault(control?.folder);
  const select = useAgents((s) => s.select);
  const globalDefault = useSettings((s) => s.settings.defaultAgent);
  const updateSettings = useSettings((s) => s.update);
  const [text, setText] = useState<string | null>(null);
  const [config, setConfig] = useState<AgentFileConfig | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const writable = agent.source !== 'built-in';

  // A restart replaces the api object: reload only the parsed config then, never the editor text.
  useEffect(() => {
    setText(null);
    setEditing(null);
    setProblem(null);
    readAgentText(agent).then(setText, (e) => setProblem(`Could not read the file: ${String(e)}`));
  }, [agent.name, agent.path]);
  useEffect(() => {
    api?.getAgentConfig(agent.name).then(setConfig, () => setConfig(null));
  }, [agent.name, api]);

  const toast = (title: string, body?: string) => useToasts.getState().push({ level: 'info', title, ...(body ? { body } : {}) });
  const guard = async (fn: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await fn();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const customize = (to: AgentLocation) => guard(async () => {
    if (!control || text === null) return;
    const file = join(agentsDir(to, control.home, control.folder, join), `${agent.name}.yaml`);
    if (await exists(file)) throw new Error(`${file} already exists.`);
    const ok = await confirmAction({
      title: `Customize “${agent.name}”?`,
      body: to === 'project'
        ? `DAD copies it to ${file}; the copy is used in this folder instead of the ${agent.source} agent. This is the only case where DAD creates a .dad folder in your project.${folderAgentsNote()}`
        : `DAD copies it to ${file}; the copy is used in every folder instead of the built-in agent.`,
      confirmLabel: 'Customize',
    });
    if (!ok) return;
    await writeText(file, text);
    if (to === 'project') await allowFolderAgents(control.folder, control.projectDir);
    await log(`agents: customized ${agent.name} into ${file}`);
    const r = await restartAfter(`Customized “${agent.name}” for ${LOCATION_LABEL[to]}.`, file);
    if (r && r !== 'cancelled') throw new Error(r);
    select(agent.name);
  });

  /** Checks `next` with docker-agent, replaces the file and restarts; puts the old file back on failure. */
  const saveText = async (next: string, reason: string) => {
    if (!control || text === null) return;
    // 1. docker-agent checks the new text without touching the running runtime.
    const err = await checkAgentText(control.bridge, control.runtime, control.home, agent.name, next, useSettings.getState().settings.genUi.instructions);
    if (err) throw new Error(err);
    // 2. Replace the file and restart; if docker-agent still rejects it, put the old file back.
    await writeText(agent.path, next);
    await log(`agents: saved ${agent.path}`);
    const r = await restartAfter(reason, agent.path);
    if (r === 'cancelled') {
      await writeText(agent.path, text);
      throw new Error('Not saved: the restart was cancelled, so the previous file was put back.');
    }
    if (r) {
      await writeText(agent.path, text);
      await restartAfter(`Put the previous “${agent.name}” back.`, null);
      throw new Error(`docker-agent rejected the file; the previous version is back in place.\n\n${r}`);
    }
    setText(next);
  };

  const save = () => guard(async () => {
    if (editing === null) return;
    await saveText(editing, `Saved “${agent.name}”.`);
    setEditing(null);
  });

  const del = () => guard(async () => {
    const ok = await confirmAction({
      title: `Delete “${agent.name}”?`,
      body: `${agent.path} is deleted.${agent.source === 'project' || agent.source === 'global' ? ' A built-in or global agent of the same name is used again, if there is one.' : ''} Chats that use this agent need another agent before their next message.`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    await remove(agent.path);
    await log(`agents: deleted ${agent.path}`);
    select(null);
    await restartAfter(`Deleted “${agent.name}”.`, null);
  });

  const open = (path: string) => guard(async () => {
    if (!control) return;
    await openWithSystem(control.bridge, path);
    await log(`agents: opened ${path}`);
  });

  const setGlobalDefault = () => guard(async () => {
    await updateSettings({ defaultAgent: agent.name });
    toast(`“${agent.name}” is the default agent`, 'New chats in every folder start with it, unless a folder has its own default.');
  });
  const toggleFolderDefault = () => guard(async () => {
    if (!control) return;
    const next = folderDefault === agent.name ? null : agent.name;
    await saveFolderDefault(control.projectDir, next);
    setFolderAgents(control.folder, { folderDefault: next });
    toast(next ? `“${agent.name}” is this folder's default agent` : 'This folder uses the global default agent again');
  });

  const members = (config?.agents ?? []).map((a) => ({ name: a.Name ?? a.name ?? '?', model: a.model ?? '', subs: a.sub_agents ?? [] }));
  const root = members.find((m) => m.name === 'root') ?? members[0];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4" aria-label={`Agent ${agent.name}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Bot className="size-5 text-muted-foreground" />
        <h2 className="text-[15px] font-semibold">{agent.name}</h2>
        <Badge variant={agent.source === 'built-in' ? 'default' : 'primary'}>{agent.source}</Badge>
        {globalDefault === agent.name ? <Badge variant="outline">default</Badge> : null}
        {folderDefault === agent.name ? <Badge variant="outline">default in this folder</Badge> : null}
      </div>
      <p className="text-[13px]">{agent.description}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        {agent.source !== 'built-in' ? (<><dt className="text-muted-foreground">File</dt><dd className="break-all font-mono">{agent.path}</dd></>) : null}
        <dt className="pt-1 text-muted-foreground">Model</dt>
        <dd><AgentModelMenu agent={agent.name} team={!!root?.subs.length} /></dd>
        {root ? (<><dt className="text-muted-foreground">In the file</dt><dd className="font-mono">{root.model || 'auto'}{root.model === 'auto' || !root.model ? ' (the default model from settings)' : ''}</dd></>) : null}
        {root?.subs.length ? (<><dt className="text-muted-foreground">Sub-agents</dt><dd>{members.filter((m) => m !== root).map((m) => `${m.name} (${m.model || 'auto'})`).join(', ')}</dd></>) : null}
      </dl>
      <div className="flex flex-wrap gap-2">
        {customizeTargets(agent.source).map((to) => (
          <Button key={to} size="sm" variant="outline" disabled={busy || text === null} onClick={() => void customize(to)}>
            <Copy /> {to === 'project' ? 'Customize for this folder' : 'Customize for all folders'}
          </Button>
        ))}
        {writable && editing === null ? (
          <Button size="sm" variant="outline" disabled={busy || text === null} onClick={() => setEditing(text)}>
            <Pencil /> Edit
          </Button>
        ) : null}
        {writable ? (
          <>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void open(agent.path)}>
              <ExternalLink /> Open in editor
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void open(dirname(agent.path))}>
              <FolderOpen /> Reveal folder
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void del()} aria-label={`Delete ${agent.name}`}>
              <Trash2 /> Delete
            </Button>
          </>
        ) : null}
        {globalDefault !== agent.name ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void setGlobalDefault()}>
            <Star /> Make default
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void toggleFolderDefault()}>
          <Star /> {folderDefault === agent.name ? 'Stop being the default in this folder' : 'Default in this folder'}
        </Button>
      </div>
      {problem ? <pre className="max-h-40 shrink-0 overflow-auto whitespace-pre-wrap rounded-md bg-destructive/10 p-2 text-xs text-destructive" role="alert">{problem}</pre> : null}
      {editing === null ? <McpPanel agent={agent.name} config={config} control={control} text={text} writable={writable} saveText={saveText} /> : null}
      {editing === null ? <SkillsPanel agent={agent.name} config={config} control={control} /> : null}
      {editing !== null ? (
        <div className="flex min-h-80 flex-1 flex-col gap-2">
          <Textarea aria-label="Agent YAML" spellCheck={false} wrap="off" className="min-h-80 flex-1 whitespace-pre font-mono text-xs" value={editing} onChange={(e) => setEditing(e.target.value)} />
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={() => void save()}>
              <Save /> Save
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setEditing(null); setProblem(null); }}>
              <X /> Cancel
            </Button>
            <span className="self-center text-[11px] text-muted-foreground">Saving checks the file with docker-agent, then restarts the runtime.</span>
          </div>
        </div>
      ) : text !== null ? (
        <div className="min-h-0 text-xs" aria-label="Agent file">
          <CodeBlock code={text} lang="yaml" />
          {agent.source === 'built-in' ? <InstructionFiles yaml={text} /> : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Under a built-in agent's YAML (milestone 14): the instruction files it names, read-only, as they
 * are staged now, and the switch for the generated-interface instructions.
 */
function InstructionFiles({ yaml }: { yaml: string }) {
  const files = instructionFiles(yaml);
  const instructions = useSettings((s) => s.settings.genUi.instructions);
  const setInstructions = useAgents((s) => s.setInstructions);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    dadFiles(fsStageOps.fetchText, instructions).then(
      (fs) => live && setTexts(Object.fromEntries(fs.map((f) => [`_dad/${f.name}`, f.text]))),
      () => live && setTexts({}),
    );
    return () => {
      live = false;
    };
  }, [instructions]);
  if (!files.length) return null;
  const toggle = async () => {
    if (!setInstructions) return;
    setBusy(true);
    try {
      const r = await setInstructions(!instructions);
      if (r === 'done') useToasts.getState().push({ level: 'success', title: 'Runtimes restarted', body: `The built-in agents now ${!instructions ? 'answer with interfaces where they help' : 'answer in plain Markdown'}.` });
    } catch (e) {
      useToasts.getState().push({ level: 'error', title: 'Not changed', body: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-label="Instruction files" className="mt-3 flex flex-col gap-1.5">
      <h3 className="text-[12px] font-semibold">Instruction files</h3>
      <label className="flex items-center gap-2 text-[12px]">
        <input type="checkbox" role="switch" checked={instructions} disabled={busy || !setInstructions} onChange={() => void toggle()} />
        Built-in agents use generated interfaces
        <span className="text-[11px] text-muted-foreground">(restarts the runtimes)</span>
      </label>
      {files.map((f) => (
        <details key={f} className="rounded-md border px-2 py-1">
          <summary className="cursor-default font-mono text-[11px]">{f}{texts[f] === '' ? ' (empty)' : ''}</summary>
          {texts[f] ? <CodeBlock code={texts[f]} lang="markdown" /> : null}
        </details>
      ))}
    </section>
  );
}

/** The folder the Agents screen works on, chosen among the window's folders (0.4). */
function FolderPicker() {
  const folders = useSettings((s) => s.settings.workspace.folders);
  const folder = useAgents((s) => s.folder);
  const state = useProject(folder)?.state ?? 'stopped';
  if (!folder) return null;
  return (
    <div className="flex flex-col gap-1 px-1 pb-1">
      <label className="flex flex-col gap-0.5 text-[11px] text-muted-foreground">
        Folder
        <select
          aria-label="Agents of folder"
          className="h-7 rounded-md border bg-background px-1 text-[12px] text-foreground"
          value={folder}
          onChange={(e) => {
            useAgents.getState().setFolder(e.target.value);
            void workspaceActions().ensureStarted(e.target.value);
          }}
        >
          {folders.map((f) => (
            <option key={f} value={f} title={f}>
              {basename(f) || f}
            </option>
          ))}
        </select>
      </label>
      {state !== 'running' ? <span className="text-[11px] text-muted-foreground">{state === 'failed' ? 'The runtime of this folder failed; restart it from the folder menu.' : 'Starting the runtime of this folder…'}</span> : null}
    </div>
  );
}

export function AgentsScreen() {
  const control = useAgentControl();
  const folder = useAgents((s) => s.folder);
  const agents = useFolderAgents(folder);
  const selected = useAgents((s) => s.selected);
  const select = useAgents((s) => s.select);
  const defaultAgent = useDefaultAgent(folder);
  const [creating, setCreating] = useState(false);
  const agent = control ? agents.find((a) => a.name === selected) ?? null : null;
  return (
    <div className="flex h-full min-h-0">
      <div className="flex w-60 shrink-0 flex-col gap-1 border-r p-2">
        <FolderPicker />
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[13px] font-semibold">Agents</h2>
          <Button size="sm" variant="outline" onClick={() => { setCreating(true); select(null); }}>
            <Plus /> New agent
          </Button>
        </div>
        <FolderAgentsChoice />
        <nav aria-label="Agent list" className="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
          {agents.map((a) => (
            <button
              key={a.name}
              className={cn('flex flex-col items-start rounded-md px-2 py-1.5 text-left hover:bg-accent', a.name === selected && !creating && 'bg-accent')}
              aria-current={a.name === selected ? 'page' : undefined}
              onClick={() => { setCreating(false); select(a.name); }}
            >
              <span className="flex items-center gap-1.5 text-[13px] font-medium">
                {a.name}
                <Badge variant={a.source === 'built-in' ? 'default' : 'primary'}>{a.source}</Badge>
                {a.name === defaultAgent ? <Badge variant="outline">default</Badge> : null}
              </span>
              <span className="line-clamp-2 text-[11px] text-muted-foreground">{a.description}</span>
            </button>
          ))}
          <div className="mt-1 border-t pt-1">
            <MemoryNavItem active={selected === MEMORY_VIEW && !creating} onClick={() => { setCreating(false); select(MEMORY_VIEW); }} />
          </div>
        </nav>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        {selected === MEMORY_VIEW && !creating ? (
          <MemoryPanel />
        ) : creating ? (
          <div className="overflow-y-auto p-4"><NewAgentForm onDone={() => setCreating(false)} /></div>
        ) : agent ? (
          <AgentDetail key={agent.name + agent.path} agent={agent} />
        ) : (
          <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">Choose an agent on the left, or create one.</div>
        )}
      </div>
    </div>
  );
}
