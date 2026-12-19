// Local-only forward ablation on an explicitly named disposable clone.
import {spawn} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {manifest,queriesAt,queryDir} from './registry.mjs';
import {summarizePlan} from './analyze-plans.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const db=process.env.PGDATABASE, out=resolve(process.env.LOCAL_SQL_EVIDENCE_DIR??'results/jc-full-seed-local-2026-12-19');
if(!/^jc_sql_full_\d+$/.test(db??'')||!['127.0.0.1','localhost'].includes(process.env.PGHOST))throw Error('requires localhost and disposable PGDATABASE=jc_sql_full_<digits>');
if(existsSync(out))throw Error('choose a fresh evidence directory');
mkdirSync(out,{recursive:true});const argsDir=resolve(out,'args');mkdirSync(argsDir);
const hash=x=>createHash('sha256').update(x).digest('hex');
const literal=x=>`'${String(x).replaceAll("'","''")}'`;
async function sql(text,file=false){
 return await new Promise((yes,no)=>{const p=spawn(process.env.PSQL??'psql',['-X','-q','-tA','-v','ON_ERROR_STOP=1','-d',db,...(file?['-f',text]:[])],{env:process.env});let data='',err='';p.stdout.on('data',b=>data+=b);p.stderr.on('data',b=>err+=b);p.on('error',no);p.on('close',c=>c===0?yes(data.trim()):no(Error(err.slice(-5000))));if(!file)p.stdin.end(text);else p.stdin.end();});
}
async function json(q){return JSON.parse(await sql(q));}
const initial=await sql("SELECT step||':'||dirty FROM ablation_state WHERE id");if(initial!=='A0:false')throw Error('clone must start clean A0');
const report={scope:'local engineering run; sequential warm forward chain, not Host A, not cold-restored repeats or a load gate',database:db,started_utc:new Date().toISOString(),steps:[],equivalence:[],settings:await json("SELECT json_build_object('version',version(),'work_mem',current_setting('work_mem'),'shared_buffers',current_setting('shared_buffers'),'random_page_cost',current_setting('random_page_cost'),'track_io_timing',current_setting('track_io_timing'))")};
function save(){writeFileSync(resolve(out,'run.json'),JSON.stringify(report,null,2)+'\n');}
const ch=await sql('SELECT channel_id FROM messages GROUP BY channel_id ORDER BY count(*) DESC,channel_id LIMIT 1');
const srv=await sql(`SELECT server_id FROM channels WHERE id=${ch}`);
const users=(await sql(`SELECT author_id FROM messages WHERE channel_id=${ch} GROUP BY author_id ORDER BY count(*) DESC,author_id LIMIT 2`)).split(/\r?\n/);
const [u1,u2]=users, before=await sql(`SELECT id FROM messages WHERE channel_id=${ch} ORDER BY id DESC OFFSET 19999 LIMIT 1`);
const nonmember=await sql(`SELECT id FROM users u WHERE NOT EXISTS(SELECT FROM server_members m WHERE m.server_id=${srv} AND m.user_id=u.id) ORDER BY id LIMIT 1`);
const mid=await sql(`SELECT id FROM matches WHERE server_id=${srv} ORDER BY id DESC LIMIT 1`);
const key=await sql(`SELECT idempotency_key FROM matches WHERE id=${mid}`);
const outsider=await sql(`SELECT user_id FROM server_members m WHERE server_id=${srv} AND NOT EXISTS(SELECT FROM match_players p WHERE p.match_id=${mid} AND p.user_id=m.user_id) ORDER BY user_id LIMIT 1`);
const mmr=Number(await sql(`SELECT mmr FROM player_ratings WHERE server_id=${srv} AND user_id=${u1}`));
for(const v of [ch,srv,u1,u2,before,nonmember,mid,outsider])if(!/^\d+$/.test(v??''))throw Error('missing numeric full-seed fixture');
const values=new Map(),put=(name,x)=>values.set(name,x);
put('channel_context__shared',ch);put('channel_history_offset__raw',`${ch},401,50`);put('current_user__shared',u1);
for(const v of ['raw','sql']){
 put(`channel_history__${v}`,`${ch},${before},50`);put(`channel_oldest__${v}`,`${ch},50`);put(`channel_page__${v}`,`${ch},50`);
 put(`match_insert__${v}`,`1889000000000000001,${srv},'explain-match','2026-12-15T00:00:00Z'::timestamptz,true,'synthetic',NULL`);
 put(`match_player_insert__${v}`,`${mid},${outsider},1,${mmr},${mmr+16}`);put(`message_insert__${v}`,`${ch},1889234567890123456,${u1},'explain message','2026-12-15T00:00:00Z'::timestamptz`);put(`server_leaderboard__${v}`,`${srv},100`);
}
put('match_claim__shared',`'explain-new','{"server_id":"${srv}"}'::jsonb`);put('match_complete__shared',`'explain-new','{"id":"1889000000000000001"}'::jsonb`);put('match_replay__shared',literal(key));put('match_results_channel__shared',srv);
put('message_batch_members__sql',`ARRAY[${ch},${ch}]::bigint[],ARRAY[${u1},${nonmember}]::bigint[]`);
for(const v of ['buckets','raw','sql']){put(`page_ranks__${v}`,`${srv},ARRAY[${u1},${u2}]::bigint[]`);put(`player_rank__${v}`,`${srv},${u1}`);put(`rating_lock__${v}`,`${srv},ARRAY[${u1},${u2}]::bigint[]`);put(`rating_update__${v}`,`${srv},${u1},${mmr+25}`);}
put('rating_server_lock__shared',srv);put('server_channels__shared',srv);put('server_exists__shared',srv);put('user_name__shared',u1);put('user_servers__shared',`${u1},NULL,50`);
for(const v of ['fts','guild','raw','substring'])put(`server_search__${v}`,`${srv},'baron',25`);
for(const [name,v] of values)writeFileSync(resolve(argsDir,name+'.args'),v+'\n');
report.arguments={channel:ch,server:srv,users,before,source_match:mid};
const offset=await sql(`SELECT id FROM messages WHERE channel_id=${ch} ORDER BY id DESC OFFSET 20000 LIMIT 50`),cursor=await sql(`SELECT id FROM messages WHERE channel_id=${ch} AND id<${before} ORDER BY id DESC LIMIT 50`);
if(offset!==cursor)throw Error('deep-history offset/keyset mismatch');report.deep_history={skipped:20000,rows:offset.split(/\r?\n/).length,identical:true,ids_sha256:hash(offset)};save();
const baseline=new Map();
for(const step of manifest.steps){
 console.log(`Starting ${step}`);const entry={step,migration_seconds:0,maintenance_seconds:0,plans:[]};report.steps.push(entry);save();
 if(step!=='A0'){
  await sql('UPDATE ablation_state SET dirty=true WHERE id');const path=resolve(root,`db/migrations/ablation/${step}.sql`);const start=performance.now();
  if(existsSync(path))await sql(path,true);entry.migration_seconds=(performance.now()-start)/1000;await sql(`UPDATE ablation_state SET step=${literal(step)},dirty=false,applied_at=now() WHERE id`);
 }
 let start=performance.now();await sql(['A0','A1'].includes(step)?'ANALYZE;':'VACUUM (ANALYZE);');entry.maintenance_seconds=(performance.now()-start)/1000;
 const dir=resolve(out,step);mkdirSync(dir);writeFileSync(resolve(dir,'queries.json'),JSON.stringify(queriesAt(step),null,2));
 for(const q of queriesAt(step)){
  const args=values.get(q.file.replace(/\.sql$/,''));if(!args)throw Error('no fixture: '+q.file);
  const types=q.parameters.map(p=>p.type).join(','),body=readFileSync(resolve(queryDir,q.file),'utf8');
  const setup=q.setup?`PREPARE evidence_setup(${types}) AS ${q.setup}\nEXECUTE evidence_setup(${args});`:'';
  const prefix=`BEGIN;SET LOCAL statement_timeout='120s';${setup}\nPREPARE q(${types}) AS ${body}\n`;
  const raw=await sql(prefix+`EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) EXECUTE q(${args});ROLLBACK;`);
  const plan=JSON.parse(raw);writeFileSync(resolve(dir,q.name+'.json'),JSON.stringify(plan,null,2)+'\n');writeFileSync(resolve(dir,q.name+'.args'),args+'\n');
  entry.plans.push({name:q.name,file:q.file,sql_sha256:hash(body),...summarizePlan(plan)});
  if(['channel_page','channel_history','page_ranks','player_rank','server_leaderboard'].includes(q.name)){
   const result=await sql(prefix+`EXECUTE q(${args});ROLLBACK;`);if(baseline.has(q.name)&&baseline.get(q.name)!==result)throw Error('logical result drift: '+step+' '+q.name);baseline.set(q.name,result);report.equivalence.push({step,name:q.name,sha256:hash(result)});
  }
 }
 entry.relations=await json("SELECT coalesce(json_agg(t),'[]') FROM(SELECT relname,n_live_tup,n_dead_tup,pg_relation_size(relid) heap_bytes,pg_indexes_size(relid) index_bytes,pg_total_relation_size(relid) total_bytes FROM pg_stat_user_tables ORDER BY relname)t");
 save();console.log(`Completed ${step}: ${entry.plans.length} plans, migration ${entry.migration_seconds.toFixed(3)}s`);
}
const bad=await sql(`SELECT count(*) FROM((SELECT server_id,mmr/25 bucket,count(*) players FROM player_ratings GROUP BY 1,2 EXCEPT SELECT server_id,bucket,players FROM rating_buckets WHERE players>0) UNION ALL(SELECT server_id,bucket,players FROM rating_buckets WHERE players>0 EXCEPT SELECT server_id,mmr/25,count(*) FROM player_ratings GROUP BY 1,2))t`);
if(bad!=='0')throw Error('bucket recount differs');report.bucket_recount_matches=true;report.finished_utc=new Date().toISOString();save();console.log('Full local SQL evidence complete');
