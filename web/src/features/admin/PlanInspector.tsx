import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiRequest, type ApiResponse, type RequestScope } from '../../lib/http';
import { MODE_LABELS, type ExplainPlan, type Mode } from '../../lib/models';
import { ErrorState, LoadingRows, TimingBadge } from '../../components/ui';
import { mono, ui } from '../../lib/styles';
import { admin, badge } from './adminStyles';
import { parseExplainParams, parseQueryName, planIsSynthetic, planTimings } from './explain';

type Side = 'left' | 'right';

interface Submission { queryName: string; params: string; mode: Mode }

interface SideResult {
  phase: 'idle' | 'loading' | 'done' | 'error';
  submission: Submission | null;
  response?: ApiResponse<ExplainPlan>;
  error?: unknown;
}

const IDLE: SideResult = { phase: 'idle', submission: null };
const SIDES: readonly Side[] = ['left', 'right'];
// Draft fixture names used by the mock. They are suggestions, not a confirmed production allowlist.
const DRAFT_QUERY_NAMES = ['channel_page', 'player_rank', 'server_leaderboard'];

function ms(value: number | null): string {
  return value === null ? 'not reported' : `${value.toFixed(1)} ms`;
}

function PlanCard({ title, result, current, isMock }: { title: string; result: SideResult; current: string; isMock: boolean }) {
  const submission = result.submission;
  const headingId = `plan-${title.toLowerCase()}`;
  const response = result.response;
  const timings = response ? planTimings(response.data) : null;
  const synthetic = isMock || (response !== undefined && planIsSynthetic(response.data));
  const differs = submission !== null && `${submission.queryName} ${submission.params}` !== current;
  return <article className={admin.plan} aria-labelledby={headingId} aria-busy={result.phase === 'loading'}>
    <h3 id={headingId} className={admin.planTitle}>{submission ? MODE_LABELS[submission.mode] : `${title} plan`}</h3>
    {submission && <p className={admin.hintMono}>{submission.queryName}({submission.params.slice(1, -1)}) · mode {submission.mode}</p>}
    {differs && <p className={admin.hint}>The inputs above changed after this plan was requested.</p>}
    {result.phase === 'idle' && <p className={admin.planNote}>Compare plans to see this side's EXPLAIN output.</p>}
    {result.phase === 'loading' && <div className={admin.planAlert}><LoadingRows label={`Requesting ${title.toLowerCase()} plan`} /></div>}
    {result.phase === 'error' && <div className={admin.planAlert}><ErrorState error={result.error} title="Plan request failed" /></div>}
    {result.phase === 'done' && response && <>
      <div className={admin.planTimings}>
        <TimingBadge response={response} />
        <span className={mono}>Planning {ms(timings!.planningMs)} · Execution {ms(timings!.executionMs)}</span>
      </div>
      <pre className={admin.pre} tabIndex={0} aria-label={`${title} raw plan`}>{JSON.stringify(response.data, null, 2)}</pre>
      {synthetic && <p className={admin.hintMono}>Synthetic draft plan, not benchmark evidence.</p>}
    </>}
  </article>;
}

export function PlanInspector({ scope, configuredModes, isMock }: { scope: RequestScope; configuredModes: readonly Mode[]; isMock: boolean }) {
  const scopeRef = useRef(scope);
  const generationRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const [queryName, setQueryName] = useState('channel_page');
  const [paramsText, setParamsText] = useState(isMock ? '["1789000000000000030", 50]' : '');
  const [leftMode, setLeftMode] = useState<Mode | ''>(() => configuredModes.includes('1') ? '1' : configuredModes[0] ?? '');
  const [rightMode, setRightMode] = useState<Mode | ''>(() => configuredModes.includes('2') ? '2' : configuredModes[1] ?? configuredModes[0] ?? '');
  const [results, setResults] = useState<Record<Side, SideResult>>({ left: IDLE, right: IDLE });
  const [errors, setErrors] = useState<{ query?: string; params?: string; modes?: string }>({});

  useEffect(() => { scopeRef.current = scope; }, [scope]);
  useEffect(() => () => { generationRef.current += 1; controllerRef.current?.abort(); }, []);

  const selected: Record<Side, Mode | null> = {
    left: leftMode && configuredModes.includes(leftMode) ? leftMode : null,
    right: rightMode && configuredModes.includes(rightMode) ? rightMode : null,
  };

  function setSide(side: Side, generation: number, result: SideResult) {
    if (generationRef.current === generation) setResults(current => ({ ...current, [side]: result }));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const name = parseQueryName(queryName);
    const params = parseExplainParams(paramsText);
    const next: typeof errors = {};
    if (!name) next.query = 'Enter a query name using letters, digits and underscores. SQL text is never accepted.';
    if (!params.ok) next.params = params.message;
    if (!selected.left || !selected.right) next.modes = 'Choose a configured mode for both sides.';
    setErrors(next);
    if (!name || !params.ok || !selected.left || !selected.right) return;

    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const generation = ++generationRef.current;
    const text = JSON.stringify(params.params);
    const modes: Record<Side, Mode> = { left: selected.left, right: selected.right };
    setResults({
      left: { phase: 'loading', submission: { queryName: name, params: text, mode: modes.left } },
      right: { phase: 'loading', submission: { queryName: name, params: text, mode: modes.right } },
    });
    for (const side of SIDES) {
      const submission: Submission = { queryName: name, params: text, mode: modes[side] };
      // The explicit mode is sent as both the X-DB-Mode header and the body field so they cannot disagree.
      apiRequest<ExplainPlan>(scopeRef.current, '/explain', {
        method: 'POST', mode: submission.mode, signal: controller.signal,
        body: { query_name: name, params: params.params, mode_or_step: submission.mode },
      }).then(
        response => setSide(side, generation, { phase: 'done', submission, response }),
        error => { if (!controller.signal.aborted) setSide(side, generation, { phase: 'error', submission, error }); },
      );
    }
  }

  const parsedNow = parseExplainParams(paramsText);
  const current = `${queryName.trim()} ${parsedNow.ok ? JSON.stringify(parsedNow.params) : paramsText}`;
  const busy = results.left.phase === 'loading' || results.right.phase === 'loading';

  return <section className={admin.inspector} aria-labelledby="inspector-title">
    <div className={`${admin.panelHead} ${admin.panelHeadTight}`}>
      <div>
        <h2 id="inspector-title" className={admin.panelTitle}>Plan inspector</h2>
        <p className={admin.panelCopy}>Compare EXPLAIN (ANALYZE, BUFFERS) output for one named query in two modes. Each side names its own mode. Each comparison sends two requests; the draft contract limits admin EXPLAIN to five per minute.</p>
      </div>
      {isMock && <span className={badge('synthetic')} data-tone="synthetic">Synthetic plans, not benchmark evidence</span>}
    </div>
    <form className={admin.explainForm} onSubmit={submit} noValidate>
      <label className={ui.field}>Query name
        <input list="draft-query-names" value={queryName} onChange={event => setQueryName(event.target.value)} className={admin.input} autoComplete="off" spellCheck={false}
          aria-invalid={errors.query ? true : undefined} aria-describedby={errors.query ? 'query-error' : 'query-hint'} />
        <datalist id="draft-query-names">{DRAFT_QUERY_NAMES.map(name => <option key={name} value={name} />)}</datalist>
      </label>
      <label className={ui.field}>Parameters (JSON array)
        <input value={paramsText} onChange={event => setParamsText(event.target.value)} className={admin.input} autoComplete="off" spellCheck={false}
          placeholder='["1789000000000000030", 50]' aria-invalid={errors.params ? true : undefined} aria-describedby={errors.params ? 'params-error' : undefined} />
      </label>
      <label className={ui.field}>Left mode
        <select className={admin.select} value={selected.left ?? ''} onChange={event => setLeftMode(event.target.value as Mode)}>
          {selected.left === null && <option value="">Choose a mode</option>}
          {configuredModes.map(mode => <option key={mode} value={mode}>{MODE_LABELS[mode]}</option>)}
        </select>
      </label>
      <label className={ui.field}>Right mode
        <select className={admin.select} value={selected.right ?? ''} onChange={event => setRightMode(event.target.value as Mode)}>
          {selected.right === null && <option value="">Choose a mode</option>}
          {configuredModes.map(mode => <option key={mode} value={mode}>{MODE_LABELS[mode]}</option>)}
        </select>
      </label>
      <button className={admin.formButton} type="submit" disabled={busy}>{busy ? 'Comparing…' : 'Compare plans'}</button>
    </form>
    {errors.query && <p id="query-error" className={admin.fieldError} role="alert">{errors.query}</p>}
    {errors.params && <p id="params-error" className={admin.fieldError} role="alert">{errors.params}</p>}
    {errors.modes && <p className={admin.fieldError} role="alert">{errors.modes}</p>}
    <p id="query-hint" className={admin.hintMuted}>
      Suggested names channel_page, player_rank and server_leaderboard are draft fixture names, not a confirmed production allowlist. The server decides which names it accepts.
      Quote database IDs as strings.
    </p>
    <div className={admin.plans}>
      <PlanCard title="Left" result={results.left} current={current} isMock={isMock} />
      <PlanCard title="Right" result={results.right} current={current} isMock={isMock} />
    </div>
  </section>;
}
