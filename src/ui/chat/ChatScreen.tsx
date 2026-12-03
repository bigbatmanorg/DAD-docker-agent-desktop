// Chat screen: this folder's chats on the left, the selected conversation on the right.
import { AlertTriangle, Bot, MessagesSquare, RefreshCw, Settings as Gear } from 'lucide-react';
import { useAgents } from '../../stores/agents.ts';
import { AgentsScreen } from '../agents/AgentsScreen.tsx';
import { basename } from '../../platform/paths.ts';
import { useConversations } from '../../stores/conversations.ts';
import { useRuntime } from '../../stores/runtime.ts';
import { useSettings, type Provider } from '../../stores/settings.ts';
import { useStartup } from '../../stores/startup.ts';
import { Button } from '../kit/button.tsx';
import { Dialog, DialogContent, DialogTitle } from '../kit/dialog.tsx';
import { TooltipProvider } from '../kit/menu.tsx';
import { EmptyState } from '../kit/misc.tsx';
import { ProviderSetup } from '../setup/ProviderSetup.tsx';
import { NewChatButton } from './AgentPicker.tsx';
import { ConversationView } from './ConversationView.tsx';
import { SessionList } from './SessionList.tsx';

export interface ChatScreenProps {
  onReloadAgents(): void;
  onOpenSetup(): void;
  onCloseSetup(): void;
  onSaveProvider(provider: Provider, key: { name: string; value: string } | null): Promise<void>;
}

export function ChatScreen(props: ChatScreenProps) {
  const folder = useRuntime((s) => s.folder);
  const stopped = useRuntime((s) => s.stopped);
  const selected = useConversations((s) => s.selected);
  const createError = useConversations((s) => s.createError);
  const setupOpen = useStartup((s) => s.setupOpen);
  const savedKeys = useStartup((s) => s.savedKeys);
  const provider = useSettings((s) => s.settings.provider);
  const view = useAgents((s) => s.view);
  const setView = useAgents((s) => s.setView);
  return (
    <TooltipProvider delayDuration={400}>
      <div className="flex h-full">
        <aside className="flex w-64 shrink-0 flex-col gap-2 border-r bg-sidebar p-2">
          <div className="flex items-center gap-1">
            <div className="min-w-0 flex-1 px-1">
              <div className="truncate text-[13px] font-semibold" title={folder ?? ''}>{folder ? basename(folder) || folder : ''}</div>
              <div className="truncate font-mono text-[10px] text-muted-foreground" title={folder ?? ''}>{folder}</div>
            </div>
            <Button size="icon-sm" variant={view === 'agents' ? 'secondary' : 'ghost'} aria-label="Agents" title="Agents" aria-pressed={view === 'agents'} onClick={() => setView(view === 'agents' ? 'chats' : 'agents')}>
              <Bot />
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label="Reload agents" title="Reload agents" onClick={props.onReloadAgents}>
              <RefreshCw />
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label="Settings" title="Provider settings" onClick={props.onOpenSetup}>
              <Gear />
            </Button>
          </div>
          <NewChatButton />
          {createError ? <div className="rounded bg-destructive/10 px-2 py-1 text-xs text-destructive" role="alert">{createError}</div> : null}
          <SessionList />
        </aside>
        <main className="flex min-w-0 flex-1 flex-col">
          {stopped ? (
            <div className="flex items-center gap-2 border-b border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
              <AlertTriangle className="size-4 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="font-semibold">The runtime stopped.</span> {stopped}
              </span>
              <Button size="sm" onClick={props.onReloadAgents}>
                <RefreshCw /> Restart
              </Button>
            </div>
          ) : null}
          <div className="min-h-0 flex-1">
          {view === 'agents' ? (
            <AgentsScreen />
          ) : selected ? (
            <ConversationView key={selected} sessionId={selected} />
          ) : (
            <EmptyState icon={<MessagesSquare />} title="No chat selected">
              Choose a chat on the left, or start one with “New chat”.
            </EmptyState>
          )}
          </div>
        </main>
      </div>
      <Dialog open={setupOpen} onOpenChange={(o) => (o ? props.onOpenSetup() : props.onCloseSetup())}>
        <DialogContent wide>
          <DialogTitle className="sr-only">Provider settings</DialogTitle>
          <ProviderSetup initial={provider} savedKeys={savedKeys} onSave={props.onSaveProvider} onCancel={props.onCloseSetup} />
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}
