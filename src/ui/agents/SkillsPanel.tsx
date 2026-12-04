// Skills of an agent (roadmap 0.5 milestone 12), on the Agents screen, in part from
// apps/desktop/src/features/skills/ (old project, MIT): which team member uses which skills (the
// resolved config, read-only), the skills docker-agent finds for this folder (`dad-bridge skills`),
// a skill's SKILL.md (frontmatter and sanitized Markdown, never run), editing a local SKILL.md and
// "New skill" in a local skill folder docker-agent searches, and skill tools seen in open chats.
// Writes go through a temporary file and a rename, so a SKILL.md that is a link is replaced, not
// followed.
import { BookOpen, FilePlus, Pencil, RefreshCw, Save, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { AgentFileConfig } from '../../client/api.ts';
import { log } from '../../log.ts';
import { getEnv } from '../../platform/env.ts';
import { exists, fileSize, mkdirp, readText, writeText } from '../../platform/fs.ts';
import { dirname, join } from '../../platform/paths.ts';
import { listSkills } from '../../runtime/agent-ops.ts';
import { homeVar, newSkillFile, newSkillPath, newSkillProblem, parseSkills, skillRoots, skillScope, skillsUse, skillUses, splitFrontmatter, withLineEnds, type AgentSkills, type SkillInfo, type SkillRoot, type SkillScope } from '../../runtime/skills.ts';
import type { AgentControl } from '../../stores/agents.ts';
import { chatInfo, errText, useConversations, visibleItems } from '../../stores/conversations.ts';
import { useToasts } from '../../stores/toasts.ts';
import { Markdown } from '../Markdown.tsx';
import { Badge } from '../kit/badge.tsx';
import { Button } from '../kit/button.tsx';
import { confirmAction } from '../kit/confirm.tsx';
import { Input, Label, Textarea } from '../kit/input.tsx';
import { Select, Spinner } from '../kit/misc.tsx';
import { engine, stagedFile } from './McpPanel.tsx';

const SKILL_MAX = 1024 * 1024;
const SCOPE: Record<SkillScope, string> = { project: 'this folder', global: 'your home folder', remote: 'remote (cached copy)', inline: 'in the agent file', other: 'elsewhere' };

interface Open { agent: string; skill: SkillInfo; scope: SkillScope; text: string; crlf: boolean }

function NewSkillForm({ roots, taken, onCreate, onCancel }: { roots: SkillRoot[]; taken: string[]; onCreate(root: string, name: string, description: string): Promise<void>; onCancel(): void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [root, setRoot] = useState(roots[0]?.dir ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = newSkillProblem(name, description, taken);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onCreate(root, name, description);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2 rounded-md border p-3 text-xs" role="group" aria-label="New skill">
      <div className="grid grid-cols-2 gap-2 max-md:grid-cols-1">
        <div className="flex flex-col gap-1">
          <Label>Name (the folder name)</Label>
          <Input aria-label="Skill name" value={name} onChange={(e) => setName(e.target.value)} placeholder="release-notes" />
        </div>
        <div className="flex flex-col gap-1">
          <Label>Where</Label>
          <Select value={root} onValueChange={setRoot} options={roots.map((r) => ({ value: r.dir, label: `${r.dir} (${r.scope === 'project' ? 'this folder' : 'all folders'})` }))} ariaLabel="Skill folder" />
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <Label>Description (the model reads it to decide when the skill applies)</Label>
        <Input aria-label="Skill description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Write release notes from the changes since the last tag" />
      </div>
      {error ? <pre role="alert" className="whitespace-pre-wrap rounded-md bg-destructive/10 p-2 text-destructive">{error}</pre> : null}
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={busy || !!problem || !root} onClick={() => void submit()}>
          {busy ? <Spinner /> : <FilePlus />} Create skill
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          <X /> Cancel
        </Button>
        <span className="text-[11px] text-muted-foreground">{problem ?? `Creates ${newSkillPath(root, name)}`}</span>
      </div>
    </div>
  );
}

export function SkillsPanel({ agent, config, control }: { agent: string; config: AgentFileConfig | null; control: AgentControl | null }) {
  const members = (config?.agents ?? []).map((a) => ({ name: a.Name ?? a.name ?? '?', use: skillsUse(a.skills) }));
  const enabled = members.some((m) => m.use.enabled);
  const [home, setHome] = useState('');
  const [list, setList] = useState<AgentSkills[] | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const folder = control?.folder ?? '';
  const cacheDir = control ? join(control.home, 'engine', 'cache') : '';
  const roots = useMemo(() => (folder ? skillRoots(folder, home) : []), [folder, home]);
  const scopeOf = (s: SkillInfo) => skillScope(s.path, roots, cacheDir);

  useEffect(() => {
    void getEnv(homeVar()).then(setHome, () => setHome(''));
  }, []);
  useEffect(() => {
    setList(null);
    setOpen(null);
    setDraft(null);
    setCreating(false);
  }, [agent, folder]);

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const load = async (): Promise<AgentSkills[]> => {
    if (!control) return [];
    const next = parseSkills(await listSkills(control.bridge, { ...(await engine(control)), file: await stagedFile(control, agent) }));
    setList(next);
    await log(`skills: listed the skills of ${agent} (${next.reduce((n, a) => n + a.skills.length, 0)})`);
    return next;
  };
  const show = (member: string, s: SkillInfo) => run('open', async () => {
    if (draft !== null && !(await confirmAction({ title: 'Discard the unsaved changes?', body: 'Your edits to SKILL.md are not saved.', confirmLabel: 'Discard', destructive: true }))) return;
    setDraft(null);
    const scope = scopeOf(s).scope;
    if (!s.path) {
      setOpen({ agent: member, skill: s, scope, text: '', crlf: false });
      return;
    }
    if ((await fileSize(s.path)) > SKILL_MAX) throw new Error('This SKILL.md is larger than 1 MB; DAD does not show it.');
    const raw = await readText(s.path);
    setOpen({ agent: member, skill: s, scope, text: raw.replace(/\r\n/g, '\n'), crlf: raw.includes('\r\n') });
  });
  const save = () => run('save', async () => {
    if (!open?.skill.path || draft === null) return;
    // Checked again right before writing: only a local SKILL.md docker-agent reported.
    const { root } = scopeOf(open.skill);
    if (!root) throw new Error('Only a local SKILL.md can be edited here.');
    if (!(await exists(open.skill.path))) throw new Error('The skill file no longer exists.');
    await writeText(open.skill.path, withLineEnds(draft, open.crlf));
    await log(`skills: saved ${open.skill.path}`);
    setOpen({ ...open, text: draft });
    setDraft(null);
    const again = (await load()).flatMap((a) => a.skills).find((s) => s.path === open.skill.path);
    useToasts.getState().push(
      again
        ? { level: 'success', title: 'SKILL.md saved', body: `docker-agent reads it as “${again.name}”: ${again.description}` }
        : { level: 'warning', title: 'SKILL.md saved, but docker-agent no longer lists it', body: 'A skill needs a frontmatter block with a description.' },
    );
  });
  const create = async (root: string, name: string, description: string) => {
    if (!roots.some((r) => r.dir === root)) throw new Error('Choose one of the skill folders listed.');
    const dir = join(root, name);
    if (await exists(dir)) throw new Error(`${dir} already exists.`);
    const path = newSkillPath(root, name);
    await mkdirp(dirname(path));
    await writeText(path, newSkillFile(name, description));
    await log(`skills: created ${path}`);
    setCreating(false);
    const all = await load();
    const found = all.flatMap((a) => a.skills.map((s) => ({ agent: a.agent, s }))).find((x) => x.s.path === path || x.s.name === name);
    if (found) await show(found.agent, found.s);
    useToasts.getState().push(
      found
        ? { level: 'success', title: `Skill “${name}” created`, body: 'New chats of agents that use local skills can read it.' }
        : { level: 'warning', title: `Skill “${name}” created`, body: 'docker-agent does not list it for this agent (does the agent use local skills, or filter them by name?).' },
    );
  };

  // Writable places to create a skill: the standard project and home folders, plus every local
  // folder a reported skill lives in.
  const newRoots = useMemo(() => {
    const out: SkillRoot[] = roots.filter((r) => r.dir === join(folder, '.agents', 'skills') || (home && r.dir === join(home, '.agents', 'skills')));
    for (const s of (list ?? []).flatMap((a) => a.skills)) {
      const r = skillScope(s.path, roots, cacheDir).root;
      if (r && !out.some((o) => o.dir === r.dir)) out.push(r);
    }
    return out.sort((a, b) => (a.scope === b.scope ? 0 : a.scope === 'project' ? -1 : 1));
  }, [roots, list, folder, home, cacheDir]);
  const taken = (list ?? []).flatMap((a) => a.skills.map((s) => s.name));

  const openChats = useConversations((s) => s.open);
  const uses = useMemo(
    () => skillUses(Object.values(openChats).filter((e) => e.folder === folder).map((e) => ({ id: e.sessionId, items: visibleItems(e) }))),
    [openChats, folder],
  );

  const fm = open ? splitFrontmatter(open.text) : null;
  const editable = open ? open.scope === 'project' || open.scope === 'global' : false;
  return (
    <section aria-label="Skills" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-[13px] font-semibold">Skills</h3>
        <Button size="sm" variant="outline" disabled={!!busy || !control} onClick={() => void run('list', async () => void (await load()))}>
          {busy === 'list' ? <Spinner /> : list ? <RefreshCw /> : <BookOpen />} {list ? 'List skills again' : 'Show skills'}
        </Button>
        {list && !creating && newRoots.length ? (
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setCreating(true)}>
            <FilePlus /> New skill
          </Button>
        ) : null}
      </div>
      <ul aria-label="Skills in the agent file" className="flex flex-col gap-0.5 text-xs">
        {members.map((m) => (
          <li key={m.name}>
            {members.length > 1 ? <span className="font-medium">{m.name}: </span> : null}
            {!m.use.enabled ? (
              <span className="text-muted-foreground">uses no skills (turn them on with <span className="font-mono">skills: true</span> in the YAML)</span>
            ) : (
              <span>
                skills from {m.use.sources.map((s) => (s === 'local' ? 'local folders' : s)).join(', ') || 'the agent file only'}
                {m.use.include.length ? <>, only <span className="font-mono">{m.use.include.join(', ')}</span></> : null}
                {m.use.inline.length ? <>, defined in the file: <span className="font-mono">{m.use.inline.join(', ')}</span></> : null}
              </span>
            )}
          </li>
        ))}
      </ul>
      {busy === 'list' ? <p className="text-xs text-muted-foreground">Asking docker-agent which skills it finds for this folder…</p> : null}
      {error ? <pre role="alert" className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-destructive/10 p-2 text-xs text-destructive">{error}</pre> : null}
      {list
        ? list.filter((a) => members.length <= 1 || a.skills.length).map((a) => (
            <div key={a.agent} className="flex flex-col gap-1 text-xs">
              {members.length > 1 ? <div className="font-medium">{a.agent}</div> : null}
              {a.skills.length ? (
                <ul aria-label={`Skills of ${a.agent}`} className="flex flex-col gap-0.5">
                  {a.skills.map((s) => (
                    <li key={s.name} className="flex items-baseline gap-2">
                      <button type="button" className="font-mono text-primary underline-offset-2 hover:underline" aria-label={`Skill ${s.name}`} onClick={() => void show(a.agent, s)}>
                        {s.name}
                      </button>
                      {s.forked ? <Badge variant="outline">runs as a sub-agent</Badge> : null}
                      <Badge variant="outline">{SCOPE[scopeOf(s).scope]}</Badge>
                      <span className="min-w-0 truncate text-muted-foreground" title={s.description}>{s.description}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="text-muted-foreground">{enabled ? 'docker-agent finds no skill for this agent in this folder.' : 'No skills.'}</div>
              )}
            </div>
          ))
        : null}
      {creating ? <NewSkillForm roots={newRoots} taken={taken} onCreate={create} onCancel={() => setCreating(false)} /> : null}
      {open && fm ? (
        <div className="flex flex-col gap-2 rounded-md border p-3 text-xs" role="group" aria-label={`SKILL.md of ${open.skill.name}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{open.skill.name}</span>
            <span className="min-w-0 break-all font-mono text-[11px] text-muted-foreground">{open.skill.path ?? 'defined in the agent file'}</span>
            <span className="ml-auto flex gap-1">
              {editable && draft === null ? (
                <Button size="sm" variant="outline" aria-label="Edit SKILL.md" disabled={!!busy} onClick={() => setDraft(open.text)}>
                  <Pencil /> Edit
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => (draft === null ? setOpen(null) : setDraft(null))}>
                <X /> {draft === null ? 'Close' : 'Cancel'}
              </Button>
            </span>
          </div>
          {draft !== null ? (
            <>
              <Textarea aria-label="SKILL.md text" rows={16} value={draft} onChange={(e) => setDraft(e.target.value)} className="font-mono text-xs" spellCheck={false} />
              <div className="flex items-center gap-2">
                <Button size="sm" disabled={!!busy || draft === open.text} onClick={() => void save()}>
                  {busy === 'save' ? <Spinner /> : <Save />} Save skill
                </Button>
                <span className="text-[11px] text-muted-foreground">Saved through a temporary file{open.crlf ? ', with Windows line ends as before' : ''}; then docker-agent lists the skills again.</span>
              </div>
            </>
          ) : open.skill.path ? (
            <>
              {!fm.found ? <p className="text-warning">This file has no frontmatter block; docker-agent ignores it.</p> : null}
              {fm.entries.length ? (
                <dl aria-label="Frontmatter" className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5">
                  {fm.entries.map(([k, v], i) => (
                    <div key={`${k}${i}`} className="contents">
                      <dt className="font-mono text-muted-foreground">{k}</dt>
                      <dd className="whitespace-pre-wrap break-words">{v}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              <div className="max-h-96 overflow-auto rounded-md border p-2">
                <Markdown text={fm.body} />
              </div>
              {!editable ? <p className="text-[11px] text-muted-foreground">{open.scope === 'remote' ? 'A cached copy of a remote skill: change it at its source.' : 'DAD edits only SKILL.md files in the local skill folders docker-agent searches.'}</p> : null}
            </>
          ) : (
            <p className="text-muted-foreground">{open.skill.description} — defined in the agent file; edit it in the YAML.</p>
          )}
        </div>
      ) : null}
      {uses.length ? (
        <div className="flex flex-col gap-0.5 text-xs">
          <div className="font-medium">Used in open chats</div>
          <ul aria-label="Skill use in open chats" className="flex flex-col gap-0.5">
            {uses.slice(0, 50).map((u) => (
              <li key={`${u.chat}${u.id}`} className="flex gap-2">
                <span className="font-mono">{u.skill}</span>
                <span className="text-muted-foreground">{u.how === 'read' ? 'read' : u.how === 'file' ? `read the file ${u.detail ?? ''}` : 'ran as a sub-agent'}</span>
                <span className="min-w-0 truncate">in “{chatInfo(u.chat)?.title || 'Untitled chat'}”{u.agent ? ` by ${u.agent}` : ''}</span>
                <span className="text-muted-foreground">{u.status}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
