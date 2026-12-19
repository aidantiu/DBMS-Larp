// Isolated PostgreSQL integration suite. Creates/drops only jc_sql_test_<pid> databases.
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifest, queriesAt, queryDir, validateRegistry } from './registry.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const bin = process.env.PSQL ?? 'psql';
const db = `jc_sql_test_${process.pid}`;
const args = ['-X','-q','-tA','-v','ON_ERROR_STOP=1'];
function run(sql, database = db, file = false) {
  const result = spawnSync(bin, [...args, '-d', database, ...(file ? ['-f', resolve(root, sql)] : [])], {
    input: file ? undefined : sql, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) throw new Error(`${sql.slice(0,150)}\n${result.error ?? result.stderr}`);
  return result.stdout.replace(/\r\n/g,'\n').trim();
}
function fails(sql) { assert.throws(() => run(sql)); }
function json(sql) { return JSON.parse(run(`SELECT COALESCE(json_agg(t),'[]'::json) FROM (${sql.replace(/;\s*$/,'')}) t;`)); }
function execute(query, values) {
  const sql = readFileSync(resolve(queryDir, query.file), 'utf8');
  const types = query.parameters.map(p => p.type).join(',');
  return run(`BEGIN; ${setupSql(query,types,values)} PREPARE q(${types}) AS ${sql}\nEXECUTE q(${values}); ROLLBACK;`);
}
function setupSql(query,types,values) {
  return query.setup ? `PREPARE evidence_setup(${types}) AS ${query.setup}\nEXECUTE evidence_setup(${values});` : '';
}
function query(name, step, values) {
  const q = queriesAt(step).find(q => q.name === name);
  assert(q, `${name} missing at ${step}`);
  return execute(q, values);
}
const server = '1789000000000000001', user = '1789000000000000101', channel = '1789000000000000030';
const baseline = new Map();
const checks = [];
const evidence = [];
const check = (name, fn) => { fn(); checks.push(name); console.log(`PASS ${name}`); };
function checksum() { return run("SELECT md5(string_agg(concat_ws('|',channel_id,id,author_id,content,created_at),E'\\n' ORDER BY channel_id,id)) FROM messages;"); }
function apply(step, direction = '') { run(`db/migrations/ablation/${step}${direction}.sql`, db, true); }
function catalog() {
  // Compare observable schema, not generated partition/index/constraint names or OIDs.
  return json(`SELECT c.relname,a.attname,format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull,a.attgenerated
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
    WHERE n.nspname='public' AND c.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped
    AND c.relname NOT LIKE '%_raw' ORDER BY c.relname,a.attnum`);
}
function concurrent(sql) {
  return new Promise((resolvePromise,reject) => {
    const p = spawn(bin,[...args,'-d',db],{stdio:['pipe','pipe','pipe']});
    let error = '';
    p.stdout.resume(); p.stderr.on('data', d => { error += d; });
    p.on('error',reject); p.on('close',code => code === 0 ? resolvePromise() : reject(new Error(error)));
    p.stdin.end(sql);
  });
}
function bucketCheck() {
  assert.equal(run(`SELECT count(*) FROM rating_buckets b FULL JOIN
    (SELECT server_id,mmr/25 AS bucket,count(*) AS players FROM player_ratings GROUP BY server_id,mmr/25) p
    USING(server_id,bucket) WHERE COALESCE(b.players,0) <> COALESCE(p.players,0);`),'0');
}
function exactBucketRanks() {
  const rows = json(`SELECT user_id::text,mmr FROM player_ratings WHERE server_id=${server}`);
  rows.sort((a,b)=>b.mmr-a.mmr || (BigInt(a.user_id)>BigInt(b.user_id)?-1:1));
  const actual = query('page_ranks','A11',`${server},ARRAY[${rows.map(r=>r.user_id).join(',')}]::bigint[]`).split('\n');
  for (const [i,row] of rows.entries()) assert(actual.includes(`${row.user_id}|${row.mmr}|${i+1}`), `expected ${row.user_id}|${row.mmr}|${i+1}; got ${actual.find(line=>line.startsWith(row.user_id+'|'))}`);
}
run(`CREATE DATABASE ${db};`, 'postgres');
let fastDb;
try {
  check('registry files, sample arguments and unique step mappings', validateRegistry);
  run('db/bootstrap.sql', db, true); run('db/fixtures/small.sql', db, true);
  check('paired seed, unique raw identities and memberships', () => run('db/validate-seed.sql',db,true));
  check('fixture message Snowflakes encode their historical creation times', () => {
    assert.equal(run(`SELECT count(*) FROM messages
      WHERE (id >> 22) + 1420070400000 <> (extract(epoch FROM created_at) * 1000)::bigint;`), '0');
  });
  check('baseline raw tables have no indexes and autovacuum is disabled', () => {
    assert.equal(run("SELECT count(*) FROM pg_indexes WHERE tablename LIKE '%_raw';"),'0');
    assert.equal(run("SELECT count(*) FROM pg_class WHERE relname LIKE '%_raw' AND reloptions @> ARRAY['autovacuum_enabled=false'];"),'3');
  });
  const originalChecksum = checksum();
  check('rating_server_lock is a no-op before A11', () => {
    assert.equal(run(`BEGIN; SELECT lock_rating_server(${server});
      SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid(); ROLLBACK;`),'0');
  });
  for (const step of manifest.steps) {
    if (['A1b','A2','A5','A6','A7','A8','A8b','A11'].includes(step)) {
      apply(step);
      if (step !== 'A1b') {
        apply(step,'.down'); assert.equal(checksum(), originalChecksum);
        apply(step);
      }
    }
    check(`${step}: applicable SQL prepares and EXPLAIN executes with rollback`, () => {
      for (const q of queriesAt(step)) {
        const values = readFileSync(resolve(queryDir,q.file.replace(/\.sql$/,'.args')),'utf8').trim();
        const sql = readFileSync(resolve(queryDir,q.file),'utf8');
        const types = q.parameters.map(p => p.type).join(',');
        const plan = JSON.parse(run(`BEGIN; SET LOCAL statement_timeout='30s'; ${setupSql(q,types,values)}
          PREPARE q(${types}) AS ${sql}\nEXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) EXECUTE q(${values}); ROLLBACK;`));
        assert(plan[0]?.Plan, `${step}/${q.name} invalid plan`);
        evidence.push({step,query:q.name,variant:q.file,args:values,plan});
      }
      assert.equal(checksum(), originalChecksum);
    });
    check(`${step}: stable ordered rows and exact tied ranks`, () => {
      for (const [name,values] of [
        ['channel_page',`${channel},50`],['channel_oldest',`${channel},50`],
        ['player_rank',`${server},${user}`],['server_leaderboard',`${server},100`],
      ]) {
        const output = query(name,step,values);
        assert(output.length > 0);
        if (!baseline.has(name)) baseline.set(name,output); else assert.equal(output,baseline.get(name),`${step}/${name}`);
      }
      const ranked = json(`SELECT user_id::text,mmr,row_number() OVER (ORDER BY mmr DESC,user_id DESC)::integer AS rank FROM player_ratings WHERE server_id=${server}`);
      const reference = [...ranked].sort((a,b) => b.mmr-a.mmr || (BigInt(a.user_id)>BigInt(b.user_id)?-1:1));
      assert.deepEqual(ranked,reference);
      const expected = ranked.find(p => p.user_id === user);
      assert.equal(query('player_rank',step,`${server},${user}`),`${user}|${expected.mmr}|${expected.rank}`);
      if (queriesAt(step).some(q=>q.name==='page_ranks')) {
        for (const id of [user,'1789000000000000102']) {
          assert(query('page_ranks',step,`${server},ARRAY[${user},1789000000000000102]::bigint[]`).includes(query('player_rank',step,`${server},${id}`)));
        }
      }
      assert.equal(query('channel_page',step,'999,50'),'');
      assert.equal(query('player_rank',step,`${server},999`),'');
    });
  }
  check('exclusive cursor and deep OFFSET boundary', () => {
    const ids = query('channel_history','A11',`${channel},1456074548838404096,50`).split('\n').map(row=>BigInt(row.split('|')[0]));
    assert(ids.length===51 && ids.every(id=>id<1456074548838404096n));
    const rawDeep = query('channel_history_offset','A2',`${channel},401,50`);
    assert.equal(rawDeep.split('\n').length,51);
    assert.equal(rawDeep,query('channel_history','A11',`${channel},1456074465375948800,50`));
  });
  check('full-seed argument generator selects the matched exclusive cursor', () => {
    const source = readFileSync(resolve(root,'seeder/args.sh'),'utf8');
    const selector = source.match(/before=\$\(q "([^"]+)"\)/)?.[1];
    assert(selector, 'full-seed cursor selector missing');
    const cursor = run(selector.replaceAll('$ch',channel));
    assert(/^\d+$/.test(cursor), 'full-seed cursor must be one BIGINT');
    assert.equal(query('channel_history_offset','A2',`${channel},401,50`),
      query('channel_history','A11',`${channel},${cursor},50`));
  });
  check('A7 full-text semantics intentionally differ from substring', () => {
    assert.notEqual(query('server_search','A5',`${server},'baron',25`),query('server_search','A11',`${server},'baron',25`));
  });
  check('substring search treats % _ and \\ as literal text', () => {
    run(`INSERT INTO messages_raw(channel_id,id,server_id,author_id,channel_name,server_name,author_name,content,created_at)
      SELECT channel_id,1889000000000000901,server_id,author_id,channel_name,server_name,author_name,'odds 50% a_b c\\d',now()
      FROM messages_raw WHERE server_id=${server} LIMIT 1;`);
    try {
      // Unescaped, 'a%b' and 'odds_50' would match as wildcards.
      for (const [needle,hits] of [["'50% a'",1],["'a_b'",1],["'c\\d'",1],["'a%b'",0],["'odds_50'",0]]) {
        const rows = query('server_search','A0',`${server},${needle},25`);
        assert.equal(rows ? rows.split('\n').length : 0, hits, `raw search for ${needle}`);
      }
    } finally {
      run(`DELETE FROM messages_raw WHERE id=1889000000000000901;`);
    }
  });
  check('A11 database accepts every request mode once the server lock is taken', () => {
    const lockSql = readFileSync(resolve(queryDir,'rating_server_lock__shared.sql'),'utf8');
    for (const step of ['A6','A10','A11']) {
      for (const name of ['rating_lock','rating_update']) {
        const q = queriesAt(step).find(q=>q.name===name);
        const sql = readFileSync(resolve(queryDir,q.file),'utf8');
        const types = q.parameters.map(p=>p.type).join(',');
        const values = name==='rating_lock' ? `${server},ARRAY[${user}]::bigint[]` : `${server},${user},1600`;
        const statement = `PREPARE q(${types}) AS ${sql}\nEXECUTE q(${values});`;
        assert.match(run(`BEGIN; PREPARE l(bigint) AS ${lockSql}\nEXECUTE l(${server}); ${statement} ROLLBACK;`),new RegExp(`^${user}\\|`,'m'),`${step}/${name} with lock`);
        // The guard fires on writes; a bare FOR UPDATE takes no trigger.
        if (name==='rating_update') assert.throws(() => run(`BEGIN; ${statement} ROLLBACK;`),/lock_rating_server/,`${step}/${name} without lock`);
      }
    }
  });
  check('A8b server integrity and A11 lock guard', () => {
    const updateQuery=queriesAt('A11').find(q=>q.name==='rating_update');
    assert.equal(execute(updateQuery,`1789000000000000002,${user},1525`),`${user}|1525`);
    fails(`INSERT INTO messages(channel_id,id,author_id,content,created_at,server_id) VALUES(${channel},1889000000000000900,${user},'bad',now(),1789000000000000002);`);
    fails(`UPDATE player_ratings SET mmr=mmr+1 WHERE server_id=${server} AND user_id=${user};`);
    run(`BEGIN; SELECT lock_rating_server(${server}); UPDATE player_ratings SET mmr=-25 WHERE server_id=${server} AND user_id=${user};
      UPDATE player_ratings SET mmr=-1 WHERE server_id=${server} AND user_id=${user};
      DELETE FROM player_ratings WHERE server_id=${server} AND user_id=${user};
      INSERT INTO player_ratings VALUES(${server},${user},25,true); ROLLBACK;`);
    bucketCheck();
    exactBucketRanks();
    for (const mmr of [-2147483648,-50,-25,-24,-1,0,24,25,2147483647]) {
      const q = queriesAt('A11').find(q=>q.name==='player_rank');
      const sql = readFileSync(resolve(queryDir,q.file),'utf8');
      const rank = run(`BEGIN; SELECT lock_rating_server(${server}); UPDATE player_ratings SET mmr=${mmr} WHERE server_id=${server} AND user_id=${user};
        PREPARE q(bigint,bigint) AS ${sql} EXECUTE q(${server},${user}); ROLLBACK;`).trim();
      const others = json(`SELECT user_id::text,mmr FROM player_ratings WHERE server_id=${server} AND user_id<>${user}`);
      const expected = 1+others.filter(r=>r.mmr>mmr || (r.mmr===mmr && BigInt(r.user_id)>BigInt(user))).length;
      assert.equal(rank,`${user}|${mmr}|${expected}`);
    }
  });
  check('match ledger rejects incomplete commits', () => fails("INSERT INTO match_ingestions(idempotency_key,request) VALUES('incomplete','{}');"));
  const retry = `BEGIN; DO $$ DECLARE claimed text; BEGIN
    INSERT INTO match_ingestions(idempotency_key,request) VALUES('concurrent-retry','{}') ON CONFLICT DO NOTHING RETURNING idempotency_key INTO claimed;
    IF claimed IS NOT NULL THEN
      PERFORM lock_rating_server(${server});
      UPDATE player_ratings SET mmr=mmr+1 WHERE server_id=${server} AND user_id=${user};
      UPDATE match_ingestions SET result='{"id":"retry-once"}' WHERE idempotency_key=claimed;
    END IF; END $$; COMMIT;`;
  const before = Number(run(`SELECT mmr FROM player_ratings WHERE server_id=${server} AND user_id=${user};`));
  await Promise.all([concurrent(retry),concurrent(retry)]);
  check('concurrent cross-representation retry claim applies once',()=> {
    assert.equal(Number(run(`SELECT mmr FROM player_ratings WHERE server_id=${server} AND user_id=${user};`)),before+1);
    assert.equal(query('match_replay','A0',"'concurrent-retry'"),query('match_replay','A11',"'concurrent-retry'"));
  });
  const deadlocks = run('SELECT deadlocks FROM pg_stat_database WHERE datname=current_database();');
  const total = Number(process.env.SQL_BURST_MATCHES ?? '10000');
  assert(Number.isInteger(total) && total>0 && total%2===0);
  const ratingSum = run(`SELECT sum(mmr) FROM player_ratings WHERE server_id=${server};`);
  console.log(`Running ${total} transactional ten-player matches across two concurrent clients...`);
  function burst(client) {
    let sql = "SET statement_timeout='60s';\n";
    for (let i=0;i<total/2;i++) {
      const id = 1889000000000100000n+BigInt(client*total+i);
      sql += `BEGIN; SELECT lock_rating_server(${server});
        SELECT user_id FROM player_ratings WHERE server_id=${server} AND user_id BETWEEN ${user} AND 1789000000000000110 ORDER BY user_id FOR UPDATE;
        INSERT INTO matches VALUES(${id},${server},'burst-${id}',now(),true,'synthetic',NULL);
        INSERT INTO match_players SELECT ${id},user_id,CASE WHEN user_id%2=0 THEN 1 ELSE 2 END,mmr,mmr+CASE WHEN user_id%2=0 THEN 1 ELSE -1 END FROM player_ratings WHERE server_id=${server} AND user_id BETWEEN ${user} AND 1789000000000000110;
        UPDATE player_ratings SET mmr=mmr+CASE WHEN user_id%2=0 THEN 1 ELSE -1 END WHERE server_id=${server} AND user_id BETWEEN ${user} AND 1789000000000000110;
        INSERT INTO messages(channel_id,id,author_id,content,created_at) VALUES(1789000000000000031,${id},${user},'fixture match result',now()); COMMIT;\n`;
    }
    return sql;
  }
  await Promise.all([concurrent(burst(0)),concurrent(burst(1))]);
  check(`${total}-match burst: exact buckets, preserved sum, committed summaries, zero deadlocks`,()=> {
    bucketCheck();
    exactBucketRanks();
    assert.equal(run(`SELECT sum(mmr) FROM player_ratings WHERE server_id=${server};`),ratingSum);
    assert.equal(run('SELECT deadlocks FROM pg_stat_database WHERE datname=current_database();'),deadlocks);
    assert.equal(Number(run("SELECT count(*) FROM matches WHERE idempotency_key LIKE 'burst-%';")),total);
    assert.equal(Number(run('SELECT count(*) FROM match_players;')),total*10);
    assert.equal(Number(run("SELECT count(*) FROM messages WHERE content='fixture match result';")),total);
  });
  const migratedCatalog = catalog();
  for (const step of ['A11','A8b','A8','A7','A6','A5','A2']) apply(step,'.down');
  check('reverse ladder preserves all messages and removes later objects',()=> {
    assert.equal(Number(run("SELECT count(*) FROM messages WHERE content='fixture match result';")),total);
    assert.equal(run("SELECT to_regclass('rating_buckets') IS NULL;"),'t');
    assert.equal(run("SELECT relkind FROM pg_class WHERE oid='messages'::regclass;"),'r');
    fails(readFileSync(resolve(root,'db/migrations/ablation/A1b.down.sql'),'utf8'));
  });
  const fastName = `${db}_fast`;
  run(`CREATE DATABASE ${fastName};`,'postgres');
  fastDb = fastName;
  run('db/3nf_fast.sql',fastDb,true);
  // Compare by running the same catalog SQL through a temporary database switch.
  const columnSql = `SELECT c.relname,a.attname,format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull,a.attgenerated
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
    WHERE n.nspname='public' AND c.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped AND c.relname NOT LIKE '%_raw' ORDER BY c.relname,a.attnum`;
  check('final initializer matches migrated A11 column catalog',()=> {
    assert.deepEqual(JSON.parse(run(`SELECT json_agg(t) FROM (${columnSql}) t;`,fastDb)),migratedCatalog);
  });
  const report = { tested_at:new Date().toISOString(), postgres:run('SELECT version();'), fixture:true, burst_matches:total, checks };
  mkdirSync(resolve(root,'.local'),{recursive:true});
  writeFileSync(resolve(root,'.local/sql-test-report.json'),JSON.stringify(report,null,2)+'\n');
  if (process.env.SQL_EVIDENCE_DIR) {
    const directory = resolve(root,process.env.SQL_EVIDENCE_DIR);
    mkdirSync(directory,{recursive:true});
    writeFileSync(resolve(directory,'validation.json'),JSON.stringify({...report,benchmark:false,full_seed:false,host_a:false},null,2)+'\n');
    writeFileSync(resolve(directory,'explain.json'),JSON.stringify({fixture:true,benchmark:false,postgres:report.postgres,queries:evidence})+'\n');
  }
  console.log(`${checks.length} integration checks passed. Local report: .local/sql-test-report.json`);
} finally {
  if (fastDb) run(`DROP DATABASE IF EXISTS ${fastDb} WITH (FORCE);`,'postgres');
  run(`DROP DATABASE ${db} WITH (FORCE);`,'postgres');
}
