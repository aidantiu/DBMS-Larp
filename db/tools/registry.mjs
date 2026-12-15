import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

export const queryDir = resolve(dirname(fileURLToPath(import.meta.url)), '../queries');
export const manifest = JSON.parse(readFileSync(resolve(queryDir, 'manifest.json'), 'utf8'));
export function resolveStep(value) {
  const step = manifest.aliases[value] ?? value;
  if (!manifest.steps.includes(step)) throw new Error(`Unsupported SQL step: ${value}`);
  return step;
}
export function queriesAt(value) {
  const step = resolveStep(value);
  return manifest.queries.flatMap(query => query.variants.filter(v => v.steps.includes(step)).map(variant => ({ ...query, ...variant })));
}
export function validateRegistry() {
  const names = new Set();
  const files = new Set();
  const types = new Set(['bigint','bigint[]','integer','smallint','text','boolean','jsonb','timestamptz']);
  for (const query of manifest.queries) {
    if (!/^[a-z][a-z0-9_]{0,62}$/.test(query.name) || names.has(query.name)) throw new Error(`Invalid/duplicate name ${query.name}`);
    names.add(query.name);
    if (query.parameters.some(p => !types.has(p.type))) throw new Error(`Invalid parameter type in ${query.name}`);
    const active = new Set();
    for (const variant of query.variants) {
      if (basename(variant.file) !== variant.file || !/^[a-z0-9_]+\.sql$/.test(variant.file) || files.has(variant.file)) throw new Error(`Unsafe/duplicate file ${variant.file}`);
      files.add(variant.file);
      for (const step of variant.steps) {
        if (!manifest.steps.includes(step) || active.has(step)) throw new Error(`Invalid/ambiguous ${query.name} at ${step}`);
        active.add(step);
      }
      const sql = readFileSync(resolve(queryDir, variant.file), 'utf8');
      const positions = new Set([...sql.matchAll(/\$(\d+)/g)].map(m => Number(m[1])));
      if (positions.size !== query.parameters.length || [...positions].some(n => n < 1 || n > query.parameters.length)) throw new Error(`Parameter mismatch in ${variant.file}`);
      const argsFile = resolve(queryDir, variant.file.replace(/\.sql$/, '.args'));
      if (!existsSync(argsFile) || readFileSync(argsFile, 'utf8').trim().split(/\r?\n/).length !== 1) throw new Error(`Missing/split sample arguments: ${variant.file}`);
    }
  }
  return { queries: names.size, variants: files.size, steps: manifest.steps.length };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(validateRegistry()));
}
