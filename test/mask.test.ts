import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyze, Masker, maskReport, renderText } from '../src/engine/index.ts';
import { crashed, describePod, warn } from './helpers.ts';

const mask = (t: string) => new Masker(t).mask(t);
// Built from parts so that no scanner mistakes this file for a leak.
const fake = (prefix: string, n: number) => prefix + 'aB3dE5fG7hJ9kL1mN2pQ4rS6tU8vW0xY'.repeat(3).slice(0, n);

test('masks common secret shapes', () => {
  const secrets = [fake('gh' + 'p_', 36), 'AK' + 'IA' + 'ABCDEFGHIJKLMNOP', fake('ey' + 'J', 20) + '.' + fake('ey' + 'J', 20) + '.' + fake('', 30), fake('gl' + 'pat-', 20), fake('', 48)];
  for (const s of secrets) assert.ok(!mask(`login with ${s} failed`).includes(s), s.slice(0, 6));
  for (const t of ['DB_PASSWORD=plum-tractor', 'password: plum-tractor', '"api_key":"plum-tractor"', '    - name: DB_PASSWORD\n      value: plum-tractor', 'Authorization: Bearer plum-tractor', 'postgres://shop:plum-tractor@db/shop', '--docker-password=plum-tractor']) {
    assert.ok(!mask(t).includes('plum-tractor'), t);
  }
});

test('masks a secret everywhere once it is known', () => {
  assert.equal(mask('PASSWORD=plum-tractor\nretry with plum-tractor').match(/plum/), null);
});

test('masks private hosts, registries, nodes and addresses, the same way each time', () => {
  const t = 'Failed to pull image "hub.acme-tools.io:5000/shop/api:1": dial tcp 10.1.2.3:5000\nconnect db.prod.internal:5432\nNode:  ip-10-1-2-3.compute.internal/10.1.2.3\nagain hub.acme-tools.io';
  const out = mask(t);
  assert.doesNotMatch(out, /acme|internal|10\.1\.2\.3/);
  assert.equal(new Set(out.match(/\[ip-\d+\]/g)).size, 1);
  assert.match(out, /shop\/api:1/);
});

test('keeps text that is needed to read the report', () => {
  const keep = ['docker.io/library/nginx:1.27', 'https://kubernetes.io/docs/', 'node.kubernetes.io/not-ready', 'app.kubernetes.io/name: api', '127.0.0.1:8080', "<set to the key 'url' in secret 'db-login'>  Optional: false", 'Error: secret "db-login" not found', 'at main.js:12:4', 'version 1.31.2', '[containers sidecar]', 'secret: missing'];
  for (const t of keep) assert.equal(mask(t), t);
});

test('a shared report is masked in both formats and says that masking can miss things', () => {
  const input = `${describePod({ node: 'node-7.corp', containers: [crashed(1, 'Error', { image: 'hub.acme-tools.io/shop/api:1' })], events: [warn('Failed', 'x')] })}\nError: connect ECONNREFUSED db.acme.internal:5432 password=plum-tractor`;
  const shared = maskReport(analyze(input), input);
  for (const out of [renderText(shared), JSON.stringify(shared)]) {
    assert.doesNotMatch(out, /acme|plum|node-7\.corp/);
    assert.match(out, /can miss things/);
    assert.match(out, /https:\/\/kubernetes\.io\/docs/);
  }
});
