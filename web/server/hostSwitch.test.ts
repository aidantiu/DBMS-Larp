import { describe, expect, it, vi } from 'vitest';
import { HostSwitch, type SwitchDeps } from './hostSwitch';

function deps(overrides: Partial<SwitchDeps> = {}) {
  let created = 0;
  const startRun = vi.fn<SwitchDeps['startRun']>(async () => ({ status: 201, body: { id: `run-${++created}` } }));
  // The warm-up is running on the first poll and finished on the second.
  let polls = 0;
  const getRun = vi.fn<SwitchDeps['getRun']>(async () => ({ status: 200, body: { status: ++polls < 2 ? 'running' : 'passed' } }));
  const restore = vi.fn<SwitchDeps['restore']>(async () => {});
  return Object.assign({ restore, busy: async () => null, startRun, getRun, sleep: async () => {} }, overrides);
}

const settled = async (host: HostSwitch) => {
  await vi.waitFor(() => expect(['started', 'failed']).toContain(host.current().phase));
  return host.current();
};

describe('Host A Before / After switch', () => {
  it('restores the mode\'s snapshot, warms up and discards it, then starts the ladder', async () => {
    const d = deps();
    const host = new HostSwitch(d);
    const reply = await host.begin('1');
    expect(reply).toMatchObject({ status: 202, body: { phase: 'restoring', snapshot: 'baseline', mode: '1' } });
    expect(await settled(host)).toMatchObject({ phase: 'started', run_id: 'run-2', error: null });
    expect(d.restore).toHaveBeenCalledWith('baseline', expect.any(Function));
    expect(d.startRun.mock.calls.map(([body]) => body)).toEqual([
      { preset: 'mixed-traffic', mode_or_step: 'mode1', rate_ladder: [6], duration: '30s' },
      { preset: 'mixed-traffic', mode_or_step: 'mode1', rate_ladder: [25, 50, 100, 200], duration: '30s' },
    ]);
    // The ladder starts only after the warm-up has finished.
    expect(d.getRun).toHaveBeenCalledTimes(2);
  });

  it('uses the optimized snapshot for After', async () => {
    const d = deps();
    const host = new HostSwitch(d);
    await host.begin('2');
    await settled(host);
    expect(d.restore).toHaveBeenCalledWith('prepared-A11', expect.any(Function));
  });

  it('refuses while another switch or a run-step / ablation uses Host A, without restoring', async () => {
    const blocked = deps({ busy: async () => '4242 bash loadtest/run-ablation.sh' });
    const reply = await new HostSwitch(blocked).begin('2');
    expect(reply.status).toBe(409);
    expect(JSON.stringify(reply.body)).toContain('run-ablation.sh');
    expect(blocked.restore).not.toHaveBeenCalled();

    const slow = deps({ restore: vi.fn<SwitchDeps['restore']>(() => new Promise(() => {})) });
    const host = new HostSwitch(slow);
    await host.begin('1');
    expect((await host.begin('2')).status).toBe(409);
    expect(slow.restore).toHaveBeenCalledTimes(1);
  });

  it('fails with the restore\'s message and starts nothing', async () => {
    const d = deps({ restore: async () => { throw new Error('Restoring prepared-A11 on Host A failed (exit 1): missing snapshot or image/configuration mismatch'); } });
    const host = new HostSwitch(d);
    await host.begin('2');
    expect(await settled(host)).toMatchObject({ phase: 'failed', run_id: null, error: expect.stringContaining('missing snapshot') });
    expect(d.startRun).not.toHaveBeenCalled();
  });

  it('fails when the runner is busy instead of measuring on top of another run', async () => {
    const d = deps({ startRun: async () => ({ status: 409, body: { error: 'a run is already active', id: 'ablation-run' } }) });
    const host = new HostSwitch(d);
    await host.begin('1');
    expect(await settled(host)).toMatchObject({ phase: 'failed', error: expect.stringContaining('ablation-run') });
  });
});
