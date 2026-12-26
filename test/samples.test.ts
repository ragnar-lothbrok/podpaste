import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { analyze } from '../src/engine/index.ts';

const expected: Record<string, string[]> = {
  'oom-killed.txt': ['oom-killed'],
  'exit-137-liveness.txt': ['liveness-failed', 'exit-137'],
  'image-and-memory.yaml': ['oom-killed', 'image-not-found'],
  'image-denied.txt': ['image-denied'],
  'unschedulable.txt': ['unschedulable-resources', 'unschedulable-taint'],
  'missing-secret-key.txt': ['config-key-missing'],
  'init-and-logs.txt': ['init-failed', 'dependency-unreachable', 'exit-1'],
  'command-finished.txt': ['command-finished'],
  'events-table.txt': ['unschedulable-taint', 'crash-loop-no-detail'],
  'healthy.txt': [],
};
for (const [name, ids] of Object.entries(expected)) {
  test(`sample ${name}`, () => assert.deepEqual(analyze(readFileSync(`samples/${name}`, 'utf8')).findings.map((f) => f.rule), ids));
}

test('the rule table in the README is up to date', async () => {
  const { rules } = await import('../src/engine/index.ts');
  const readme = readFileSync('README.md', 'utf8');
  assert.match(readme, new RegExp(`There are ${rules.length} rules`));
  for (const r of rules) assert.ok(readme.includes(`| \`${r.id}\` | ${r.about}`), r.id);
});
