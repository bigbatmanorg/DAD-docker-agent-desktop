// "Update available" (roadmap 0.3 milestone 5): shown when a check while running found a newer
// release. Applying restarts the window into the new version; with other DAD windows open it says
// they must be closed first.
import { ArrowUpCircle } from 'lucide-react';
import { useUpdate } from '../../stores/update.ts';
import { Button } from '../kit/button.tsx';

export function UpdateButton({ onApply }: { onApply(): void }) {
  const offer = useUpdate((s) => s.offer);
  const busy = useUpdate((s) => s.busy);
  if (!offer) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      className="w-full border-primary text-primary"
      disabled={busy}
      onClick={onApply}
      aria-label={`Update to ${offer.to}`}
      title={offer.blockedByWindows ? 'Other DAD windows are open: close them first, or close this window last.' : 'Restart this window into the new version'}
    >
      <ArrowUpCircle /> {busy ? 'Updating…' : `Update available: ${offer.to}`}
    </Button>
  );
}
