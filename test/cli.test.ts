import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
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

test('a found problem and no match both end with status 0', () => {
  assert.equal(cli([], text).status, 0);
  assert.equal(cli(['--json'], text).status, 0);
  assert.equal(cli([], 'hello').status, 0);
});
test('--help, --version and --rules, and the README names every option', () => {
  const help = cli(['--help']);
  assert.equal(help.status, 0);
  assert.equal(cli(['-h']).stdout, help.stdout);
  assert.match(cli(['--version']).stdout, /^\d+\.\d+\.\d+\n$/);
  assert.equal(cli(['-v']).status, 0);
  assert.match(cli(['--rules']).stdout, /^oom-killed /);
  const readme = readFileSync('README.md', 'utf8');
  for (const [, option] of help.stdout.matchAll(/^  (--[a-z]+)/gm)) assert.ok(readme.includes(`\`${option}\``), option);
});
