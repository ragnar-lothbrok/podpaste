import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { analyze, onlyPod, parse, renderMarkdown, renderText } from '../src/engine/index.ts';
import { madeBy } from '../src/engine/relate.ts';
import { crashed, describeClaim, describeDeployment, describeJob, describePod, describeService, describeStatefulSet, sched, waiting, warn } from './helpers.ts';

const links = (text: string) => Object.fromEntries(analyze(text).findings.filter((f) => f.explainedBy).map((f) => [f.rule, f.explainedBy!.map((x) => `${x.object ?? x.pod} ${x.rule}`)]));
const badImage = { status: 'Pending', containers: [waiting('ImagePullBackOff', { image: 'web:9' })], events: [warn('Failed', 'Failed to pull image "web:9": manifest unknown')] };

test('a stuck rollout points to what is wrong with its new pods', () => {
  const text = `${describeDeployment({ progressing: 'timeout' })}\n${describePod({ name: 'web-5d4f6c7b8-q9w2r', owner: 'ReplicaSet/web-5d4f6c7b8', ...badImage })}`;
  assert.deepEqual(links(text), { 'rollout-stuck': ['web-5d4f6c7b8-q9w2r image-not-found'] });
  assert.match(renderText(analyze(text)), /Explained by:\n {3}- pod web-5d4f6c7b8-q9w2r: /);
});

test('the pod of another Deployment is not blamed, also when the names start alike', () => {
  for (const [name, owner] of [['web-api-5d4f6c7b8-q9w2r', 'ReplicaSet/web-api-5d4f6c7b8'], ['orders-58c7d9f4b6-zk2vd', 'ReplicaSet/orders-58c7d9f4b6']]) {
    assert.deepEqual(links(`${describeDeployment({ progressing: 'timeout' })}\n${describePod({ name, owner, ...badImage })}`), {});
  }
});

test('the owner decides, and without one the usual form of the name does', () => {
  const pod = (name: string, owner?: string, namespace?: string) => ({ name, namespace, owner: owner && { value: owner, span: [0, 0] }, conditions: [], containers: [], events: [], logs: [] }) as never;
  const yes: [string, string, string?][] = [['web-5d4f6c7b8-q9w2r', 'deployment/web'], ['db-0', 'statefulset/db'], ['agent-x7k2p', 'daemonset/agent'], ['nightly-28391040-x7k2p', 'job/nightly'], ['odd', 'job/nightly', 'Job/nightly']];
  const no: [string, string, string?][] = [['web-api-5d4f6c7b8-q9w2r', 'deployment/web'], ['db-backup-0', 'statefulset/db'], ['web-5d4f6c7b8-q9w2r', 'deployment/web', 'ReplicaSet/web-api-5d4f6c7b8'], ['db-0', 'statefulset/db', 'StatefulSet/other'], ['web-0', 'service/web']];
  for (const [name, object, owner] of yes) assert.ok(madeBy(pod(name, owner), object), `${name} ${object}`);
  for (const [name, object, owner] of no) assert.ok(!madeBy(pod(name, owner), object), `${name} ${object}`);
  assert.ok(!madeBy(pod('db-0', undefined, 'staging'), 'statefulset/db', 'shop'), 'another namespace');
});

test('a Job that gave up and a set with missing pods point to their pods', () => {
  const job = `${describeJob({ failed: 7, events: [warn('BackoffLimitExceeded', 'Job has reached the specified backoff limit', 'job-controller')] })}\n${describePod({ name: 'nightly-report-28391040-x7k2p', owner: 'Job/nightly-report-28391040', containers: [crashed(137, 'OOMKilled')] })}`;
  assert.deepEqual(links(job), { 'job-backoff-limit': ['nightly-report-28391040-x7k2p oom-killed'] });
  const set = `${describeStatefulSet(1)}\n${describePod({ name: 'db-1', owner: 'StatefulSet/db', containers: [crashed(137, 'OOMKilled')] })}`;
  assert.deepEqual(links(set)['set-pods-missing'], ['db-1 oom-killed']);
});

