import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const skip = !existsSync('dist/podpaste.mjs') && 'run npm run build first';

test('the built command line file runs on its own', { skip }, () => {
  const r = spawnSync(process.execPath, ['dist/podpaste.mjs', '--json'], { input: readFileSync('samples/oom-killed.txt', 'utf8'), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).findings[0].rule, 'oom-killed');
});

test('the page loads nothing from other sites', { skip }, () => {
  const html = readFileSync('_site/index.html', 'utf8');
  assert.match(html, /connect-src 'none'/);
  assert.doesNotMatch(html.replace(/<link rel="canonical"[^>]*>/, ''), /<(script|link|img)[^>]+(src|href)="https?:/);
});
