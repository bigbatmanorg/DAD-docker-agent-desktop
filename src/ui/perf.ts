// A measuring probe for the checks of roadmap 0.5 milestone 13 (compact activity view), on only
// with DAD_PERF=1: while a chat's turn runs it records the time between animation frames; a few
// seconds after the turn ends it logs one line with the longest frame, the frames over 50 ms, the
// conversation's rows (all, and rendered by the virtualizer), its height and its DOM elements. Nothing else is recorded or sent anywhere.
import { useConversations } from '../stores/conversations.ts';
import { useSettings } from '../stores/settings.ts';

export function startPerfProbe(write: (line: string) => void): void {
  let frames: number[] = [];
  let recording = false;
  let last = 0;
  const tick = (t: number) => {
    if (recording && last) frames.push(t - last);
    last = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  let wasActive = false;
  useConversations.subscribe((s) => {
    const active = Object.values(s.open).some((e) => e.turn?.active);
    if (active && !wasActive) {
      frames = [];
      recording = true;
    }
    if (!active && wasActive) {
      // Measure until the activity has settled (hold and collapse), then report.
      setTimeout(() => {
        recording = false;
        const log = document.querySelector('[aria-label="Conversation"]');
        const longest = frames.reduce((m, f) => Math.max(m, f), 0);
        const mode = useSettings.getState().settings.chatView.mode;
        write(`perf: mode=${mode} frames=${frames.length} longest=${longest.toFixed(1)}ms over50=${frames.filter((f) => f > 50).length} rows=${log?.getAttribute('data-rows') ?? 0} rendered=${log?.querySelectorAll('[data-index]').length ?? 0} height=${log?.scrollHeight ?? 0}px dom=${log?.querySelectorAll('*').length ?? 0}`);
      }, 3000);
    }
    wasActive = active;
  });
}
