import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ReloadIcon, StopIcon } from '@radix-ui/react-icons';
import { ApiError, errorMessage, runnerRequest, streamRun, type RequestScope } from '../../lib/http';
import { MODE_LABELS, runnerMode, type RunEvent, type RunRecord, type RunRequest } from '../../lib/models';
import { ErrorState, LoadingRows } from '../../components/ui';
import { adminUi } from './AdminLayout';
import { admin, tag } from './adminStyles';
import {
  PRESETS, activeRunIdFromBody, formatErrorRate, formatP95, formatRps, isSyntheticSummary,
  parseRunId, presetById, runModeLabel, validateRunForm, type PresetId, type RunFormErrors,
} from './runs';

type Connection = 'connecting' | 'streaming' | 'interrupted' | 'stopped' | 'closed';

interface Watched {
  id: string;
  /** The request this run was started with; the display never follows the current mode selector. */
  request: RunRequest | null;
  record: RunRecord | null;
  sample: RunEvent | null;
  connection: Connection;
  doneSummary: unknown;
  notice: string | null;
  streamError: unknown;
  statusError: unknown;
  reading: boolean;
  cancelling: boolean;
  cancelError: unknown;
}

type StartState =
  | { phase: 'idle' }
  | { phase: 'starting' }
  | { phase: 'conflict'; activeId: string | null }
  | { phase: 'rejected'; error: unknown }
  | { phase: 'ambiguous'; error: unknown };

const RUN_PARAM = 'run';

function freshWatch(id: string, request: RunRequest | null): Watched {
  return { id, request, record: null, sample: null, connection: 'connecting', doneSummary: undefined, notice: null, streamError: null, statusError: null, reading: false, cancelling: false, cancelError: null };
}

function describeStatus(view: Watched): string {
  const status = view.record?.status;
  if (status && status !== 'running') return `Run ${status}.`;
  if (view.connection === 'closed') return view.record ? 'Stream finished.' : 'Stream finished. Final status has not been read yet.';
  if (view.connection === 'interrupted') return 'Metric stream interrupted. The run may still be active on the runner.';
  if (view.connection === 'stopped') return 'Not watching. The run was not cancelled.';
  if (view.sample === null) return 'Waiting for the first metric sample.';
  return 'Run in progress.';
}

function sampleCaption(view: Watched | null): string {
  if (!view) return 'No run observed yet.';
  if (!view.sample) return view.connection === 'streaming' || view.connection === 'connecting' ? 'Waiting for the first sample.' : 'This client received no samples.';
  const at = new Date(view.sample.t * 1000).toISOString().slice(11, 19);
  if (view.connection === 'interrupted' || view.connection === 'stopped') return `Stale: last sample at ${at} UTC.`;
  if (view.connection === 'closed') return `Final sample at ${at} UTC.`;
  return `Live: sample at ${at} UTC.`;
}

