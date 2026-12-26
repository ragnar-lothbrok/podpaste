import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { analyze, rules } from '../src/engine/index.ts';
import { cases } from './cases.ts';

const ids = (text: string) => analyze(text).findings.map((f) => f.rule);

test('every rule has a matching case and a near miss', () => {
  assert.deepEqual(Object.keys(cases).sort(), rules.map((r) => r.id).sort());
  for (const [id, c] of Object.entries(cases)) {
    assert.ok(Object.keys(c.match).length >= 1, `${id} needs a match`);
    assert.ok(Object.keys(c.miss).length >= 1, `${id} needs a near miss`);
  }
});

for (const [id, c] of Object.entries(cases)) {
  describe(id, () => {
    for (const [name, text] of Object.entries(c.match)) {
      test(`matches: ${name}`, () => {
        const f = analyze(text).findings.find((x) => x.rule === id);
        assert.ok(f, `expected ${id}, got: ${ids(text).join(', ') || 'nothing'}`);
        assert.ok(f.evidence.length > 0, 'has evidence');
        const lines = text.split('\n');
        for (const e of f.evidence) assert.equal(e.text, lines[e.line - 1], 'evidence is the exact input line');
        assert.ok(f.confidence.reason && f.explanation && f.next.length, 'has a reason, an explanation and a next command');
        assert.ok(f.docs.every((d) => /^https:\/\/(kubernetes\.io|docs\.docker\.com)\//.test(d.url)) && f.docs.length);
      });
    }
    for (const [name, text] of Object.entries(c.miss)) {
      test(`does not match: ${name}`, () => assert.ok(!ids(text).includes(id), `${id} should not match`));
    }
  });
}

test('a command that is not marked never changes the cluster, and nothing suggests deleting', () => {
  const writes = /\bkubectl\s+(?:apply|create|delete|edit|patch|replace|scale|set|label|annotate|taint|cordon|drain|rollout|exec|run)\b/;
  for (const c of Object.values(cases)) {
    for (const text of Object.values(c.match)) {
      for (const f of analyze(text).findings) {
        for (const x of [...f.next.map((n) => ({ body: n.run, changesCluster: n.changesCluster })), ...f.fixes]) {
          assert.ok(!/\bdelete\b|--force|\bprune\b/.test(x.body), x.body);
          if (writes.test(x.body)) assert.ok(x.changesCluster, `should be marked: ${x.body}`);
        }
      }
    }
  }
});

test('the toleration snippet skips control plane and node problem taints', () => {
  const fix = (taints: string[]) => analyze(`0/9 nodes are available: ${taints.map((t) => `3 node(s) had untolerated taint {${t}}`).join(', ')}.`).findings.find((f) => f.rule === 'unschedulable-taint')!.fixes.map((f) => f.body).join();
  assert.match(fix(['node-role.kubernetes.io/control-plane: ', 'dedicated: gpu']), /key: "dedicated"[\s\S]*value: "gpu"/);
  assert.equal(fix(['node-role.kubernetes.io/control-plane: ', 'node.kubernetes.io/unreachable: ']), '');
});
