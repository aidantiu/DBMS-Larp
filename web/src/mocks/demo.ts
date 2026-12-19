import { http, HttpResponse } from 'msw';
import { DEMO_PRESETS, SWITCH_PRESETS, isDemoMode, isSwitchMode, type DemoMode, type SwitchState } from '../features/demo/presets';
import type { RunEvent, RunRecord } from '../lib/models';

// Compressed-time /demo runs for the explicit mock mode only: each rung lasts 2 s and the
// numbers are invented. The page labels everything synthetic.

const RUNG_SECONDS = 2;
/** Compressed Before / After switch: restoring, then warming, then the run starts. */
const RESTORE_MS = 1500;
const WARM_MS = 1000;
const TICK_MS = 500;
const encoder = new TextEncoder();
const failure = (status: number, error: string) => HttpResponse.json({ error }, { status });

interface MockRun { record: RunRecord; subscribers: Set<ReadableStreamDefaultController<Uint8Array>>; timer: number }

export function createDemoHandlers() {
  const runs = new Map<string, MockRun>();
  let active: string | null = null;
  let counter = 0;
  let switchState: SwitchState = { phase: 'idle', mode: null, snapshot: null, since: null, run_id: null, detail: null, error: null };
  let switchStarted = 0;

  function finish(run: MockRun, status: RunRecord['status']) {
    window.clearInterval(run.timer);
    run.record.status = status;
    run.record.finished_at = new Date().toISOString();
    run.record.summary = { synthetic: true, note: 'Compressed-time UI fixture. No k6 process or benchmark ran.', metrics: { http_reqs: { count: 1800, rate: 450 }, http_req_duration: { 'p(95)': 61.2 }, http_req_failed: { value: 0 } } };
    active = null;
    for (const subscriber of run.subscribers) {
      subscriber.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify(run.record.summary)}\n\n`));
      subscriber.close();
    }
    run.subscribers.clear();
  }

  function startRun(mode: DemoMode): string {
    const preset = DEMO_PRESETS[mode];
    const id = `20261219T090000Z-${(++counter).toString(16).padStart(6, '0')}`;
    const ladder = preset.request.rate_ladder;
    const record: RunRecord = { id, status: 'running', started_at: new Date().toISOString(), finished_at: null, request: { ...preset.request, duration: `${RUNG_SECONDS}s` }, summary: null };
    let tick = 0;
    const run: MockRun = { record, subscribers: new Set(), timer: window.setInterval(() => {
      const rung = Math.floor((tick * TICK_MS) / 1000 / RUNG_SECONDS);
      if (rung >= ladder.length) { finish(run, 'passed'); return; }
      const event: RunEvent = { t: Math.floor(Date.now() / 1000), rps: ladder[rung] * 0.98, p95_ms: mode === '1' ? 80 + rung * 70 : 48 + rung * 4, error_rate: 0 };
      for (const subscriber of run.subscribers) subscriber.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      tick += 1;
    }, TICK_MS) };
    runs.set(id, run);
    active = id;
    return id;
  }

  return [
    http.get('/demo-runner/config', () => HttpResponse.json({ runner_configured: true, db_switch: true })),
    http.post('/demo-runner/runs', async ({ request }) => {
      if (active) return HttpResponse.json({ error: 'a run is already active', id: active }, { status: 409 });
      if (switchState.phase === 'restoring' || switchState.phase === 'warming') return failure(409, 'Host A is already switching.');
      const body = await request.json() as { mode?: unknown };
      if (!isDemoMode(body.mode)) return failure(400, 'mode must be "1", "2" or an ablation step such as "A4".');
      if (!isSwitchMode(body.mode)) return HttpResponse.json({ id: startRun(body.mode) }, { status: 201 });
      switchStarted = Date.now();
      switchState = { phase: 'restoring', mode: body.mode, snapshot: SWITCH_PRESETS[body.mode].snapshot, since: new Date().toISOString(), run_id: null, detail: null, error: null };
      return HttpResponse.json(switchState, { status: 202 });
    }),
    http.get('/demo-runner/switch', () => {
      const elapsed = Date.now() - switchStarted;
      if (switchState.phase === 'restoring' && elapsed >= RESTORE_MS) switchState = { ...switchState, phase: 'warming', since: new Date().toISOString() };
      if (switchState.phase === 'warming' && elapsed >= RESTORE_MS + WARM_MS) switchState = { ...switchState, phase: 'started', since: new Date().toISOString(), run_id: startRun(switchState.mode!) };
      return HttpResponse.json(switchState);
    }),
    http.get('/demo-runner/runs/:id', ({ params }) => {
      const run = runs.get(String(params.id));
      return run ? HttpResponse.json(run.record) : failure(404, 'not found');
    }),
    http.post('/demo-runner/runs/:id/cancel', ({ params }) => {
      const run = runs.get(String(params.id));
      if (!run) return failure(404, 'not found');
      if (run.record.status !== 'running') return HttpResponse.json({ error: 'run is not active', status: run.record.status }, { status: 409 });
      finish(run, 'cancelled');
      return HttpResponse.json(run.record, { status: 202 });
    }),
    http.get('/demo-runner/runs/:id/stream', ({ params }) => {
      const run = runs.get(String(params.id));
      if (!run) return failure(404, 'not found');
      let subscriber: ReadableStreamDefaultController<Uint8Array>;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          subscriber = controller;
          if (run.record.status !== 'running') { controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify(run.record.summary)}\n\n`)); controller.close(); }
          else run.subscribers.add(controller);
        },
        cancel() { run.subscribers.delete(subscriber); },
      });
      return new HttpResponse(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } });
    }),
  ];
}
