import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { crashed, describeDeployment, describeJob, describePod, ready, waiting, warn } from './helpers.ts';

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
  for (const [, option] of help.stdout.matchAll(/^  (--[a-z-]+)/gm)) assert.ok(readme.includes(`\`${option}\``), option);
});

const table = (rows: string[]) => ['NAME                      READY   STATUS             RESTARTS   AGE', ...rows].join('\n');
const many = `${table(['api-1   1/1     Running            0          3d', 'api-2   1/1     Running            0          3d', 'jobs-1  0/1     Pending            0          9m', 'web-1   0/1     ImagePullBackOff   0          14m'])}\n\n${describePod({ name: 'orders-1', containers: [crashed(137, 'OOMKilled')] })}`;

test('four or more pods get a summary before the details, with failing pods first', () => {
  const r = cli([], many);
  assert.equal(r.status, 0);
  const lines = r.stdout.split('\n');
  const at = lines.findIndex((l) => l.startsWith('Pods: 5 named, 2 with findings, 1 not healthy and not explained, 2 healthy'));
  assert.ok(at >= 0, r.stdout);
  assert.match(lines[at + 1], /^ {2}web-1\s+ImagePullBackOff\s+The image could not be pulled/);
  assert.match(lines[at + 2], /^ {2}orders-1\s+Running\s+Container was killed for running out of memory/);
  assert.match(lines[at + 3], /^ {2}jobs-1\s+Pending\s+no rule matched/);
  assert.equal(lines[at + 4], '', 'healthy pods are only counted');
  assert.match(r.stdout, /1\. Container was killed[\s\S]*Evidence:/, 'details still follow');
});
test('a pod that runs but is not ready is not counted as healthy', () => {
  const r = cli(['--summary'], table(['api-1   1/1     Running   0          3d', 'api-2   0/1     Running   0          3d', 'api-3   2/2     Running   0          3d']));
  assert.match(r.stdout, /^Pods: 3 named, 0 with findings, 1 not healthy and not explained, 2 healthy\n {2}api-2\s+Running\s+no rule matched/m);
});
test('fewer than four pods get no summary unless asked', () => {
  assert.doesNotMatch(cli([], text).stdout, /^Pods: /m);
  const r = cli(['--summary'], text);
  assert.match(r.stdout, /^Pods: 1 named, 1 with findings/m);
});
test('--summary leaves out the details and says how to get them', () => {
  const r = cli(['--summary'], many);
  assert.equal(r.status, 0);
  assert.doesNotMatch(r.stdout, /Evidence:|To confirm:|Possible fixes:/);
  assert.match(r.stdout, /2 findings in all\. Run again without --summary/);
  const job = cli(['--summary'], describeJob({ events: [warn('BackoffLimitExceeded', 'Job has reached the specified backoff limit', 'job-controller')] }));
  assert.match(job.stdout, /job\/nightly-report-28391040\s+The Job gave up/);
  assert.match(cli(['--summary'], describePod({ containers: [ready] })).stdout, /No rule matched\./);
});
test('the JSON report counts the findings of each pod', () => {
  const r = JSON.parse(cli(['--json'], many).stdout);
  assert.deepEqual(r.pods.map((p: { name: string; findings: number; top?: string }) => [p.name, p.findings, p.top]), [
    ['api-1', 0, undefined], ['api-2', 0, undefined], ['jobs-1', 0, undefined], ['web-1', 1, 'The image could not be pulled, but the text does not say why'], ['orders-1', 1, 'Container was killed for running out of memory'],
  ]);
});
test('the exit status stays 0 for a found cause unless --fail-on-cause is given', () => {
  assert.equal(cli([], text).status, 0);
  assert.equal(cli(['--json'], text).status, 0);
  assert.equal(cli(['--fail-on-cause'], text).status, 3);
  assert.equal(cli(['--fail-on-cause', '--json'], text).status, 3);
  assert.equal(cli(['--fail-on-cause', '--summary', '--share'], text).status, 3);
});
test('--fail-on-cause does not fail on clues, low confidence, healthy pods or nothing found', () => {
  const ok = (input: string, why: string) => assert.equal(cli(['--fail-on-cause'], input).status, 0, why);
  ok(describePod({ containers: [crashed(137)] }), 'exit code 137 alone is a clue');
  ok(describePod({ containers: [ready] }), 'healthy');
  ok(describePod({ containers: [ready], events: [warn('Failed', 'Error: secret "db-login" not found')] }), 'a cause, but the pod runs now');
  ok(table(['web-1   0/1     ImagePullBackOff   0          14m']), 'a clue from the pod list');
  ok(describeDeployment({ progressing: 'timeout' }), 'a stuck rollout is a clue');
  ok('ERROR something broke', 'no rule matched');
  assert.equal(cli(['--fail-on-cause'], describePod({ status: 'Pending', containers: [waiting('CreateContainerConfigError')], events: [warn('Failed', 'Error: secret "db-login" not found')] })).status, 3, 'a cause on a pod that is not running');
  assert.equal(cli(['--fail-on-cause'], describeJob({ deadline: 60, events: [warn('DeadlineExceeded', 'Job was active longer than specified deadline', 'job-controller')] })).status, 3, 'a cause on a Job');
  assert.equal(cli(['--fail-on-cause'], '').status, 2, 'nothing to read is still 2');
});

test('input that arrives slowly and in pieces is read to the end', async () => {
  const text = `${readFileSync('samples/oom-killed.txt', 'utf8')}\n# caf\u00e9`;
  const child = spawn(process.execPath, ['src/cli.ts', '--json']);
  let out = '';
  let err = '';
  const done = new Promise((r) => child.on('close', r));
  child.stdin.on('error', () => {}); // It stopped early. The checks below say why.
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  for (const part of [text.slice(0, 300), text.slice(300)]) {
    await new Promise((r) => setTimeout(r, 1500));
    child.stdin.write(part);
  }
  child.stdin.end();
  const status = await done;
  assert.equal(err, '');
  assert.equal(status, 0);
  assert.equal(JSON.parse(out).findings[0].rule, 'oom-killed');
});

test('--markdown prints a report for a ticket, and warns on the other stream', () => {
  const r = cli(['--markdown'], text);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^# podpaste: why pod api-6d5f9c7b8-m2xkq is failing\n\n## 1\. Container was killed for running out of memory\n/);
  assert.match(r.stderr, /--share/);
  assert.equal(cli(['--markdown', '--share'], text).stderr, '');
  assert.equal(cli(['--markdown', '--json'], text).status, 2);
  assert.equal(cli(['--markdown', '--fail-on-cause'], text).status, 3);
});

test('--pod shows one pod, with the namespace when it is given', () => {
  const two = `${describePod({ name: 'web-1', containers: [crashed(137, 'OOMKilled')] })}\n${describePod({ name: 'web-2', containers: [crashed(127)] })}`;
  const only = (args: string[]) => JSON.parse(cli([...args, '--json'], two).stdout) as { findings: { pod: string }[]; pods: { name: string }[] };
  for (const args of [['--pod', 'web-2'], ['--pod=web-2'], ['--pod', 'shop/web-2']]) {
    const r = only(args);
    assert.deepEqual(r.pods.map((p) => p.name), ['web-2']);
    assert.ok(r.findings.length && r.findings.every((f) => f.pod === 'web-2'));
  }
  const missing = cli(['--pod', 'staging/web-2'], two);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /no pod named staging\/web-2\. It has: web-1, web-2/);
  assert.equal(cli(['--pod'], two).status, 2);
  assert.equal(cli(['--pod', '--json'], two).status, 2);
});
