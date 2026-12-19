import {readFileSync,writeFileSync,readdirSync,statSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
// Auditor digest pins the tool used to produce plan-audit.json; see README.
const out=dirname(fileURLToPath(import.meta.url)),root=resolve(out,'../..');
const read=p=>JSON.parse(readFileSync(p,'utf8'));
const audit=read(join(out,'plan-audit.json'));
const report={evidence_commit:'d06091d1cec9b9a43de224141e79314e44e3c8c4',auditor_commit:'082ab0d',auditor_hash_scope:'Original Windows working-copy bytes; Git may normalize line endings',auditor_sha256:'2f10dfc22a61300a9b5064d275e5914a05bae739a6777948ef170badd34d56b8',plan_count:audit.runs.reduce((n,r)=>n+r.plans.length,0),issues:audit.issues,steps:[],mode2:[],prometheus:[]};
for(const step of audit.requested_steps){
 const runs=audit.runs.filter(r=>r.step===step);const r=runs.filter(r=>!r.worktree_dirty).at(-1)??runs.at(-1);
 const wanted=['channel_page','channel_history_offset','channel_history','player_rank','server_leaderboard','server_search','rating_update'];
 report.steps.push({step,run_id:r.run_id,commit:r.commit,dirty:r.worktree_dirty,complete:r.complete,plans:r.plans.filter(p=>wanted.includes(p.name)).map(p=>({name:p.name,file:p.file,execution_ms:p.execution_ms,buffers:p.root_buffers,heap:p.scans.filter(s=>s.heap_fetches_reported!==null).map(s=>({relation:s.relation,fetches:s.heap_fetches_reported})),partitions_present:p.partition_relations_present,partitions_executed:p.partition_relations_executed,triggers:p.triggers}))});
}
for(const name of readdirSync(join(root,'results/final/mode2')).filter(n=>n.endsWith('.json'))){
 const r=read(join(root,'results/final/mode2',name)),m=r.summary.metrics;
 report.mode2.push({id:r.id,status:r.status,hold:r.request.duration,dropped_iterations:m.dropped_iterations?.count??0,requests:m.http_reqs?.count,rungs:r.request.rate_ladder.map((rate,i)=>{const s=`scenario:rung${i+1}_${rate}rps`,m95=m[`server_total_ms{${s}}`],h=m[`http_reqs{${s}}`],e=m[`http_req_failed{${s}}`];return {offered_rps:rate,requests:h?.count,achieved_rps:h?.count/(r.request.duration==='5m'?300:120),server_p95:m95?.['p(95)'],server_p99:m95?.['p(99)'],error_rate:e?.value??(e?e.passes/(e.passes+e.fails):null)}})});
}
function walk(dir){for(const n of readdirSync(dir)){const p=join(dir,n);if(statSync(p).isDirectory())walk(p);else if(p.includes('prometheus')&&n.endsWith('.json')){const bytes=statSync(p).size;try{const x=read(p);report.prometheus.push({file:p.slice(root.length+1).replaceAll('\\','/'),bytes,status:x.status,series:x.data?.result?.length??0});}catch{report.prometheus.push({file:p.slice(root.length+1).replaceAll('\\','/'),bytes,error:bytes?'invalid JSON':'empty file'});}}}}
walk(join(root,'results/final'));
writeFileSync(join(out,'measured-review.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({plans:report.plan_count,issues:report.issues.length,monitoring_files:report.prometheus.length,empty_monitoring_files:report.prometheus.filter(p=>p.error).length}));
