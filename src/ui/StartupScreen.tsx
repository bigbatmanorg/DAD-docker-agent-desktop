import { useStartup } from '../stores/startup.ts';

function mb(n: number): string {
  return (n / 1e6).toFixed(1);
}

export function StartupScreen(props: { onRetry: () => void; onOpenFolder: () => void; version: string }) {
  const s = useStartup();
  const pct = s.progress && s.progress.total > 0 ? Math.min(100, (100 * s.progress.received) / s.progress.total) : null;
  return (
    <main className="mx-auto flex h-full max-w-2xl flex-col justify-center gap-5 p-8">
      <header>
        <h1 className="text-2xl font-semibold">
          DAD <span className="text-sm font-normal text-muted-foreground">v{props.version}</span>
        </h1>
        <p className="text-muted-foreground">Docker Agent Desktop</p>
      </header>

      {s.folder && (
        <section>
          <div className="text-xs uppercase tracking-wide text-muted-foreground">Folder</div>
          <code className="break-all">{s.folder}</code>
        </section>
      )}

      {s.phase === 'folder' && (
        <section className="flex flex-col items-start gap-3">
          {s.folderProblem && <p className="text-destructive">{s.folderProblem}</p>}
          <p>Choose the folder to work in.</p>
          <button
            className="rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground hover:opacity-90"
            onClick={props.onOpenFolder}
          >
            Open folder…
          </button>
        </section>
      )}

      {(s.phase === 'update' || s.phase === 'provision' || s.phase === 'starting') && (
        <section className="flex flex-col gap-2" aria-live="polite">
          <p>{s.step}</p>
          {s.progress && (
            <>
              <div className="h-2 w-full overflow-hidden rounded bg-muted">
                <div className="h-full bg-primary transition-[width]" style={{ width: `${pct ?? 0}%` }} />
              </div>
              <p className="text-xs text-muted-foreground">
                {mb(s.progress.received)} MB{s.progress.total ? ` of ${mb(s.progress.total)} MB` : ''}
              </p>
            </>
          )}
        </section>
      )}

      {s.phase === 'error' && (
        <section className="flex flex-col items-start gap-3 rounded-md border border-destructive/50 p-4">
          <p className="font-medium text-destructive">Start-up failed</p>
          <pre className="max-h-64 w-full overflow-auto whitespace-pre-wrap text-xs">{s.error}</pre>
          <button
            className="rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground hover:opacity-90"
            onClick={props.onRetry}
          >
            Retry
          </button>
        </section>
      )}

      {s.phase === 'running' && (
        <section className="flex flex-col gap-2">
          <p className="font-medium text-success">Runtime ready · docker-agent {s.tag}</p>
          <div className="text-xs uppercase tracking-wide text-muted-foreground">Agents</div>
          <ul className="flex flex-col gap-1">
            {s.agents.map((a) => (
              <li key={a.name} className="rounded-md border border-border p-2">
                <div className="font-medium">{a.name}</div>
                <div className="text-muted-foreground">{a.description}</div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {s.updateText && <footer className="text-xs text-muted-foreground">{s.updateText}</footer>}
    </main>
  );
}
