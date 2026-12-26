import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { crashed, describePod } from './helpers.ts';

const cli = (args: string[], input = '') => spawnSync(process.execPath, ['src/cli.ts', ...args], { input, encoding: 'utf8' });
const text = describePod({ containers: [crashed(137, 'OOMKilled', { limit: '64Mi' })] });

test('text from a pipe', () => {
  const r = cli([], text);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /1\. Container was killed for running out of memory/);
  assert.match(r.stdout, /line \d+ \|\s+Reason:\s+OOMKilled/);
  assert.match(r.stdout, /Use --share/);
});
test('JSON output', () => {
  const r = JSON.parse(cli(['--json'], text).stdout);
  assert.equal(r.findings[0].rule, 'oom-killed');
  assert.equal(r.findings[0].confidence.level, 'high');
});
test('--share', () => assert.match(cli(['--share'], text).stdout, /can miss things/));
test('bad use ends with status 2', () => {
  assert.equal(cli([], '').status, 2);
  assert.equal(cli(['--nope'], text).status, 2);
  assert.equal(cli(['/no/such/file']).status, 2);
});
test('no match says so', () => assert.match(cli([], 'hello').stdout, /No rule matched[\s\S]*What to paste next/));