export function RunConsole({ scope, isMock }: { scope: RequestScope; isMock: boolean }) {
  const scopeRef = useRef(scope);
  const [params, setParams] = useSearchParams();
  const [presetId, setPresetId] = useState<PresetId>('mixed-traffic');
  const [ladder, setLadder] = useState(PRESETS[0].defaultLadder);
  const [hold, setHold] = useState('5m');
  const [errors, setErrors] = useState<RunFormErrors>({});
  const [start, setStart] = useState<StartState>({ phase: 'idle' });
  const [view, setView] = useState<Watched | null>(null);
  const [lookupId, setLookupId] = useState('');
  const [lookupError, setLookupError] = useState('');
  const streamRef = useRef<AbortController | null>(null);
  const statusRef = useRef<AbortController | null>(null);
  const generationRef = useRef(0);
  const observeRef = useRef(0);
  const startingRef = useRef(false);
  const mountedRef = useRef(true);
  const preset = presetById(presetId)!;
  const urlRun = params.get(RUN_PARAM);

  useEffect(() => { scopeRef.current = scope; }, [scope]);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  function stopStream() {
    generationRef.current += 1;
    streamRef.current?.abort();
    streamRef.current = null;
  }

  function patch(id: string, change: Partial<Watched>) {
    if (!mountedRef.current) return;
    setView(current => current && current.id === id ? { ...current, ...change } : current);
  }

  function rememberRun(id: string | null) {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      if (id) next.set(RUN_PARAM, id); else next.delete(RUN_PARAM);
      return next;
    }, { replace: true });
  }

  async function readStatus(id: string): Promise<RunRecord | null> {
    statusRef.current?.abort();
    const controller = new AbortController();
    statusRef.current = controller;
    patch(id, { reading: true, statusError: null });
    try {
      const response = await runnerRequest<RunRecord>(scopeRef.current, `/runs/${encodeURIComponent(id)}`, { signal: controller.signal });
      if (controller.signal.aborted) {
        if (statusRef.current === controller) patch(id, { reading: false });
        return null;
      }
      patch(id, { record: response.data, request: response.data.request, reading: false });
      return response.data;
    } catch (error) {
      if (controller.signal.aborted) {
        if (statusRef.current === controller) patch(id, { reading: false });
        return null;
      }
      patch(id, { statusError: error, reading: false });
      return null;
    }
  }

  async function stream(id: string) {
    stopStream();
    const generation = generationRef.current;
    const controller = new AbortController();
    streamRef.current = controller;
    const live = () => generationRef.current === generation;
    patch(id, { connection: 'streaming', streamError: null, notice: null });
    try {
      const summary = await streamRun(scopeRef.current, id, event => { if (live()) patch(id, { sample: event }); }, controller.signal);
      if (!live()) return;
      streamRef.current = null;
      patch(id, { connection: 'closed', doneSummary: summary });
      const record = await readStatus(id);
      if (record?.status === 'running' && live()) patch(id, { notice: 'The stream reported completion but the runner still lists the run as running. Check status again.' });
    } catch (error) {
      if (!live()) return;
      streamRef.current = null;
      patch(id, { connection: 'interrupted', streamError: error });
    }
  }

  async function observe(id: string) {
    stopStream();
    const token = ++observeRef.current;
    setStart({ phase: 'idle' });
    setView(freshWatch(id, null));
    rememberRun(id);
    const record = await readStatus(id);
    if (observeRef.current !== token) return;
    if (record?.status === 'running') await stream(id);
    else if (record) patch(id, { connection: 'closed' });
    else patch(id, { connection: 'stopped' });
  }

  async function checkStatus(id: string) {
    const record = await readStatus(id);
    if (record && record.status !== 'running') {
      stopStream();
      patch(id, { connection: 'closed', streamError: null, notice: null });
    } else if (record) {
      patch(id, { notice: 'The runner still lists this run as running. Reconnect the stream to continue.' });
    }
  }

  // Ends k6 on the runner; the record is kept and marked cancelled (not valid evidence).
  async function cancelRun(id: string) {
    patch(id, { cancelling: true, cancelError: null });
    try {
      await runnerRequest(scopeRef.current, `/runs/${id}/cancel`, { method: 'POST' });
      if (!mountedRef.current) return;
      patch(id, { cancelling: false, notice: 'Stop sent. k6 is shutting down; the run will end as cancelled.' });
    } catch (error) {
      if (!mountedRef.current) return;
      // 409: the run already ended; the status read below shows how.
      patch(id, { cancelling: false, cancelError: error instanceof ApiError && error.status === 409 ? null : error });
    }
    await checkStatus(id);
  }

  function stopWatching(id: string) {
    stopStream();
    patch(id, { connection: 'stopped', notice: 'Stopped watching. The run keeps going on the runner; reconnect or check status at any time.' });
  }

  function forget() {
    stopStream();
    statusRef.current?.abort();
    observeRef.current += 1;
    setView(null);
    rememberRun(null);
  }

  // Resume observation after a remount (for example a user change) from the URL, never by posting again.
  useEffect(() => {
    if (urlRun && parseRunId(urlRun) === urlRun) void observe(urlRun);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cancel client-side reads when the request mode changes or the panel unmounts. k6 is never cancelled.
  useEffect(() => () => {
    const hadStream = streamRef.current !== null;
    stopStream();
    statusRef.current?.abort();
    if (hadStream) {
      setView(current => current && (current.connection === 'streaming' || current.connection === 'connecting')
        ? { ...current, connection: 'stopped', notice: 'Stopped watching because the request mode changed. The run was not cancelled; reconnect to continue.' } : current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope.mode]);

  function changePreset(next: PresetId) {
    if (ladder.trim() === preset.defaultLadder) setLadder(presetById(next)!.defaultLadder);
    setPresetId(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (startingRef.current) return;
    const checked = validateRunForm({ ladder, hold });
    setErrors(checked.errors);
    if (!checked.ladder || !checked.hold) return;
    const body: RunRequest = { preset: presetId, mode_or_step: runnerMode(scope.mode), rate_ladder: checked.ladder, duration: checked.hold };
    startingRef.current = true;
    setStart({ phase: 'starting' });
    try {
      const response = await runnerRequest<{ id: string }>(scopeRef.current, '/runs', { method: 'POST', body });
      if (!mountedRef.current) return;
      const id = typeof response.data?.id === 'string' ? parseRunId(response.data.id) : null;
      if (!id) {
        setStart({ phase: 'ambiguous', error: new Error('The runner answered without a usable run ID, so a run may be active.') });
        return;
      }
      stopStream();
      observeRef.current += 1;
      setStart({ phase: 'idle' });
      setView(freshWatch(id, body));
      rememberRun(id);
      void stream(id);
    } catch (error) {
      if (!mountedRef.current) return;
      if (error instanceof ApiError && error.status === 409) setStart({ phase: 'conflict', activeId: activeRunIdFromBody(error.body) });
      else if (error instanceof ApiError && error.status >= 400 && error.status < 500) setStart({ phase: 'rejected', error });
      else setStart({ phase: 'ambiguous', error });
    } finally {
      startingRef.current = false;
    }
  }

  function submitLookup(event: FormEvent) {
    event.preventDefault();
    const id = parseRunId(lookupId);
    if (!id) { setLookupError('Enter a run ID such as 20261215T120000Z-000001 (letters, digits, dot, dash).'); return; }
    setLookupError('');
    setLookupId('');
    void observe(id);
  }

  const record = view?.record ?? null;
  const finished = record !== null && record.status !== 'running';
  const summary = record?.summary ?? view?.doneSummary;
  const watching = view !== null && (view.connection === 'streaming' || view.connection === 'connecting');
  const canReconnect = view !== null && !finished && (view.connection === 'interrupted' || view.connection === 'stopped');
  const syntheticSummary = isSyntheticSummary(summary);
  const stale = view !== null && view.sample !== null && (view.connection === 'interrupted' || view.connection === 'stopped');
  const requestPreset = view?.request ? presetById(view.request.preset) : undefined;
  const modeNow = MODE_LABELS[scope.mode];
  const runMode = view ? runModeLabel(view.request?.mode_or_step) : null;
  const modeChanged = view?.request && view.request.mode_or_step !== runnerMode(scope.mode);

  return <section className={adminUi.section} aria-labelledby="runner-title">
    <h2 id="runner-title" className={adminUi.sectionTitle}>Load runner</h2>
    <div className={admin.tool}>
      <div className={admin.inputs}>
        <form className={admin.fields} onSubmit={event => void submit(event)} noValidate>
          <label className={admin.label}>Preset
            <select className={admin.select} value={presetId} onChange={event => changePreset(event.target.value as PresetId)}>
              {PRESETS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <div className={admin.field}>
            <label className={admin.label}>Rate ladder ({preset.unit})
              <input value={ladder} onChange={event => setLadder(event.target.value)} className={admin.input} autoComplete="off" spellCheck={false}
                aria-invalid={errors.ladder ? true : undefined} aria-describedby={errors.ladder ? 'ladder-error' : undefined} />
            </label>
            {errors.ladder && <p id="ladder-error" className={admin.fieldError} role="alert">{errors.ladder}</p>}
          </div>
          <div className={admin.field}>
            <label className={admin.label}>Hold per step
              <input value={hold} onChange={event => setHold(event.target.value)} className={admin.input} autoComplete="off" spellCheck={false}
                aria-invalid={errors.hold ? true : undefined} aria-describedby={errors.hold ? 'hold-error' : undefined} />
            </label>
            {errors.hold && <p id="hold-error" className={admin.fieldError} role="alert">{errors.hold}</p>}
          </div>
          <div className={admin.readout}><span id="run-mode-label">Request mode</span>
            <output aria-labelledby="run-mode-label" className={admin.readoutValue}>{modeNow}</output>
          </div>
          <button className={admin.primary} type="submit" disabled={start.phase === 'starting' || watching}>
            {start.phase === 'starting' ? 'Starting run…' : isMock ? 'Simulate load run' : 'Start load run'}
          </button>
        </form>

        {start.phase === 'conflict' && <div className={admin.alert} role="alert">
          <strong className={admin.alertTitle}>A run is already active.</strong>
          <p className={admin.alertCopy}>The runner allows one run at a time, so nothing was started.
            {start.activeId ? <> The active run is <code>{start.activeId}</code>.</> : ' The reply did not name the active run; enter its run ID below.'}</p>
          {start.activeId && <button type="button" className={admin.alertButton} onClick={() => void observe(start.activeId!)}>Observe existing run</button>}
        </div>}
        {start.phase === 'rejected' && <div className={admin.error}><ErrorState error={start.error} title="The runner rejected this run" /></div>}
        {start.phase === 'ambiguous' && <div className={admin.alert} role="alert">
          <strong className={admin.alertTitle}>The start request did not finish cleanly.</strong>
          <p className={admin.alertCopy}>{errorMessage(start.error)} A run may have started. It was not retried. If you have its run ID, observe it below; otherwise starting again is safe, because the runner refuses a second active run and names the existing one.</p>
        </div>}

        <form className={admin.lookup} onSubmit={submitLookup} noValidate>
          <label className={admin.label}>Observe a run by ID
            <input value={lookupId} onChange={event => { setLookupId(event.target.value); setLookupError(''); }} className={admin.codeInput} autoComplete="off" spellCheck={false}
              placeholder="20261215T120000Z-000001" aria-invalid={lookupError ? true : undefined} aria-describedby={lookupError ? 'lookup-error' : undefined} />
          </label>
          <button type="submit" className={admin.lookupButton}>Observe run</button>
          {lookupError && <p id="lookup-error" className={`${admin.fieldError} ${admin.fullRow}`} role="alert">{lookupError}</p>}
          {urlRun && !view && parseRunId(urlRun) !== urlRun && <p className={`${admin.fieldError} ${admin.fullRow}`} role="alert">The run ID in the address is not valid. Enter a run ID above.</p>}
        </form>
      </div>

      <div className={adminUi.well}>
        {view ? <>
          <div className={`${adminUi.wellPad} ${admin.stack}`}>
            <div className={admin.runLine}>
              <span className={admin.runId}>{view.id}</span>
              <span>{runMode}</span>
              {view.request && <>
                <span>{requestPreset?.label ?? view.request.preset}</span>
                <span>{view.request.rate_ladder.join(', ')} {requestPreset?.unit ?? 'RPS'}</span>
                <span>{view.request.duration} per step</span>
              </>}
              {record && <span className={`${tag(record.status)} ${admin.end}`} data-tone={record.status}>{record.status}</span>}
            </div>
            {modeChanged && <p className={admin.note}>This run keeps its original mode. The workspace selector is now {modeNow}.</p>}
            <p className={admin.status} role="status">{describeStatus(view)}</p>
            {view.reading && !record && <LoadingRows label="Reading run status" className="p-0" />}
            <div className={admin.pair}>
              <dl className={admin.metrics}>
                <div><dt className={admin.metricLabel}>Requests / second</dt><dd className={view.sample ? admin.metricValue : admin.metricWaiting} data-waiting={!view.sample}>{view.sample ? formatRps(view.sample) : 'Waiting'}</dd></div>
                <div><dt className={admin.metricLabel}>Client p95</dt><dd className={view.sample ? admin.metricValue : admin.metricWaiting} data-waiting={!view.sample}>{view.sample ? formatP95(view.sample) : 'Waiting'}</dd></div>
                <div><dt className={admin.metricLabel}>Error rate</dt><dd className={view.sample ? admin.metricValue : admin.metricWaiting} data-waiting={!view.sample}>{view.sample ? formatErrorRate(view.sample) : 'Waiting'}</dd></div>
              </dl>
              <p className={stale ? admin.noteWarn : admin.note} data-stale={stale}>{sampleCaption(view)}</p>
            </div>
            {view.notice && <p className={admin.status} role="status">{view.notice}</p>}
            {view.streamError != null && <div className={admin.error}><ErrorState error={view.streamError} title="Metric stream interrupted" /></div>}
            {view.statusError != null && <div className={admin.error}><ErrorState error={view.statusError} title="Could not read run status" onRetry={() => void checkStatus(view.id)} /></div>}
            {view.cancelError != null && <div className={admin.error}><ErrorState error={view.cancelError} title="Could not stop the run" onRetry={() => void cancelRun(view.id)} /></div>}
            <div className={admin.actions}>
              {!finished && <button type="button" className={admin.secondary} onClick={() => void cancelRun(view.id)} disabled={view.cancelling}><StopIcon />{view.cancelling ? 'Stopping run…' : 'Stop run'}</button>}
              <button type="button" className={admin.secondary} onClick={() => void checkStatus(view.id)} disabled={view.reading}><ReloadIcon />Check status</button>
              {canReconnect && <button type="button" className={admin.secondary} onClick={() => void stream(view.id)}>Reconnect stream</button>}
              {watching && <button type="button" className={admin.secondary} onClick={() => stopWatching(view.id)}>Stop watching</button>}
              <button type="button" className={admin.quiet} onClick={forget}>Forget run</button>
            </div>
          </div>
          {(finished || (view.connection === 'closed' && summary !== undefined)) && <div className={admin.final}>
            <div className={admin.blockHead}>
              <h3 className={admin.blockTitle}>Final {record ? `status: ${record.status}` : 'summary (status not confirmed)'}</h3>
              {syntheticSummary && <span className={tag('synthetic')} data-tone="synthetic">Synthetic</span>}
            </div>
            {record && <p className={admin.meta}>
              <span>Started {new Date(record.started_at).toLocaleString()}</span>
              {record.finished_at && <span>Finished {new Date(record.finished_at).toLocaleString()}</span>}
            </p>}
            {summary !== undefined && summary !== null
              ? <pre className={admin.summary} tabIndex={0} aria-label="Run summary">{JSON.stringify(summary, null, 2)}</pre>
              : <p className={admin.muted}>The runner returned no summary.</p>}
          </div>}
        </> : <div className={adminUi.wellPad}>
          <h3 className={admin.emptyTitle}>No run observed</h3>
        </div>}
      </div>
    </div>
  </section>;
}
