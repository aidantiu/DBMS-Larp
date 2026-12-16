// JC's onboarding exercise. Uses only a disposable database and synthetic fixture.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const bin = process.env.PSQL ?? 'psql';
const database = `jc_history_${process.pid}`;
const channel = '1789000000000000030';
const directory = resolve(root, 'results/jc-deep-history');
const settings = "SET random_page_cost=1.1; SET work_mem='4MB';\n";
const offsetQuery = `SELECT id, author_id FROM messages_raw WHERE channel_id = ${channel} ORDER BY id DESC LIMIT 50 OFFSET 20000;`;
const indexSql = 'CREATE INDEX jc_history_page_idx ON messages_raw (channel_id, id);\nANALYZE messages_raw;';

function run(sql, target = database, file = false) {
  const result = spawnSync(bin, ['-X','-q','-tA','-v','ON_ERROR_STOP=1','-d',target,
    ...(file ? ['-f',resolve(root,sql)] : [])], {
    input: file ? undefined : settings + sql,
    encoding:'utf8', maxBuffer:16*1024*1024,
  });
  if (result.error || result.status !== 0) throw new Error(`${result.error ?? result.stderr}\n${sql}`);
  return result.stdout.replace(/\r\n/g,'\n').trim();
}
function rows(sql) {
  return run(sql).split('\n').filter(Boolean).map(line => {
    assert(/^\d+\|\d+$/.test(line));
    const [id, author_id] = line.split('|');
    return {id,author_id};
  });
}
function explain(sql) { return JSON.parse(run('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) '+sql)); }
function nodes(plan) { return [plan,...(plan.Plans ?? []).flatMap(nodes)]; }
function summary(plan) {
  const top=plan[0].Plan;
  const scan=nodes(top).find(n => ['Seq Scan','Index Scan','Index Only Scan','Bitmap Heap Scan'].includes(n['Node Type']));
  return {
    nodes:nodes(top).map(n=>n['Node Type']),
    scan_output_rows:scan['Actual Rows'],
    scan_rows_removed:scan['Rows Removed by Filter'] ?? 0,
    hit_blocks:top['Shared Hit Blocks'] ?? 0,
    read_blocks:top['Shared Read Blocks'] ?? 0,
    execution_ms:plan[0]['Execution Time'],
  };
}
function tableLine(label,s) {
  return `| ${label} | ${s.nodes.join(' → ')} | ${s.scan_output_rows} | ${s.hit_blocks} / ${s.read_blocks} | ${s.execution_ms} |`;
}

