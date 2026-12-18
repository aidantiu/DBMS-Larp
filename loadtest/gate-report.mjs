#!/usr/bin/env node
// Gate report (role 06, Phase 4): pass or fail per mode, step and preset, from the
// runner's results/<label>/<run-id>.json records written by run-step.sh.
//
//   node loadtest/gate-report.mjs [results-dir] [label ...] > results/gate/report.md
//
// Latency is server-side p95 from the API's Server-Timing header (k6 metric
// server_total_ms, one submetric per ladder rung), the k6-side mirror of the
// Prometheus histogram the gate is officially judged on (ADR-0025). Runs that
// run-step.sh marked <id>.invalid are listed but never count toward a verdict.
// Repeats are summarized by their median p95 and the spread (spec "Benchmark methodology").
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';

const dir = process.argv[2] || 'results';
const only = new Set(process.argv.slice(3));

const STEP = { mode1: 'A0', mode2: 'A11', mode3: 'A13', 1: 'A0', 2: 'A11', 3: 'A13' };
// Server-side targets per preset (spec "Load targets", ADR-0030); null = reported only.
// p99 applies where the SLO sets one; Match Burst keeps its p95-only target (ADR-0025).
const TARGET = {
  'mixed-traffic': (step) => (step === 'A11' || step === 'A13' ? { p95: 200, p99: 400 } : null),
  'chat-flood': () => ({ p95: 200, p99: 400 }),
  'thundering-herd': (step) => (step === 'A13' ? { p95: 200, p99: 400 } : null),
  'match-burst': () => ({ p95: 250, p99: null }),
};
const GATE_RPS = 1000;

const secs = (d) => (d.match(/(\d+)([hms])/g) || []).reduce(
  (t, p) => t + parseInt(p, 10) * { h: 3600, m: 60, s: 1 }[p.slice(-1)], 0);
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};
const fmt = (x, d = 1) => (x === null || x === undefined || Number.isNaN(x) ? 'n/a' : x.toFixed(d));

// rungs extracts per-rung numbers from one run record.
function rungs(rec) {
  const m = rec.summary?.metrics || {};
  const hold = secs(rec.request.duration);
  return rec.request.rate_ladder.map((rate, i) => {
    const tag = `{scenario:rung${i + 1}_${rate}rps}`;
    const reqs = m[`http_reqs${tag}`]?.count ?? 0;
    return {
      rate,
      reqs,
      achieved: hold ? reqs / hold : 0,
      errors: m[`http_req_failed${tag}`]?.value ?? m[`http_req_failed${tag}`]?.rate ?? null,
      serverP95: m[`server_total_ms${tag}`]?.['p(95)'] ?? null,
      serverP99: m[`server_total_ms${tag}`]?.['p(99)'] ?? null,
      clientP95: m[`http_req_duration${tag}`]?.['p(95)'] ?? null,
    };
  });
}

function load() {
  const runs = [];
  if (!existsSync(dir)) return runs;
  for (const label of readdirSync(dir)) {
    const ld = join(dir, label);
    if (!statSync(ld).isDirectory() || (only.size && !only.has(label))) continue;
    for (const f of readdirSync(ld).filter((x) => x.endsWith('.json'))) {
      let rec;
      try { rec = JSON.parse(readFileSync(join(ld, f), 'utf8')); } catch { continue; }
      if (!rec?.request?.preset || !rec.request.rate_ladder) continue; // not a runner record
      const id = basename(f, '.json');
      const invalidFile = join(ld, `${id}.invalid`);
      runs.push({
        label, id, rec,
        step: STEP[rec.request.mode_or_step] || rec.request.mode_or_step,
        invalid: existsSync(invalidFile) ? readFileSync(invalidFile, 'utf8').trim().replace(/\n/g, '; ') : null,
        rungs: rungs(rec),
      });
    }
  }
  return runs.sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
}

// verdict for one group (same label and preset) at one rung rate.
function verdict(step, preset, rate, cells) {
  const p95 = median(cells.map((c) => c.serverP95).filter((x) => x !== null));
  const p99 = median(cells.map((c) => c.serverP99).filter((x) => x !== null));
  const err = median(cells.map((c) => c.errors).filter((x) => x !== null));
  if (!cells.length || p95 === null) return { p95, p99, err, result: 'no valid runs' };
  if (step === 'A0') {
    // Mode 1 passes if p95 exceeds 2,000 ms at 200 RPS or less.
    return { p95, p99, err, result: rate <= 200 && p95 > 2000 ? 'PASS (Mode 1 broke by 200 RPS)' : (rate <= 200 ? 'not yet broken' : 'past 200 RPS') };
  }
  const target = (TARGET[preset] || (() => null))(step);
  const errOk = err !== null && err < 0.01;
  if (target === null) return { p95, p99, err, result: errOk ? 'reported (no target)' : 'reported, errors >= 1%' };
  const label = target.p99 === null ? `p95 < ${target.p95} ms` : `p95 < ${target.p95} ms, p99 < ${target.p99} ms`;
  // Runs from before p(99) was exported have no p99: judge them on p95 and say so.
  const p99Ok = target.p99 === null || p99 === null || p99 < target.p99;
  const note = target.p99 !== null && p99 === null ? ' (no p99 recorded)' : '';
  return { p95, p99, err, result: p95 < target.p95 && p99Ok && errOk ? `PASS (${label})${note}` : `FAIL (target ${label}, errors < 1%)` };
}

