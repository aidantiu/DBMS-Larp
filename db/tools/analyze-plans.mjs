// Read-only audit of run-step.sh's saved EXPLAIN bundles. Never connects to a DB.
import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, relative, dirname, basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { manifest, queriesAt } from './registry.mjs';

const readJson = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
const metric = (node, key) => Number.isFinite(node[key]) ? node[key] : null;
const hash = text => createHash('sha256').update(text).digest('hex');
const buffers = node => Object.fromEntries(['Shared Hit Blocks', 'Shared Read Blocks', 'Shared Dirtied Blocks', 'Shared Written Blocks', 'Temp Read Blocks', 'Temp Written Blocks'].map(key => [key, metric(node, key)]));

export function summarizePlan(document) {
  if (!Array.isArray(document) || document.length !== 1 || !document[0]?.Plan || typeof document[0].Plan['Node Type'] !== 'string') throw new Error('expected one JSON EXPLAIN plan');
  const top = document[0], nodes = [];
  function visit(node, path = 'Plan') {
    if (!node || typeof node['Node Type'] !== 'string' || !Number.isFinite(node['Actual Rows']) || !Number.isFinite(node['Actual Loops']) || node['Actual Rows'] < 0 || node['Actual Loops'] < 0) throw new Error('missing/invalid ANALYZE row or loop counters');
    nodes.push({ node, path });
    if (node.Plans !== undefined && !Array.isArray(node.Plans)) throw new Error('invalid child plans');
    for (const [i, child] of (node.Plans ?? []).entries()) visit(child, `${path}.Plans[${i}]`);
  }
  visit(top.Plan);
  if (!Number.isFinite(top['Execution Time']) || top['Execution Time'] < 0) throw new Error('missing/invalid execution time');
  const scans = nodes.filter(({ node }) => node['Node Type'].includes('Scan')).map(({ node, path }) => ({
    path, node_type: node['Node Type'], relation: node['Relation Name'] ?? null, index: node['Index Name'] ?? null,
    rows_per_loop: node['Actual Rows'], loops: node['Actual Loops'],
    rows_times_loops: node['Actual Rows'] * node['Actual Loops'],
    rows_removed_by_filter_per_loop: metric(node, 'Rows Removed by Filter'),
    heap_fetches_reported: metric(node, 'Heap Fetches'),
  }));
  const partitions = nodes.filter(({ node }) => /^messages_p\d+$/.test(node['Relation Name'] ?? ''));
  return {
    execution_ms: top['Execution Time'], planning_ms: metric(top, 'Planning Time'),
    node_types: [...new Set(nodes.map(({ node }) => node['Node Type']))],
    root_buffers: buffers(top.Plan), // Parent buffers include children: do not sum nodes.
    scans,
    partition_relations_present: [...new Set(partitions.map(({ node }) => node['Relation Name']))].sort(),
    partition_relations_executed: [...new Set(partitions.filter(({ node }) => node['Actual Loops'] > 0).map(({ node }) => node['Relation Name']))].sort(),
    subplans_removed: nodes.filter(({ node }) => Number.isFinite(node['Subplans Removed'])).map(({ node, path }) => ({ path, count: node['Subplans Removed'] })),
    sorts: nodes.filter(({ node }) => node['Sort Method']).map(({ node, path }) => ({ path, method: node['Sort Method'], space_type: node['Sort Space Type'] ?? null, space_used_kb: metric(node, 'Sort Space Used') })),
    triggers: (top.Triggers ?? []).map(trigger => ({ name: trigger['Trigger Name'] ?? trigger['Constraint Name'] ?? null, calls: metric(trigger, 'Calls'), time_ms: metric(trigger, 'Time') })),
  };
}

function bundleDirectories(root) {
  const found = [];
  function walk(path) {
    const entries = readdirSync(path, { withFileTypes: true });
    if (entries.some(entry => entry.isFile() && entry.name === 'metadata.json')) found.push(path);
    for (const entry of entries) if (entry.isDirectory() && !entry.name.startsWith('.')) walk(join(path, entry.name));
  }
  walk(root); // Symlinks are not followed; no source file is edited.
  return found.sort();
}