run(`CREATE DATABASE ${database};`,'postgres');
try {
  run('db/bootstrap.sql',database,true);
  run('db/fixtures/small.sql',database,true);
  const before=explain(offsetQuery), beforeRows=rows(offsetQuery);
  assert.equal(beforeRows.length,50);
  run(indexSql);
  const after=explain(offsetQuery), afterRows=rows(offsetQuery);
  assert.deepEqual(afterRows,beforeRows);
  const boundary=run(`SELECT id FROM messages_raw WHERE channel_id=${channel} ORDER BY id DESC LIMIT 1 OFFSET 19999;`);
  assert(/^\d+$/.test(boundary));
  const keysetQuery=`SELECT id, author_id FROM messages_raw WHERE channel_id = ${channel} AND id < ${boundary} ORDER BY id DESC LIMIT 50;`;
  const keyset=explain(keysetQuery), keysetRows=rows(keysetQuery);
  assert.deepEqual(keysetRows,beforeRows);
  assert(keysetRows.every(r=>BigInt(r.id)<BigInt(boundary)));
  const beforeSummary=summary(before), afterSummary=summary(after), keysetSummary=summary(keyset);
  const runtime=run("SELECT json_build_object('version',version(),'shared_buffers',current_setting('shared_buffers'),'work_mem',current_setting('work_mem'),'random_page_cost',current_setting('random_page_cost'));");
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value]));
  const date=`${parts.year}-${parts.month}-${parts.day}`;
  const report={tested_at:new Date().toISOString(),runtime:JSON.parse(runtime),fixture:true,benchmark:false,
    seed:{users:200,servers:2,messages:25200,channel_messages:25100},
    queries:{offset:offsetQuery,keyset:keysetQuery},index_sql:indexSql,
    output_check:{rows:50,offset_index_same_order:true,keyset_same_order:true,cursor:boundary},
    summaries:{before:beforeSummary,after_index:afterSummary,keyset:keysetSummary}};
  const finding=afterSummary.nodes.some(n=>['Index Scan','Index Only Scan'].includes(n)) && !afterSummary.nodes.includes('Sort')
    ? `Adding the index removed the scan/sort path, but OFFSET still consumed ${afterSummary.scan_output_rows} scan rows to return 50. The matched keyset query consumed ${keysetSummary.scan_output_rows} scan rows.`
    : 'The planner retained a scan/sort path on this small fixture after indexing; the index alone does not guarantee an ordered index plan. The OFFSET and keyset result checks still match.';
  mkdirSync(directory,{recursive:true});
  for(const [name,value] of Object.entries({'before-offset.json':before,'after-index-offset.json':after,'after-keyset.json':keyset,
    'rows.json':{before:beforeRows,after_index:afterRows,keyset:keysetRows},'validation.json':report})) {
    writeFileSync(resolve(directory,name),JSON.stringify(value,null,2)+'\n');
  }
  const command=q=>'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)\n'+q;
  const markdown=`---
owner: JC
status: Proposed
spec_version: 2
last_updated: ${date}
---

# JC onboarding handoff: history after skipping 20,000 messages

**Query:** The assigned deep-history exercise from [onboarding](../../docs/onboarding/05-first-exercise.md), using the repository's deterministic synthetic fixture because the shared workshop script is absent. This is development evidence; peer acceptance is pending.

**Runtime:** ${report.runtime.version}. Session work_mem=${report.runtime.work_mem}, random_page_cost=${report.runtime.random_page_cost}, shared_buffers=${report.runtime.shared_buffers}. This exercise records query plans and output equivalence. Container quota verification and full-seed/Host A benchmarking use their separate acceptance procedures.

## Exact commands

Load an empty disposable database with [bootstrap](../../db/bootstrap.sql) and the [small fixture](../../db/fixtures/small.sql). The fixture has 25,100 messages in the selected channel. Set the session values, then run the same OFFSET query before and after adding only its message index:

\`\`\`sql
${settings.trim()}
${command(offsetQuery)}

${indexSql}
${command(offsetQuery)}
\`\`\`

The follow-up cursor is the row immediately before the OFFSET window, selected at OFFSET 19,999. It is ${boundary}; the cursor is exclusive:

\`\`\`sql
${command(keysetQuery)}
\`\`\`

## Before and after evidence

| Case | Plan nodes | Scan output rows | Shared hits / reads | Execution ms |
| --- | --- | --- | --- | --- |
${tableLine('Before index, OFFSET',beforeSummary)}
${tableLine('After index, OFFSET',afterSummary)}
${tableLine('After index, keyset',keysetSummary)}

Scan output rows means the scan node's Actual Rows, not total disk rows visited. Before-index filtering additionally removed ${beforeSummary.scan_rows_removed} rows. Buffers are top-plan hit/read counts; cached blocks are still work. These sequential runs have different cache states, so timings are diagnostics rather than a controlled speedup claim.

**Output check:** All three queries return the same 50 IDs and author IDs in exactly the same order. IDs are stored as decimal strings in [rows.json](rows.json). Every keyset ID is below the cursor. Boundary IDs: first ${beforeRows[0].id}, last ${beforeRows.at(-1).id}.

**Finding:** ${finding}

**Next test:** Repeat on Ethan's approved full seed at matched history depths, following Aidan's reset/warm-up procedure, and compare buffers and row counts before making performance claims.

## Reproduce and review

Run node db/tools/history-exercise.mjs with PSQL pointing to PostgreSQL 17's client and PGHOST, PGPORT and PGUSER set for a local disposable server. It creates/drops only its own jc_history_PID database and regenerates this directory. For the existing isolated native cluster, use port 55432 and user jc_test. Credentials come from the process environment and are not written here.

Evidence: [before plan](before-offset.json), [indexed OFFSET plan](after-index-offset.json), [keyset plan](after-keyset.json), [runtime and checks](validation.json).

Reviewer checklist: confirm the 50 ordered ID pairs match, inspect scan rows and buffers, verify the exclusive cursor, and approve or correct the finding. No peer approval is recorded yet.
`;
  writeFileSync(resolve(directory,'README.md'),markdown);
  console.log(JSON.stringify({runtime:report.runtime,output_check:report.output_check,summaries:report.summaries,artifact:'results/jc-deep-history/README.md'},null,2));
} finally {
  run(`DROP DATABASE ${database} WITH (FORCE);`,'postgres');
}
