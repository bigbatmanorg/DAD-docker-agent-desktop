// Choosing the agent of a chat: when creating it ("New chat") and for a chat without a recorded
// agent (architecture section 5: never fall back to the default silently).
import { Bot, Plus } from 'lucide-react';
import { useState } from 'react';
import { useConversations } from '../../stores/conversations.ts';
import { useCurrentFolder, useFolderAgents, type AgentInfo } from '../../stores/runtime.ts';
import { effectiveDefault } from '../../runtime/agent-files.ts';
import { useAgents } from '../../stores/agents.ts';
import { useSettings } from '../../stores/settings.ts';
import { Badge } from '../kit/badge.tsx';
import { Button } from '../kit/button.tsx';

/** Default agent first, then the rest by name. */
export function orderedAgents(agents: AgentInfo[], defaultAgent: string): AgentInfo[] {
  return [...agents].sort((a, b) => (a.name === defaultAgent ? -1 : b.name === defaultAgent ? 1 : a.name.localeCompare(b.name)));
}

function AgentRow({ a, isDefault }: { a: AgentInfo; isDefault: boolean }) {
  return (
    <div className="flex min-w-0 flex-col">
      <div className="flex items-center gap-1.5 font-medium">
        {a.name}
        <Badge variant={a.source === 'built-in' ? 'default' : 'primary'}>{a.source}</Badge>
        {isDefault ? <Badge variant="outline">default</Badge> : null}
      </div>
      <div className="line-clamp-2 text-[11px] text-muted-foreground">{a.description}</div>
    </div>
  );
}

/** The default agent of a folder (project.json), else the global one (settings). */
export function useDefaultAgent(folderPath?: string | null): string {
  const current = useCurrentFolder();
  const agents = useFolderAgents(folderPath ?? current);
  const global = useSettings((s) => s.settings.defaultAgent);
  const folder = useAgents((s) => s.folderDefault);
  return effectiveDefault(folder, global, agents.map((a) => a.name));
}

export function NewChatButton({ folder: folderProp }: { folder?: string } = {}) {
  const current = useCurrentFolder();
  const folder = folderProp ?? current;
  const agents = useFolderAgents(folder);
  const defaultAgent = useDefaultAgent(folder);
  const create = useConversations((s) => s.createSession);
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-1">
      <Button className="w-full" disabled={!agents.length} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Plus /> New chat
      </Button>
      {open ? (
        <div role="group" aria-label="Choose the agent for the new chat" className="flex flex-col gap-0.5 rounded-md border bg-popover p-1">
          <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">Choose the agent for the new chat</div>
          {orderedAgents(agents, defaultAgent).map((a) => (
            <button
              key={a.name}
              className="rounded-sm px-2 py-1.5 text-left hover:bg-accent focus-visible:bg-accent"
              onClick={() => {
                setOpen(false);
                useAgents.getState().setView('chats');
                if (folder) void create(folder, a.name);
              }}
            >
              <AgentRow a={a} isDefault={a.name === defaultAgent} />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Shown in place of the composer while the chat has no agent (or its agent is gone). */
export function ChooseAgent({ sessionId, folder }: { sessionId: string; folder: string }) {
  const agents = useFolderAgents(folder);
  const defaultAgent = useDefaultAgent(folder);
  const recorded = useConversations((s) => s.folders[folder]?.chats[sessionId]?.agent);
  const setAgent = useConversations((s) => s.setAgent);
  const [busy, setBusy] = useState(false);
  return (
    <div className="border-t p-3">
      <div className="mx-auto flex max-w-4xl flex-col gap-2">
        <p className="flex items-center gap-1.5 text-[13px]">
          <Bot className="size-4" />
          {recorded ? `The agent “${recorded}” of this chat no longer exists. Choose the agent for the next message:` : 'Choose the agent for this chat:'}
        </p>
        <div className="flex flex-wrap gap-2">
          {orderedAgents(agents, defaultAgent).map((a) => (
            <Button
              key={a.name}
              variant="outline"
              className="h-auto max-w-72 justify-start px-3 py-1.5 text-left"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void setAgent(sessionId, a.name).finally(() => setBusy(false));
              }}
            >
              <AgentRow a={a} isDefault={a.name === defaultAgent} />
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}