export function auditPlans(input, requestedSteps = manifest.steps) {
  const root = resolve(input), runs = [], issues = [];
  if (!requestedSteps.length || new Set(requestedSteps).size !== requestedSteps.length || requestedSteps.some(step => !manifest.steps.includes(step))) throw new Error('requested steps must be unique registered Must steps');
  for (const directory of bundleDirectories(root)) {
    const source = relative(root, directory).replaceAll('\\', '/') || '.';
    try {
      const meta = readJson(join(directory, 'metadata.json'));
      if (!manifest.steps.includes(meta.step)) throw new Error('unsupported or missing physical step');
      if (!requestedSteps.includes(meta.step)) continue;
      if (meta.run_id === 'preflight') continue;
      if (!/^[a-f0-9]{40}$/i.test(meta.commit ?? '') || typeof meta.worktree_dirty !== 'boolean' || !/^[a-f0-9]{64}(?:\s+\*?[^\r\n]+)?$/i.test(meta.baseline_checksum ?? '')) throw new Error('missing/invalid commit, dirty flag or baseline checksum');
      if (!/^[a-zA-Z0-9_-]+$/.test(meta.run_id ?? '')) throw new Error('unsafe or missing run ID');
      if (meta.explain_timeout_ms !== undefined && (!Number.isInteger(meta.explain_timeout_ms) || meta.explain_timeout_ms < 1000 || meta.explain_timeout_ms > 600000)) throw new Error('invalid recorded EXPLAIN timeout');
      const captured = readJson(join(directory, 'queries.json'));
      if (captured.version !== manifest.version || !Array.isArray(captured.queries)) throw new Error('missing/unsupported captured query manifest');
      const expected = [], names = new Set();
      for (const query of captured.queries) {
        if (!/^[a-z][a-z0-9_]*$/.test(query.name) || names.has(query.name) || !Array.isArray(query.variants) || query.variants.some(variant => !variant || !Array.isArray(variant.steps))) throw new Error('invalid/duplicate captured query');
        names.add(query.name);
        const variants = query.variants.filter(variant => variant.steps?.includes(meta.step));
        if (variants.length !== 1 || basename(variants[0].file) !== variants[0].file || !/^[a-z0-9_]+\.sql$/.test(variants[0].file)) throw new Error('invalid/ambiguous captured SQL variant');
        expected.push({ name: query.name, file: variants[0].file });
      }
      if (!expected.length || meta.query_count !== expected.length) throw new Error('captured query count differs from metadata');
      const run = { source, step: meta.step, run_id: meta.run_id, commit: meta.commit,
        worktree_dirty: meta.worktree_dirty, baseline_checksum: meta.baseline_checksum, query_count: meta.query_count,
        explain_timeout_ms: meta.explain_timeout_ms ?? null,
        plans: [], issues: [], load_run_invalid: existsSync(join(dirname(dirname(directory)), `${meta.run_id}.invalid`)) };
      if (meta.worktree_dirty) run.issues.push('captured worktree was dirty');
      if (run.load_run_invalid) run.issues.push('load run marked invalid; no gate acceptance');
      const current = queriesAt(meta.step).map(query => `${query.name}:${query.file}`).sort();
      if (JSON.stringify(expected.map(query => `${query.name}:${query.file}`).sort()) !== JSON.stringify(current)) run.issues.push('captured registry differs from current registered query coverage');
      for (const query of expected) {
        try {
          const args = readFileSync(join(directory, `${query.name}.args`), 'utf8').trim();
          if (!args || /[\r\n]/.test(args)) throw new Error('missing or split operator arguments');
          const summary = summarizePlan(readJson(join(directory, `${query.name}.json`)));
          if (summary.root_buffers['Shared Hit Blocks'] === null || summary.root_buffers['Shared Read Blocks'] === null) throw new Error('missing root BUFFERS counters');
          run.plans.push({ ...query, args_sha256: hash(args), ...summary });
        } catch (error) { run.issues.push(`${query.name}: ${error.code === 'ENOENT' ? 'missing plan or arguments' : error.message}`); }
      }
      run.complete = run.issues.length === 0 && run.plans.length === expected.length;
      runs.push(run);
      for (const issue of run.issues) issues.push(`${source}: ${issue}`);
    } catch (error) { issues.push(`${source}: ${error.code === 'ENOENT' ? 'missing captured manifest' : error.message}`); }
  }
  runs.sort((a,b) => requestedSteps.indexOf(a.step) - requestedSteps.indexOf(b.step) || a.run_id.localeCompare(b.run_id));
  const covered = requestedSteps.filter(step => runs.some(run => run.step === step && run.complete));
  const missing = requestedSteps.filter(step => !covered.includes(step));
  const baselines = [...new Set(runs.map(run => run.baseline_checksum.split(/\s/)[0]))];
  if (baselines.length > 1) issues.push('multiple baseline checksums: do not combine into one experiment');
  if (new Set(runs.map(run => run.commit)).size > 1) issues.push('multiple source commits: do not combine into one experiment');
  const argumentsByName = new Map();
  for (const run of runs) for (const plan of run.plans) {
    const hashes = argumentsByName.get(plan.name) ?? new Set();
    hashes.add(plan.args_sha256); argumentsByName.set(plan.name, hashes);
  }
  for (const [name, hashes] of argumentsByName) if (hashes.size > 1) issues.push(`${name}: query arguments differ between captures`);
  return {
    requested_steps: requestedSteps, complete_steps: covered, missing_or_incomplete_steps: missing,
    requested_coverage_complete: !missing.length && !issues.length,
    all_must_steps_complete: !missing.length && !issues.length && manifest.steps.every(step => requestedSteps.includes(step)),
    baseline_checksums: baselines, issues, runs,
    full_seed_acceptance: false,
    limits: ['Bundle metadata alone does not establish data provenance, Host A configuration, cache state or benchmark validity.',
      'Root buffers include descendants; buffers are not summed across nodes.',
      'Rows times loops approximates emitted scan tuples, not disk rows or pages visited; heap-fetch counters are retained as reported.',
      'Observed/executed partition names do not establish the total partition count or a partitioning speedup.',
      'A7 changes search semantics. Plan elapsed times and rollback-trigger costs are not API throughput, latency gates or commit costs.'],
  };
}

