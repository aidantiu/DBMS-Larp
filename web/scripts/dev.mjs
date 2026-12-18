// `npm run dev`: one command for the whole laptop setup.
//   - k6 runner (loadtest/runner, `go run .`) unless something already listens on RUNNER_URL's port,
//     e.g. the runner an ablation is using; that one is reused and left alone.
//   - Vite with the Discord view and /admin on labelled local fixtures (the operator gateway, #27,
//     does not exist yet), while /demo and /admin/metrics use the real runner and Prometheus.
// Ctrl-C stops everything this script started.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';

const web = fileURLToPath(new URL('..', import.meta.url));
const runnerDir = fileURLToPath(new URL('../../loadtest/runner', import.meta.url));
const envFile = fileURLToPath(new URL('../../loadtest/.env', import.meta.url));

function readEnv(path) {
  let text;
  try { text = readFileSync(path, 'utf8'); } catch { return {}; }
  const env = {};
  for (const line of text.split('\n')) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return env;
}

function listening(port) {
  return new Promise(resolve => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

const loadtestEnv = readEnv(envFile);
const runnerUrl = new URL(process.env.RUNNER_URL ?? loadtestEnv.RUNNER_URL ?? 'http://localhost:7070');
const runnerPort = Number(runnerUrl.port || 80);
const children = [];

function start(name, command, args, options) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
  for (const stream of [child.stdout, child.stderr]) {
    let rest = '';
    stream.on('data', chunk => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop();
      for (const line of lines) console.log(`[${name}] ${line}`);
    });
  }
  child.on('exit', code => {
    console.log(`[${name}] exited (${code ?? 'signal'})`);
    shutdown(code ?? 1);
  });
  children.push(child);
}

let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null) child.kill('SIGTERM');
  process.exitCode = code;
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

if (await listening(runnerPort)) {
  console.log(`[dev] runner already listening on :${runnerPort}; reusing it`);
} else {
  start('runner', 'go', ['run', '.'], {
    cwd: runnerDir,
    env: { ...process.env, ...loadtestEnv, RUNNER_ADDR: loadtestEnv.RUNNER_ADDR ?? `:${runnerPort}` },
  });
}

start('web', process.execPath, [fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url)), '--host', '127.0.0.1'], {
  cwd: web,
  env: { ...process.env, VITE_WORKSPACE_MOCKS: 'true' },
});

console.log('[dev] Discord view  http://127.0.0.1:5173/app   (local fixtures)');
console.log('[dev] Admin         http://127.0.0.1:5173/admin (local fixtures)');
console.log('[dev] Metrics       http://127.0.0.1:5173/admin/metrics');
console.log('[dev] Live demo     http://127.0.0.1:5173/demo');
