// Starts and stops dad-bridge, which starts and stops docker-agent (architecture sections 3 and 6).
import { log } from '../log.ts';
import { hostPid } from '../platform/env.ts';
import { exists, mkdirp } from '../platform/fs.ts';
import { join } from '../platform/paths.ts';
import { spawnHelper, type HelperProcess } from '../platform/proc.ts';

export type SupervisorState = 'stopped' | 'starting' | 'running' | 'stopping' | 'failed';
export interface Endpoint { baseUrl: string; token: string }

export interface SupervisorOptions {
  bridge: string;
  runtime: string;
  home: string;
  /** projects/<key> folder of the open folder */
  projectDir: string;
  /** canonical folder string */
  folder: string;
  env: Record<string, string>;
  onChange?: (s: Supervisor) => void;
}

const STOP_LIMIT_MS = 8000;
const READY_LIMIT_MS = 45_000; // helper waits 30 s for docker-agent; leave room for its own start

export class Supervisor {
  state: SupervisorState = 'stopped';
  endpoint: Endpoint | null = null;
  error: string | null = null;
  pid: number | null = null;
  runtimePid: number | null = null;
  private proc: HelperProcess | null = null;

  constructor(private readonly opts: SupervisorOptions) {}

  private set(state: SupervisorState, error: string | null = this.error): void {
    this.state = state;
    this.error = error;
    this.opts.onChange?.(this);
  }

  /** The JSON config line for `dad-bridge serve` (architecture section 3.1). */
  async helperConfig(): Promise<Record<string, unknown>> {
    const { home, projectDir } = this.opts;
    const envFile = join(home, '.env');
    return {
      runtime: this.opts.runtime,
      agentsDir: join(projectDir, 'agents'),
      workingDir: this.opts.folder,
      sessionDb: join(projectDir, 'sessions.db'),
      configDir: join(home, 'engine', 'config'),
      dataDir: join(home, 'engine', 'data'),
      cacheDir: join(home, 'engine', 'cache'),
      envFile: (await exists(envFile)) ? envFile : '',
      env: this.opts.env,
      allowedOrigin: window.location.origin,
      logFile: join(projectDir, 'runtime.log'),
      hostPid: hostPid(),
    };
  }

  async start(): Promise<void> {
    if (this.state === 'starting' || this.state === 'running') return;
    this.endpoint = null;
    this.set('starting', null);
    const { home } = this.opts;
    for (const d of ['data', 'cache']) await mkdirp(join(home, 'engine', d));
    const config = await this.helperConfig();
    let proc: HelperProcess;
    try {
      proc = await spawnHelper(this.opts.bridge, ['serve']);
    } catch (e) {
      this.set('failed', `The helper could not be started: ${e instanceof Error ? e.message : String(e)}`);
      throw new Error(this.error!);
    }
    this.proc = proc;
    this.pid = proc.pid;

    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The helper did not report ready within 45 s.')), READY_LIMIT_MS);
      proc.onLine((line) => {
        let ev: { event?: string; port?: number; token?: string; pid?: number; runtimePid?: number; message?: string; code?: number };
        try {
          ev = JSON.parse(line);
        } catch {
          return;
        }
        if (ev.event === 'ready') {
          clearTimeout(timer);
          this.endpoint = { baseUrl: `http://127.0.0.1:${ev.port}`, token: ev.token! };
          this.pid = ev.pid ?? proc.pid;
          this.runtimePid = ev.runtimePid ?? null;
          void log(`bridge: ready port=${ev.port} pid=${this.pid} runtimePid=${this.runtimePid}`);
          resolve();
        } else if (ev.event === 'error') {
          clearTimeout(timer);
          reject(new Error(ev.message ?? 'helper error'));
        } else if (ev.event === 'runtime-exit') {
          void log(`runtime: exited code=${ev.code}`);
        }
      });
      void proc.exited.then((code) => {
        clearTimeout(timer);
        reject(new Error(`The helper exited (code ${code}). ${proc.stderrText().trim()}`.trim()));
      });
    });
    void proc.exited.then((code) => this.onExit(proc, code));

    await proc.writeLine(JSON.stringify(config));
    try {
      await ready;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await log(`bridge: failed ${msg}`);
      await this.kill(proc);
      this.set('failed', msg);
      throw e;
    }
    this.set('running', null);
  }

  private onExit(proc: HelperProcess, code: number | null): void {
    if (proc !== this.proc) return;
    this.proc = null;
    this.endpoint = null;
    if (this.state === 'stopping' || this.state === 'stopped') return;
    if (this.state === 'running') {
      void log(`bridge: exited unexpectedly code=${code}`);
      this.set('failed', 'The runtime stopped.');
    }
  }

  private async kill(proc: HelperProcess): Promise<void> {
    await proc.closeStdin().catch(() => {});
    const t = setTimeout(() => void proc.kill().catch(() => {}), 2000);
    await proc.exited;
    clearTimeout(t);
  }

  /** Closes the helper's stdin, waits up to 8 s for it to exit, then kills it. */
  async stop(): Promise<void> {
    const proc = this.proc;
    if (!proc) {
      this.set('stopped');
      return;
    }
    this.set('stopping');
    await proc.closeStdin().catch(() => {});
    const timeout = new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), STOP_LIMIT_MS));
    if ((await Promise.race([proc.exited, timeout])) === 'timeout') {
      await log('bridge: did not stop within 8 s, killing it');
      await proc.kill().catch(() => {});
    }
    this.proc = null;
    this.endpoint = null;
    this.set('stopped', null);
  }

  async restart(): Promise<void> {
    await this.stop();
    await this.start();
  }
}