const cell = value => String(value ?? 'unreported').replaceAll('|', '\\|').replace(/[\r\n]/g, ' ');
export function markdownReport(report) {
  const lines = ['# Saved EXPLAIN evidence audit', '',
    `Requested coverage complete: **${report.requested_coverage_complete}**. All Must steps complete: **${report.all_must_steps_complete}**. Full-seed acceptance is not established by this tool.`, '',
    `Missing/incomplete steps: ${report.missing_or_incomplete_steps.join(', ') || 'none'}.`, '',
    '| Step / run | Query | Execution ms | Root shared hits / reads | Reported heap fetches by scan | Executed message partitions |',
    '| --- | --- | --- | --- | --- | --- |'];
  for (const run of report.runs) for (const plan of run.plans) {
    const heap = plan.scans.filter(scan => scan.heap_fetches_reported !== null).map(scan => `${scan.relation ?? scan.index}: ${scan.heap_fetches_reported}`).join('; ') || 'unreported';
    lines.push(`| ${cell(run.step)} / ${cell(run.run_id)} | ${cell(plan.name)} | ${cell(plan.execution_ms)} | ${cell(plan.root_buffers['Shared Hit Blocks'])} / ${cell(plan.root_buffers['Shared Read Blocks'])} | ${cell(heap)} | ${cell(plan.partition_relations_executed.join(', ') || 'none observed')} |`);
  }
  lines.push('', '## Issues', '', ...(report.issues.length ? report.issues.map(issue => `- ${cell(issue)}`) : ['No structural issues found within the requested coverage.']), '', '## Interpretation limits', '', ...report.limits.map(limit => `- ${limit}`), '',
    'PostgreSQL references: [Using EXPLAIN](https://www.postgresql.org/docs/17/using-explain.html), [Partition pruning](https://www.postgresql.org/docs/17/ddl-partitioning.html#DDL-PARTITION-PRUNING).', '');
  return lines.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2), input = args.shift();
    if (!input || input.startsWith('--')) throw new Error('usage: node db/tools/analyze-plans.mjs INPUT_DIR --out OUTPUT_DIR [--steps A0,A11]');
    let out, steps = manifest.steps;
    while (args.length) {
      const flag = args.shift(), value = args.shift();
      if (!value) throw new Error(`missing value for ${flag}`);
      if (flag === '--out') out = resolve(value);
      else if (flag === '--steps') steps = value.split(',');
      else throw new Error(`unknown option ${flag}`);
    }
    if (!out) throw new Error('--out is required');
    const report = auditPlans(input, steps);
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'plan-audit.json'), JSON.stringify(report, null, 2) + '\n');
    writeFileSync(join(out, 'plan-audit.md'), markdownReport(report));
    console.log(JSON.stringify({ runs: report.runs.length, complete_steps: report.complete_steps, missing_steps: report.missing_or_incomplete_steps, issues: report.issues.length, output: out }));
    process.exitCode = report.requested_coverage_complete ? 0 : 2;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
