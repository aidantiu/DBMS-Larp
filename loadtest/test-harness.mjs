// Tests remote orchestration using disposable command stubs, never Host A.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync,mkdirSync,writeFileSync,readFileSync,cpSync,rmSync,realpathSync } from 'node:fs';
import { resolve,delimiter,dirname,sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
mkdirSync(resolve(root,'.local'),{recursive:true});
const area=mkdtempSync(resolve(root,'.local/harness-'));
const unix=p=>process.platform==='win32'?p.replace(/\\/g,'/').replace(/^([A-Za-z]):/,(_,c)=>`/${c.toLowerCase()}`):p;
const bash=process.env.BASH_BIN??'bash';
const bin=resolve(area,'bin'); mkdirSync(bin);
function stub(name,body){writeFileSync(resolve(bin,name),'#!/usr/bin/env bash\nset -euo pipefail\n'+body+'\n',{mode:0o755});}
stub('ssh',String.raw`
command=$2
if [[ $command == 'sudo -n cat /data/dbms-snapshots/baseline/cluster.sha256' ]]; then echo 'fixture-checksum cluster.tar'; exit; fi
sql=$(cat)
printf '%s\n' "$command :: $sql" >> "$TEST_EVENTS"
if [[ $command == *'bash -s --'* ]]; then
  if [[ $command == *"'restore' 'baseline'"* ]]; then echo A0 > "$TEST_STATE";
  elif [[ $command == *"'restore' 'prepared-"* ]]; then echo "$TEST_STEP" > "$TEST_STATE"; fi
  exit
fi
if [[ $sql == *"to_regclass('ablation_state')"* ]]; then echo t
elif [[ $sql == *'SELECT step FROM ablation_state;'* ]]; then cat "$TEST_STATE"
elif [[ $sql == *'INSERT INTO ablation_state'* ]]; then
  if [[ $sql =~ VALUES\ \(\'([^\']+)\',([^\)]+)\) ]]; then printf '%s %s\n' "$SHELL{BASH_REMATCH[1]}" "$SHELL{BASH_REMATCH[2]}" >> "$TEST_STATES"; echo "$SHELL{BASH_REMATCH[1]}" > "$TEST_STATE"; fi
elif [[ $sql == *'EXPLAIN (ANALYZE'* ]]; then
  if [[ $SHELL{TEST_FAILURE:-} == explain ]]; then echo 'injected plan failure' >&2; exit 1; fi
  if [[ $SHELL{TEST_FAILURE:-} == json ]]; then echo 'invalid json'; else echo '[{"Plan":{"Node Type":"Result","Actual Rows":1}}]'; fi
elif [[ $SHELL{TEST_FAILURE:-} == migrate && $sql == *'PARTITION BY HASH'* ]]; then echo 'injected migration failure' >&2; exit 1
fi
`.replaceAll('$SHELL{','${'));
stub('curl',String.raw`
if [[ " $* " == *' -X POST '* ]]; then
  n=0; [[ ! -f $TEST_COUNTER ]] || n=$(cat "$TEST_COUNTER"); n=$((n+1)); echo "$n" > "$TEST_COUNTER"
  id=fixture-run-$n
  mkdir -p "$TEST_ROOT/results/$TEST_LABEL"
  printf '{"status":"passed","summary":{"metrics":{"http_reqs":{"count":30},"dropped_iterations":{"count":%s}}}}\n' "$SHELL{TEST_DROPS:-0}" > "$TEST_ROOT/results/$TEST_LABEL/$id.json"
  printf '{"id":"%s"}\n' "$id"
else echo '{"status":"passed"}'; fi
`.replaceAll('$SHELL{','${'));
stub('sleep',':'); stub('tailscale',"echo 'pong from fixture via 127.0.0.1 in 1ms'");
function scenario(name,step='A0',extra={},options=[]){
  const dir=resolve(area,name); mkdirSync(resolve(dir,'loadtest'),{recursive:true});
  cpSync(resolve(root,'loadtest/run-step.sh'),resolve(dir,'loadtest/run-step.sh'));
  cpSync(resolve(root,'loadtest/pg-snapshot.sh'),resolve(dir,'loadtest/pg-snapshot.sh'));
  cpSync(resolve(root,'db'),resolve(dir,'db'),{recursive:true});
  writeFileSync(resolve(dir,'state'),'A0\n'); writeFileSync(resolve(dir,'events'),'');writeFileSync(resolve(dir,'states'),'');
  const env={...process.env,PATH:[bin,process.env.JQ_BIN_DIR??resolve(root,'.local/tools'),process.env.PATH??process.env.Path].join(delimiter),
    HOST_A:'fixture',K6_RUNNER_HMAC_KEY:'throwaway-test-key',TEST_STEP:step,TEST_LABEL:step,
    TEST_ROOT:unix(dir),TEST_EVENTS:unix(resolve(dir,'events')),TEST_STATE:unix(resolve(dir,'state')),
    TEST_STATES:unix(resolve(dir,'states')),TEST_COUNTER:unix(resolve(dir,'counter')),GRAFANA_TOKEN:'',...extra};
  if(process.platform==='win32') delete env.Path;
  // Git Bash prepends its own tools to PATH during startup. Prepend stubs again inside Bash.
  env.TEST_STUB_BIN=unix(bin); env.TEST_JQ_BIN=unix(process.env.JQ_BIN_DIR??resolve(root,'.local/tools'));
  const launcher='export PATH="$TEST_STUB_BIN:$TEST_JQ_BIN:$PATH"; exec bash "$@"';
  const result=spawnSync(bash,['--noprofile','--norc','-c',launcher,'harness-test',unix(resolve(dir,'loadtest/run-step.sh')),step,'--ladder','10,20','--duration','1s',...options],{env,encoding:'utf8',maxBuffer:2e6});
  if(result.error)throw result.error;
  return {...result,events:readFileSync(resolve(dir,'events'),'utf8'),states:readFileSync(resolve(dir,'states'),'utf8'),dir};
}
try{
  let r=scenario('dry','A8',{},['--dry-run']);assert.equal(r.status,0,r.stderr);assert(!r.events.includes("'restore'"));assert.equal(r.states,'');
  console.log('PASS dry run is read-only');
  for(const step of ['A0','A1','A11']){
    r=scenario(`valid-${step}`,step);assert.equal(r.status,0,r.stderr);
    assert(r.events.includes("'restore' 'baseline'"));assert(r.events.includes("'capture' 'prepared-"));
    if(step==='A0'||step==='A1')assert(!r.events.includes('VACUUM (ANALYZE);'));
    const metadata=JSON.parse(readFileSync(resolve(r.dir,`results/${step}/explain/fixture-run-2/metadata.json`),'utf8'));
    assert(metadata.query_count>0&&metadata.step===step);
    assert.equal(metadata.explain_timeout_ms,30000);
  }
  console.log('PASS snapshot reset, baseline maintenance, applicable query plans and metadata');
  r=scenario('repeat','A0',{},['--repeats','2']);assert.equal(r.status,0,r.stderr);
  assert.equal((r.events.match(/'restore' 'prepared-/g)??[]).length,2);
  console.log('PASS each repeat restores and warms independently');
  r=scenario('full-seed-timeout','A0',{EXPLAIN_TIMEOUT_MS:'180000'});assert.equal(r.status,0,r.stderr);
  assert(r.events.includes("SET LOCAL statement_timeout = '180000ms'"));
  assert.equal(JSON.parse(readFileSync(resolve(r.dir,'results/A0/explain/fixture-run-2/metadata.json'),'utf8')).explain_timeout_ms,180000);
  for(const timeout of ['0','999','600001','-1','1e6','30000;SELECT 1']) {
    r=scenario(`bad-timeout-${timeout.replace(/[^a-z0-9]/gi,'_')}`,'A0',{EXPLAIN_TIMEOUT_MS:timeout});
    assert.notEqual(r.status,0);assert.equal(r.events,'');
  }
  console.log('PASS bounded operator EXPLAIN timeout is recorded and unsafe values fail before remote work');
  for(const failure of ['explain','json']){r=scenario(`failure-${failure}`,'A0',{TEST_FAILURE:failure});assert.notEqual(r.status,0);assert(r.stderr.includes('EXPLAIN'));}
  r=scenario('failure-migrate','A8',{TEST_FAILURE:'migrate'});assert.notEqual(r.status,0);assert(r.states.trim().endsWith('A7 true'));assert(!r.states.includes('A8 false'));
  console.log('PASS failed migration remains dirty; failed/malformed plans fail evidence');
  r=scenario('dropped','A0',{TEST_DROPS:'1'});assert.equal(r.status,2,r.stderr);
  console.log('PASS dropped-iteration invalidity retains exit code 2');
}finally{
  const target=realpathSync(area), workspace=realpathSync(root), temporaryRoot=realpathSync(resolve(root,'.local'));
  if(!target.startsWith(workspace+sep)||dirname(target)!==temporaryRoot)throw new Error('Refusing cleanup outside workspace .local');
  rmSync(target,{recursive:true,force:true});
}
