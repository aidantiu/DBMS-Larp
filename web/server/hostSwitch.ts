import { execFile, spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SWITCH_PRESETS, warmUpRequest, type DemoPreset, type DemoSnapshot, type SwitchMode, type SwitchPhase, type SwitchState } from '../src/features/demo/presets.ts';

// Before / After database switch for the /demo buttons (#64). One click restores Host A to the
// physical state that matches the mode (loadtest/pg-snapshot.sh, the same helper run-step.sh uses),
// runs a discarded warm-up, then starts the measured ladder. The browser only names a mode; the
// snapshot names, SSH target and script are fixed here.

export interface RunnerReply { status: number; body: unknown }

export interface SwitchDeps {
  /** Restores a snapshot on Host A; rejects with the helper's last output line. Progress lines go to `onLine`. */
  restore(snapshot: string, onLine: (line: string) => void): Promise<void>;
  /** Names another process using Host A (run-step.sh / run-ablation.sh), or null. */
  busy(): Promise<string | null>;
  startRun(body: DemoPreset['request']): Promise<RunnerReply>;
  getRun(id: string): Promise<RunnerReply>;
  sleep(ms: number): Promise<void>;
}

const ACTIVE: Readonly<Partial<Record<SwitchPhase, true>>> = { restoring: true, warming: true, starting: true };
const POLL_MS = 2000;

const errorText = (body: unknown, fallback: string) =>
  body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : fallback;

export class HostSwitch {
  private state: SwitchState = { phase: 'idle', mode: null, snapshot: null, since: null, run_id: null, detail: null, error: null };

  constructor(private readonly deps: SwitchDeps) {}

  current(): SwitchState { return { ...this.state }; }

  /** Starts the restore → warm-up → ladder flow in the background; 202 with the state, or 409. */
  async begin(mode: SwitchMode): Promise<RunnerReply> {
    if (ACTIVE[this.state.phase]) return { status: 409, body: { error: `Host A is already switching (${this.state.phase} ${this.state.snapshot}).`, switch: this.current() } };
    // Claim the switch before awaiting, so a second click cannot slip in.
    const preset = SWITCH_PRESETS[mode];
    this.set({ phase: 'restoring', mode, snapshot: preset.snapshot, run_id: null, detail: null, error: null });
    const other = await this.deps.busy().catch(() => null);
    if (other) {
      this.set({ phase: 'idle', mode: null, snapshot: null });
      return { status: 409, body: { error: `Host A is in use by another run; wait for it to finish: ${other}` } };
    }
    void this.flow(preset);
    return { status: 202, body: this.current() };
  }

  private set(next: Partial<SwitchState>) {
    const phaseChanged = next.phase !== undefined && next.phase !== this.state.phase;
    this.state = { ...this.state, ...next, ...(phaseChanged ? { since: new Date().toISOString() } : {}) };
  }

  private async start(body: DemoPreset['request'], what: string): Promise<string> {
    const reply = await this.deps.startRun(body);
    const id = reply.body && typeof reply.body === 'object' && 'id' in reply.body && typeof reply.body.id === 'string' ? reply.body.id : null;
    if (reply.status === 201 && id) return id;
    if (reply.status === 409) throw new Error(`The runner is busy with run ${id ?? '?'}; the ${what} did not start.`);
    throw new Error(`The runner refused the ${what}: ${errorText(reply.body, `HTTP ${reply.status}`)}`);
  }

  private async flow(preset: DemoPreset & { snapshot: DemoSnapshot }) {
    try {
      await this.deps.restore(preset.snapshot, line => this.set({ detail: line }));
      this.set({ phase: 'warming', detail: null });
      const warm = await this.start(warmUpRequest(preset), 'warm-up');
      for (;;) {
        await this.deps.sleep(POLL_MS);
        const reply = await this.deps.getRun(warm);
        const status = reply.body && typeof reply.body === 'object' && 'status' in reply.body ? reply.body.status : null;
        if (reply.status !== 200) throw new Error(`Lost the warm-up run ${warm}: ${errorText(reply.body, `HTTP ${reply.status}`)}`);
        if (status !== 'running') break;
      }
      this.set({ phase: 'starting' });
      this.set({ phase: 'started', run_id: await this.start(preset.request, 'load test') });
    } catch (error) {
      this.set({ phase: 'failed', error: error instanceof Error ? error.message : String(error) });
    }
  }
}

export interface HostA { target: string; pgContainer: string }

const SSH_TARGET = /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$|^[A-Za-z0-9._-]+$/;
const CONTAINER = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;

/** HOST_A / PG_CONTAINER as loadtest/.env sets them for run-step.sh; null when DEMO_DB_SWITCH=off. */
export function hostAFromEnv(env: Readonly<Record<string, string | undefined>>): HostA | null {
  if (env.DEMO_DB_SWITCH?.trim() === 'off') return null;
  const target = env.HOST_A?.trim() || 'azureuser@host-a';
  const pgContainer = env.PG_CONTAINER?.trim() || 'dbms-sut-postgres-1';
  if (!SSH_TARGET.test(target) || !CONTAINER.test(pgContainer)) throw new Error('HOST_A or PG_CONTAINER has an unexpected format');
  return { target, pgContainer };
}

/** `sudo -n bash -s -- restore <snapshot> <container>` on Host A with pg-snapshot.sh on stdin, as run-step.sh does. */
export function sshRestore(host: HostA) {
  return (snapshot: string, onLine: (line: string) => void) => {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const child = spawn('ssh', ['-o', 'ConnectTimeout=20', host.target, `sudo -n bash -s -- restore '${snapshot}' '${host.pgContainer}'`], { stdio: ['pipe', 'pipe', 'pipe'] });
    createReadStream(fileURLToPath(new URL('../../loadtest/pg-snapshot.sh', import.meta.url))).pipe(child.stdin);
    let last = '';
    const read = (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split('\n').map(text => text.trim()).filter(Boolean)) { last = line; onLine(line); }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('error', error => reject(new Error(`ssh failed to start: ${error.message}`)));
    child.on('close', code => code === 0 ? resolve() : reject(new Error(`Restoring ${snapshot} on Host A failed (exit ${code}): ${last || 'no output'}`)));
    return promise;
  };
}

/** Same check as loadtest/demo-snapshots.sh: a run-step or ablation must not share Host A. */
export function otherHostAUsers(): Promise<string | null> {
  const { promise, resolve } = Promise.withResolvers<string | null>();
  execFile('pgrep', ['-fl', 'loadtest/run-(step|ablation)\\.sh'], (_error, stdout) => resolve(stdout.trim() || null));
  return promise;
}
