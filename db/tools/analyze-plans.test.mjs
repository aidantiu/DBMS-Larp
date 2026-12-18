import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, sep, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { auditPlans, summarizePlan } from './analyze-plans.mjs';
import { manifest, queriesAt } from './registry.mjs';

const write = (path, value) => writeFileSync(path, JSON.stringify(value));
const leaf = (overrides = {}) => ({ 'Node Type': 'Index Only Scan', 'Relation Name': 'messages_p01', 'Actual Rows': 5, 'Actual Loops': 2, 'Heap Fetches': 7, 'Shared Hit Blocks': 6, 'Shared Read Blocks': 2, ...overrides });
const plan = () => [{ Plan: { 'Node Type': 'Append', 'Actual Rows': 10, 'Actual Loops': 1, 'Shared Hit Blocks': 10, 'Shared Read Blocks': 3, 'Subplans Removed': 14,
  Plans: [leaf(), leaf({ 'Relation Name': 'messages_p00', 'Actual Rows': 0, 'Actual Loops': 0, 'Heap Fetches': 0 })] }, 'Execution Time': 1.5, 'Planning Time': 0.1 }];

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'jc-plan-audit-'));
  t.after(() => {
    const target = realpathSync(root), allowed = realpathSync(tmpdir());
    if (!target.startsWith(allowed + sep) || !basename(target).startsWith('jc-plan-audit-')) throw new Error('unsafe test cleanup');
    rmSync(target, { recursive: true, force: true });
  });
  return root;
}
function bundle(root, step, run = 'run-1', overrides = {}) {
  const dir = join(root, step, 'explain', run);
  mkdirSync(dir, { recursive: true });
  const queries = queriesAt(step);
  write(join(dir, 'metadata.json'), { step, run_id: run, commit: 'a'.repeat(40), worktree_dirty: false, baseline_checksum: 'b'.repeat(64) + '  cluster.tar', query_count: queries.length, ...overrides });
  write(join(dir, 'queries.json'), { version: manifest.version, queries: queries.map(query => ({ name: query.name, variants: [{ file: query.file, steps: [step] }] })) });
  for (const query of queries) {
    write(join(dir, `${query.name}.json`), plan());
    writeFileSync(join(dir, `${query.name}.args`), '42\n');
  }
  return dir;
}

test('retains root buffers, per-loop rows, reported heap fetches and executed partitions without double counting', () => {
  const summary = summarizePlan(plan());
  assert.equal(summary.root_buffers['Shared Hit Blocks'], 10);
  assert.equal(summary.scans[0].rows_times_loops, 10);
  assert.equal(summary.scans[0].heap_fetches_reported, 7); // not multiplied by loops
  assert.deepEqual(summary.partition_relations_present, ['messages_p00', 'messages_p01']);
  assert.deepEqual(summary.partition_relations_executed, ['messages_p01']);
  assert.equal(summary.subplans_removed[0].count, 14);
  assert.equal(summary.root_buffers['Shared Written Blocks'], null); // not invented zero
});
test('accepts complete requested bundles without claiming all steps or full-seed acceptance', t => {
  const root = fixture(t); bundle(root, 'A8', 'run-1', { private_extra_field: 'never-export', explain_timeout_ms: 180000 }); bundle(root, 'A11');
  const report = auditPlans(root, ['A8', 'A11']);
  assert.equal(report.requested_coverage_complete, true);
  assert.equal(report.all_must_steps_complete, false);
  assert.equal(report.full_seed_acceptance, false);
  assert(!JSON.stringify(report).includes('never-export'));
  assert.equal(report.runs.find(run => run.step === 'A8').explain_timeout_ms,180000);
  assert.equal(report.runs.find(run => run.step === 'A11').explain_timeout_ms,null);
});
test('empty evidence remains incomplete across all Must steps', t => {
  const report = auditPlans(fixture(t));
  assert.deepEqual(report.missing_or_incomplete_steps, manifest.steps);
  assert.equal(report.requested_coverage_complete, false);
});
test('missing arguments and malformed/estimated plans fail closed', t => {
  const root = fixture(t), dir = bundle(root, 'A8');
  rmSync(join(dir, 'channel_page.args'));
  write(join(dir, 'player_rank.json'), [{ Plan: { 'Node Type': 'Index Only Scan' } }]);
  const report = auditPlans(root, ['A8']);
  assert.equal(report.requested_coverage_complete, false);
  assert(report.issues.some(issue => issue.includes('channel_page: missing')));
  assert(report.issues.some(issue => issue.includes('ANALYZE')));
});
test('absent BUFFERS counters cannot pass a complete evidence audit', t => {
  const root = fixture(t), dir = bundle(root, 'A8'), document = plan();
  delete document[0].Plan['Shared Read Blocks'];
  write(join(dir, 'channel_page.json'), document);
  assert(auditPlans(root, ['A8']).issues.some(issue => issue.includes('BUFFERS')));
});
test('dirty captures and invalid load runs retain plans but fail coverage acceptance', t => {
  const root = fixture(t); bundle(root, 'A8', 'run-1', { worktree_dirty: true });
  writeFileSync(join(root, 'A8', 'run-1.invalid'), 'dropped iterations');
  const report = auditPlans(root, ['A8']);
  assert(report.runs[0].plans.length > 0);
  assert.equal(report.runs[0].load_run_invalid, true);
  assert.equal(report.requested_coverage_complete, false);
});
test('mixed baselines, commits and query arguments cannot be silently combined', t => {
  const root = fixture(t); bundle(root, 'A8');
  const dir = bundle(root, 'A11', 'run-2', { baseline_checksum: 'c'.repeat(64), commit: 'd'.repeat(40) });
  writeFileSync(join(dir, 'channel_page.args'), '43\n');
  const report = auditPlans(root, ['A8', 'A11']);
  assert(report.issues.some(issue => issue.includes('multiple baseline')));
  assert(report.issues.some(issue => issue.includes('multiple source commits')));
  assert(report.issues.some(issue => issue.includes('query arguments differ')));
});
test('captured registry drift and unsafe SQL basenames are rejected', t => {
  const root = fixture(t), dir = bundle(root, 'A8');
  const captured = JSON.parse(readFileSync(join(dir, 'queries.json')));
  captured.queries.pop(); write(join(dir, 'queries.json'), captured);
  const meta = JSON.parse(readFileSync(join(dir, 'metadata.json'))); meta.query_count--; write(join(dir, 'metadata.json'), meta);
  assert(auditPlans(root, ['A8']).issues.some(issue => issue.includes('registry differs')));
  captured.queries[0].variants[0].file = '../outside.sql'; write(join(dir, 'queries.json'), captured);
  assert(auditPlans(root, ['A8']).issues.some(issue => issue.includes('captured SQL variant')));
});
test('CLI writes the audit, leaves sources intact and exits 2 on missing coverage', t => {
  const root = fixture(t), dir = bundle(root, 'A8'), metadata = readFileSync(join(dir, 'metadata.json'), 'utf8');
  const tool = resolve('db/tools/analyze-plans.mjs'), out = join(root, '.audit');
  const complete = spawnSync(process.execPath, [tool, root, '--out', out, '--steps', 'A8'], { encoding: 'utf8' });
  assert.equal(complete.status, 0, complete.stderr);
  assert.equal(readFileSync(join(dir, 'metadata.json'), 'utf8'), metadata);
  const partial = spawnSync(process.execPath, [tool, root, '--out', out], { encoding: 'utf8' });
  assert.equal(partial.status, 2, partial.stderr);
  assert.equal(JSON.parse(readFileSync(join(out, 'plan-audit.json'))).all_must_steps_complete, false);
});
