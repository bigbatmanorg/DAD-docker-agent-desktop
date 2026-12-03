// Message box with Send (Enter), newline (Shift+Enter) and Stop. Written for v0.2; the old
// composer's steer/follow-up modes, attachments, slash commands and model picker are not ported.
import { Send, Square } from 'lucide-react';
import { useState } from 'react';
import { useConversations, type ConversationEntry } from '../../stores/conversations.ts';
import { Kbd } from '../kit/badge.tsx';
import { Button } from '../kit/button.tsx';
import { Textarea } from '../kit/input.tsx';

export function Composer({ entry }: { entry: ConversationEntry }) {
  const [text, setText] = useState('');
  const send = useConversations((s) => s.send);
  const cancel = useConversations((s) => s.cancel);
  const active = !!entry.turn?.active;
  const status = entry.turn?.state.status;
  const submit = () => {
    const t = text.trim();
    if (!t || active) return;
    setText('');
    void send(entry.sessionId, t);
  };
  return (
    <div className="border-t p-3">
      <div className="mx-auto flex max-w-4xl items-end gap-2">
        <Textarea
          aria-label="Message"
          placeholder={active ? 'The agent is working…' : 'Message the agent'}
          rows={2}
          className="max-h-48 min-h-[2.5rem] flex-1 resize-none"
          value={text}
          autoFocus
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            } else if (e.key === 'Escape' && active) {
              e.preventDefault();
              void cancel(entry.sessionId);
            }
          }}
        />
        {active ? (
          <Button variant="destructive" onClick={() => void cancel(entry.sessionId)} disabled={status === 'cancelling'} aria-label="Stop">
            <Square /> Stop
          </Button>
        ) : (
          <Button onClick={submit} disabled={!text.trim()} aria-label="Send">
            <Send /> Send
          </Button>
        )}
      </div>
      <div className="mx-auto mt-1 max-w-4xl text-[11px] text-muted-foreground">
        <Kbd>Enter</Kbd> send · <Kbd>Shift+Enter</Kbd> new line{active ? <> · <Kbd>Esc</Kbd> stop</> : null}
      </div>
    </div>
  );
}
