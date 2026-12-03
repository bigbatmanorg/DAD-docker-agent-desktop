// Message box. Idle: Send (Enter), new line (Shift+Enter). While a turn runs the box stays usable:
// Queue (Enter) runs the message after the turn (POST /followup), Steer hands it to the agent at its
// next step (POST /steer), Stop (Esc) ends the turn. Files are attached through the native dialog or
// by pasting an image (roadmap 0.3 milestone 2); the composer of the old project was the model.
import { ArrowUp, ListPlus, Navigation, Plus, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { attachmentName, checkRequestBudget, MAX_FILE_BYTES, prepareAttachment, type PreparedAttachment } from '../../client/attachments.ts';
import { log } from '../../log.ts';
import { pickFiles } from '../../platform/dialogs.ts';
import { readBytes } from '../../platform/fs.ts';
import { useConversations, type ComposeMode, type ConversationEntry } from '../../stores/conversations.ts';
import { Button } from '../kit/button.tsx';
import { Textarea } from '../kit/input.tsx';
import { AttachmentChips } from './AttachmentChips.tsx';

export function Composer({ entry }: { entry: ConversationEntry }) {
  // Unsent text and attachments are kept per chat across chat switches (review U7); a branched
  // chat starts with the message it was branched at.
  const [text, setText] = useState(() => useConversations.getState().drafts[entry.sessionId]?.text ?? '');
  const [files, setFiles] = useState<PreparedAttachment[]>(() => useConversations.getState().drafts[entry.sessionId]?.files ?? []);
  useEffect(() => {
    useConversations.getState().setDraft(entry.sessionId, { text, files });
  }, [entry.sessionId, text, files]);
  const [problem, setProblem] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const send = useConversations((s) => s.send);
  const cancel = useConversations((s) => s.cancel);
  const active = !!entry.turn?.active;
  const status = entry.turn?.state.status;

  const add = (name: string, bytes: Uint8Array) => {
    const r = prepareAttachment(name, bytes);
    if (!r.ok) return setProblem(`${r.name}: ${r.reason}`);
    setFiles((f) => [...f, r.attachment]);
  };
  const attach = async () => {
    setProblem(null);
    try {
      for (const path of await pickFiles()) {
        const name = attachmentName(path);
        try {
          add(name, await readBytes(path, MAX_FILE_BYTES));
        } catch (e) {
          setProblem(`${name}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } catch (e) {
      setProblem(`Could not open the file dialog: ${e instanceof Error ? e.message : String(e)}`);
      await log(`composer: file dialog failed: ${String(e)}`);
    }
  };
  const onPaste = (e: React.ClipboardEvent) => {
    const images = [...e.clipboardData.items].filter((i) => i.kind === 'file' && i.type.startsWith('image/'));
    if (!images.length) return;
    e.preventDefault();
    setProblem(null);
    for (const item of images) {
      const f = item.getAsFile();
      if (f) void f.arrayBuffer().then((b) => add(f.name && f.name !== 'image.png' ? f.name : `pasted-image.${item.type.split('/')[1] ?? 'png'}`, new Uint8Array(b)));
    }
  };
  const submit = (mode: ComposeMode) => {
    const t = text.trim();
    if (!t && !files.length) return;
    if (mode === 'run' && active) return;
    const over = checkRequestBudget(files, new TextEncoder().encode(t).length);
    if (over) return setProblem(over);
    setText('');
    setFiles([]);
    setProblem(null);
    box.current?.focus(); // after a click on Steer or Queue, typing continues in the box
    void send(entry.sessionId, t, { mode, parts: files.map((f) => f.part) });
  };
  const empty = !text.trim() && !files.length;
  // The box grows with its text up to max-h-48 (WebKitGTK has no field-sizing).
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
  const hasImage = files.some((f) => f.kind === 'image');
  return (
    <div className="px-3 pb-3 pt-2">
      <div className="mx-auto flex max-w-4xl flex-col gap-1.5">
        <AttachmentChips items={files.map((f) => ({ name: f.name, kind: f.kind, size: f.size, ...(f.kind === 'image' ? { url: (f.part.image_url?.url ?? '') } : {}) }))} onRemove={(i) => setFiles((f) => f.filter((_, j) => j !== i))} />
        {problem ? <div className="text-[11px] text-destructive" role="alert">{problem}</div> : null}
        {hasImage ? <div className="text-[11px] text-muted-foreground">Images reach the model only when docker-agent knows the model accepts images; otherwise it leaves them out.</div> : null}
        <div className="flex items-end gap-1 rounded-2xl border border-input bg-muted/40 p-1.5 focus-within:border-ring">
          <Button variant="ghost" size="icon" className="shrink-0 rounded-full" aria-label="Attach files" title="Attach files (or paste an image)" onClick={() => void attach()}>
            <Plus />
          </Button>
          <Textarea
            ref={box}
            aria-label="Message"
            placeholder={active ? 'Enter to queue · Esc to stop' : 'Message the agent'}
            title={active ? 'Enter queues the message for after this turn; Steer hands it to the agent at its next step' : 'Enter sends · Shift+Enter new line'}
            rows={1}
            className="max-h-48 overflow-y-auto min-h-8 flex-1 border-0 bg-transparent px-1.5 py-1.5 text-[14px] focus-visible:outline-none"
            value={text}
            autoFocus
            onChange={(e) => setText(e.target.value)}
            onPaste={onPaste}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit(active ? 'queue' : 'run');
              } else if (e.key === 'Escape' && active) {
                e.preventDefault();
                void cancel(entry.sessionId);
              }
            }}
          />
          {active ? (
            <>
              {!empty ? (
                <>
                  <Button variant="ghost" size="icon" className="shrink-0 rounded-full" onClick={() => submit('steer')} aria-label="Steer" title="Steer: the agent reads this at its next step">
                    <Navigation />
                  </Button>
                  <Button variant="ghost" size="icon" className="shrink-0 rounded-full" onClick={() => submit('queue')} aria-label="Queue" title="Queue: runs after the current turn (Enter)">
                    <ListPlus />
                  </Button>
                </>
              ) : null}
              <Button variant="ghost" size="icon" className="shrink-0 rounded-full" onClick={() => void cancel(entry.sessionId)} disabled={status === 'cancelling'} aria-label="Stop" title="Stop (Esc)">
                <Square className="fill-current" />
              </Button>
            </>
          ) : (
            <Button size="icon" className="shrink-0 rounded-full" onClick={() => submit('run')} disabled={empty} aria-label="Send" title="Send (Enter)">
              <ArrowUp />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