const runs = load();
const out = [];
out.push('# Gate report', '');
out.push(`Generated ${new Date().toISOString()} from \`${dir}/\`. Server-side p95 comes from \`Server-Timing\` (k6 \`server_total_ms\`); confirm against the Prometheus snapshot in each run folder before signing off. Invalid runs are excluded from verdicts.`, '');

if (!runs.length) {
  out.push('No runner records found yet.');
  console.log(out.join('\n'));
  process.exit(0);
}

const groups = new Map();
for (const r of runs) {
  // Gate runs (5 min holds) and ladder runs (2 min holds) are judged separately.
  const k = `${r.label}|${r.rec.request.preset}|${r.rec.request.duration}`;
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(r);
}

out.push('## Verdicts', '');
out.push('| Label | Step | Preset | Hold | Rate (RPS) | Valid runs | Median server p95 (ms) | Spread (ms) | Median server p99 (ms) | Median errors | Result |');
out.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
const knees = [];
for (const [k, group] of groups) {
  const [label, preset, hold] = k.split('|');
  const step = group[0].step;
  const valid = group.filter((r) => !r.invalid && r.rec.status !== 'error');
  const rates = [...new Set(group.flatMap((r) => r.rungs.map((x) => x.rate)))].sort((a, b) => a - b);
  let knee = null;
  let kneeDone = false;
  for (const rate of rates) {
    const cells = valid.flatMap((r) => r.rungs.filter((x) => x.rate === rate && x.reqs > 0));
    const v = verdict(step, preset, rate, cells);
    // Gate runs repeat 3 times (spec "Benchmark methodology"); fewer is provisional.
    if (hold === '5m' && cells.length < 3) v.result += ` (provisional: ${cells.length} of 3 repeats)`;
    const p95s = cells.map((c) => c.serverP95).filter((x) => x !== null);
    const spread = p95s.length > 1 ? `${fmt(Math.min(...p95s))} to ${fmt(Math.max(...p95s))}` : '';
    out.push(`| ${label} | ${step} | ${preset} | ${hold} | ${rate} | ${cells.length} | ${fmt(v.p95)} | ${spread} | ${fmt(v.p99)} | ${v.err === null ? 'n/a' : (v.err * 100).toFixed(2) + '%'} | ${v.result} |`);
    // The knee is the last passing rate before the first failure after a pass.
    if (step !== 'A0' && !kneeDone) {
      if (v.result.startsWith('PASS')) knee = rate;
      else if (knee !== null) kneeDone = true;
    }
  }
  if (preset === 'mixed-traffic' && (step === 'A11' || step === 'A13') && rates.length > 1) knees.push({ label, step, hold, knee });
}

if (knees.length) {
  out.push('', '## Knees and the 70% fallback', '');
  out.push('If Mode 2\'s knee is below 1,000 RPS, the gate becomes 70% of the measured knee (spec "Load targets").', '');
  out.push('| Label | Step | Hold | Highest passing rate (RPS) | Gate |');
  out.push('| --- | --- | --- | --- | --- |');
  for (const k of knees) {
    const gate = k.knee === null ? 'no passing rung' : k.knee >= GATE_RPS ? `${GATE_RPS} RPS` : `fallback ${Math.round(k.knee * 0.7)} RPS (70% of ${k.knee})`;
    out.push(`| ${k.label} | ${k.step} | ${k.hold} | ${k.knee ?? 'none'} | ${gate} |`);
  }
}

out.push('', '## Runs', '');
out.push('| Label | Run | Preset | Status | Valid | Rungs: rate → achieved RPS, server p95, client p95, errors |');
out.push('| --- | --- | --- | --- | --- | --- |');
for (const r of runs) {
  const rs = r.rungs.map((x) => `${x.rate} → ${fmt(x.achieved, 0)}, ${fmt(x.serverP95)} ms, ${fmt(x.clientP95)} ms, ${x.errors === null ? 'n/a' : (x.errors * 100).toFixed(2) + '%'}`).join('<br>');
  out.push(`| ${r.label} | [${r.id}](${r.label}/${r.id}.json) | ${r.rec.request.preset} | ${r.rec.status} | ${r.invalid ? `no: ${r.invalid}` : 'yes'} | ${rs} |`);
}
console.log(out.join('\n'));