test('a Service points to the pods its selector picks, and to no others', () => {
  const pod = describePod({ containers: [crashed(137, 'OOMKilled')] });
  assert.deepEqual(parse([{ name: 't', text: pod }]).pods[0].labels, { app: 'api', 'pod-template-hash': '6d5f9c7b8' });
  assert.deepEqual(links(`${describeService({ endpoints: '', selector: 'app=api' })}\n${pod}`)['service-no-endpoints'], ['api-6d5f9c7b8-m2xkq oom-killed']);
  assert.equal(links(`${describeService({ endpoints: '', selector: 'app=api,tier=front' })}\n${pod}`)['service-no-endpoints'], undefined);
  assert.equal(links(`${describeService({ endpoints: '', selector: '<none>' })}\n${pod}`)['service-no-endpoints'], undefined);
});

test('a refused connection points to the Service with that name, and not to a part of a name', () => {
  const service = describeService({ endpoints: '' });
  const log = (host: string) => `${service}\n${describePod({ containers: [crashed(1)] })}\n$ kubectl logs api-6d5f9c7b8-m2xkq -n shop --previous\ndial tcp: connect to ${host}:80: connection refused`;
  assert.deepEqual(links(log('web'))['dependency-unreachable'], ['service/web service-no-endpoints']);
  assert.deepEqual(links(log('web.shop.svc'))['dependency-unreachable'], ['service/web service-no-endpoints']);
  assert.equal(links(log('web-api'))['dependency-unreachable'], undefined);
  assert.equal(links(log('my-web'))['dependency-unreachable'], undefined);
});

test('the claim behind a waiting pod comes first, and with several claims only the one of that pod counts', () => {
  const text = readFileSync('samples/claim-and-pod.txt', 'utf8');
  assert.deepEqual(analyze(text).findings.map((f) => f.object ?? f.pod), ['persistentvolumeclaim/data-db-0', 'db-0']);
  const failed = [warn('ProvisioningFailed', 'storageclass.storage.k8s.io "fast" not found', 'persistentvolume-controller')];
  const second = describeClaim({ events: failed }).replace('data-db-0', 'data-cache-0');
  assert.deepEqual(links(`${text}\n${second}`)['unschedulable-volume'], ['persistentvolumeclaim/data-db-0 volume-claim-pending']);
  const pod = describePod({ name: 'api', node: null, status: 'Pending', containers: [{ state: { is: 'Waiting' } }], events: [sched('0/3 nodes are available: pod has unbound immediate PersistentVolumeClaims.')] });
  assert.equal(links(`${pod}\n${describeClaim({ events: failed })}\n${second}`)['unschedulable-volume'], undefined);
});

test('one pod of a report keeps what explains it', () => {
  const r = analyze(`${readFileSync('samples/claim-and-pod.txt', 'utf8')}\n${describePod({ name: 'other', containers: [crashed(127)] })}`);
  assert.deepEqual(onlyPod(r, 'db-0')!.findings.map((f) => f.rule), ['volume-claim-pending', 'unschedulable-volume']);
  assert.equal(onlyPod(r, 'nope'), undefined);
});

test('pasted text cannot leave its block in the Markdown report', () => {
  const nasty = 'Error: boom ```` <img src=x> [link](http://x.example.com) | cell';
  const md = renderMarkdown(analyze(`${describePod({ containers: [crashed(1)] })}\n${nasty}`));
  const blocks: string[] = [];
  let fence = '';
  const outside = md.split('\n').filter((l) => {
    const m = /^(`{3,})(\w*)$/.exec(l);
    if (!fence && m) { fence = m[1]; return false; }
    if (fence && l === fence) { fence = ''; return false; }
    if (fence) blocks.push(l);
    return !fence;
  }).join('\n');
  assert.equal(fence, '', 'every block is closed');
  assert.ok(blocks.some((b) => b.endsWith(nasty)), 'the line is quoted as it is');
  assert.ok(!/boom|<img/.test(outside));
  assert.ok(!/(?<!\\)<\w/.test(outside), 'placeholders such as <namespace> stay visible');
});

test('Markdown has the same findings, commands and fixes as the text report', () => {
  for (const name of ['oom-killed.txt', 'unschedulable.txt', 'rollout-and-pods.txt', 'claim-and-pod.txt', 'healthy.txt']) {
    const r = analyze(readFileSync(`samples/${name}`, 'utf8'));
    const md = renderMarkdown(r);
    assert.equal((md.match(/^## \d+\. /gm) ?? []).length, r.findings.length, name);
    for (const f of r.findings) for (const body of [...f.next.map((c) => c.run), ...f.fixes.map((x) => x.body)]) assert.ok(md.includes(body), `${name}: ${body}`);
    if (!r.findings.length) assert.match(md, /^# podpaste: no rule matched/);
  }
});
