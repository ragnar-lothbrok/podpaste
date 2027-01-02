// Opens the built page in a real, headless Chrome, talking to it over its own debugging port.
// Skipped when Chrome or the build is missing. On CI it must run.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { CHROME, openSite } from '../scripts/chrome.ts';

const skip = process.env.CI ? false : !existsSync('_site/app.js') ? 'run npm run build first' : !CHROME ? 'Chrome not found, set CHROME_PATH' : false;

describe('the page in Chrome', { skip }, () => {
  let site: Awaited<ReturnType<typeof openSite>>;
  const run = (code: string) => site.run(code);
  const until = (code: string) => site.until(code);
  const paste = async (text: string) => {
    await run(`const t = document.getElementById('text'); t.value = ${JSON.stringify(text)}; document.getElementById('report').dataset.old = '1'; document.getElementById('report').replaceChildren(); t.dispatchEvent(new Event('input'));`);
    await until('document.getElementById("report").children.length > 0');
  };
  const sample = (name: string) => run(`const s = document.getElementById('sample'); s.value = '${name}'; s.dispatchEvent(new Event('change'));`);

  before(async () => { site = await openSite(); await site.size(1440, 900); await site.open(); });
  after(() => site?.close());

  test('the page opens with a sample and its answer, and pasting replaces the sample', async () => {
    const [cause, note] = await run(`return [document.querySelector('.readout .line').textContent, document.getElementById('detected').textContent]`);
    assert.equal(cause, 'The liveness probe is failing, so Kubernetes restarts the container');
    assert.match(note, /This is the sample exit-137-liveness\.txt/);
    await run(`const t = document.getElementById('text'); t.setSelectionRange(5, 5); t.dispatchEvent(new ClipboardEvent('paste'))`);
    assert.equal(await run(`const t = document.getElementById('text'); return t.selectionEnd - t.selectionStart === t.value.length`), true);
    await paste('hello');
    await run(`const t = document.getElementById('text'); t.setSelectionRange(1, 1); t.dispatchEvent(new ClipboardEvent('paste'))`);
    assert.equal(await run(`return document.getElementById('text').selectionEnd`), 1);
  });

  test('a warning light goes to its answer, and a mark on the tape to its line', async () => {
    await sample('init-and-logs.txt');
    assert.deepEqual(await run(`return [...document.querySelectorAll('.lamp.cause')].map((l) => l.firstChild.textContent)`), ['Init', 'Network']);
    assert.match(await run(`document.querySelectorAll('.lamp.cause')[1].click(); return document.activeElement.textContent`), /connect|reach/i);
    const [label, line] = await run(`const b = document.querySelector('.tape .key button'); b.click(); const t = document.getElementById('text'); return [b.textContent, t.value.slice(t.selectionStart, t.selectionEnd)]`);
    assert.match(label, /exit code 1/);
    assert.match(line, /Last State: +Terminated/);
  });

  test('the theme switch changes the colours without a script and is not stored', async () => {
    const colour = () => run(`return getComputedStyle(document.body).backgroundColor`);
    await site.scheme('light');
    const light = await colour();
    await run(`document.getElementById('theme-dark').click()`);
    const dark = await colour();
    assert.notEqual(dark, light);
    await site.scheme('dark');
    assert.equal(await colour(), dark);
    await run(`document.getElementById('theme-light').click()`);
    assert.equal(await colour(), light);
    await run(`document.getElementById('theme-auto').click()`);
    assert.equal(await colour(), dark);
    await site.scheme('light');
  });

  test('every sample gives an answer', async () => {
    const names = await run(`return [...document.getElementById('sample').options].slice(1).map((o) => o.value)`) as string[];
    assert.ok(names.length >= 12);
    for (const name of names) { await sample(name); assert.ok(await run(`return document.querySelectorAll('article.finding').length`) as number > 0, name); }
  });

  test('pasted text becomes an answer, and a line number selects that line', async () => {
    await paste(readFileSync('samples/oom-killed.txt', 'utf8'));
    assert.equal(await run(`return document.querySelector('.finding h3').textContent`), 'Container was killed for running out of memory');
    const [line, quoted, selected] = await run(`const b = document.querySelector('.evidence button'); b.click(); const t = document.getElementById('text'); return [b.textContent, b.parentElement.querySelector('code').textContent, t.value.slice(t.selectionStart, t.selectionEnd)]`) as string[];
    assert.equal(selected, quoted);
    assert.equal(selected, readFileSync('samples/oom-killed.txt', 'utf8').split('\n')[Number(line) - 1]);
  });

  test('pasted markup stays text', async () => {
    await paste(`${readFileSync('samples/oom-killed.txt', 'utf8').replace('256Mi', '<img src=x onerror="window.hacked=1">')}`);
    assert.equal(await run(`return document.querySelectorAll('#report img').length`), 0);
    assert.match(await run(`return document.getElementById('report').textContent`) as string, /<img src=x/);
    assert.equal(await run('return typeof window.hacked'), 'undefined');
  });

  test('the summary shows from four pods on and jumps to the right finding', async () => {
    await sample('oom-killed.txt');
    assert.equal(await run(`return document.querySelectorAll('.summary').length`), 0);
    await sample('rollout-and-pods.txt');
    assert.equal(await run(`return document.getElementById('report').firstElementChild.className`), 'summary');
    const [name, where] = await run(`const b = [...document.querySelectorAll('.pods button')].at(-1); b.click(); return [b.textContent, document.activeElement.querySelector('.where').textContent]`) as string[];
    assert.ok(where.includes(name), `${where} for ${name}`);
  });

  test('the summary tells pods with the same name apart', async () => {
    const row = (ns: string, pod: string, secret: string) => `${ns}        2m          Warning   Failed   pod/${pod}   Error: secret "${secret}" not found`;
    await paste(['NAMESPACE   LAST SEEN   TYPE      REASON   OBJECT      MESSAGE', row('shop', 'web-0', 'db-a'), row('jobs', 'web-0', 'db-b'), row('shop', 'web-1', 'db-c'), row('shop', 'web-2', 'db-d')].join('\n'));
    const text = await run(`[...document.querySelectorAll('.pods button')].find((b) => b.textContent === 'jobs/web-0').click(); return document.activeElement.textContent`) as string;
    assert.match(text, /db-b/);
  });

  test('the masked report hides the password and the address, with a notice', async () => {
    await sample('init-and-logs.txt');
    const [text, note, isOpen] = await run(`document.getElementById('share').click(); const d = document.getElementById('preview'); const r = [document.getElementById('pv-text').textContent, document.getElementById('pv-note').textContent, d.open]; document.getElementById('pv-close').click(); return r`) as [string, string, boolean];
    assert.ok(isOpen);
    assert.doesNotMatch(text, /plum-tractor-91|10\.96\.12\.4/);
    assert.match(note, /can miss things/);
  });

  test('the masked report can be taken as Markdown and saved as a file', async () => {
    const [md, note, name, body] = await run(`
      document.getElementById('share').click();
      const form = document.getElementById('pv-form'); form.value = 'md'; form.dispatchEvent(new Event('change'));
      const md = document.getElementById('pv-text').textContent;
      let name = '', url = ''; const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { name = this.download; url = this.href; };
      const make = URL.createObjectURL; let blob; URL.createObjectURL = (b) => { blob = b; return make.call(URL, b); };
      document.getElementById('pv-save').click();
      HTMLAnchorElement.prototype.click = click; URL.createObjectURL = make;
      const r = [md, document.getElementById('pv-state').textContent, name, await blob.text()];
      form.value = 'txt'; document.getElementById('pv-close').click(); return r`) as string[];
    assert.match(md, /^# .+\n[\s\S]*```text/);
    assert.equal(note, 'Saved as a file');
    assert.equal(name, 'podpaste-report.md');
    assert.equal(body, md);
  });

  test('a finding that explains another is one click away', async () => {
    await sample('claim-and-pod.txt');
    const r = await run(`
      const b = document.querySelector('.because button'); const title = b.textContent; b.click();
      return [title, document.activeElement.querySelector('h3').textContent, document.querySelector('.readout .line').textContent]`) as string[];
    assert.equal(r[0], 'The volume claim names a storage class that does not exist');
    assert.equal(r[1], r[0]);
    assert.equal(r[2], r[0], 'the explanation is the cause line');
  });

  test('clear empties the page, and nothing is stored', async () => {
    assert.equal(await run(`document.getElementById('clear').click(); return document.getElementById('text').value + document.querySelectorAll('.finding').length`), '0');
    assert.deepEqual(await run(`return [localStorage.length, sessionStorage.length, document.cookie, location.href]`), [0, 0, '', site.url]);
  });

  test('nothing overflows from 360 to 1440 wide, and text has enough contrast in both themes', async () => {
    for (const path of ['', ...readdirSync('docs').filter((f) => f.endsWith('.html')).map((f) => `docs/${f}`)]) for (const scheme of ['light', 'dark'] as const) {
      await site.scheme(scheme);
      for (const width of [360, 768, 1440]) {
        await site.size(width, 800);
        await site.open(path);
        if (!path) await sample('rollout-and-pods.txt');
        assert.equal(await run('return document.documentElement.scrollWidth <= innerWidth'), true, `${path} ${width}`);
        const poor = await run(`
          const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
          const rgba = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
          const lum = (c) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
          const known = new Map();
          const back = (e) => { if (known.has(e)) return known.get(e); const c = rgba(getComputedStyle(e).backgroundColor); const v = c[3] || !e.parentElement ? c : back(e.parentElement); known.set(e, v); return v; };
          const out = new Set();
          for (const e of document.querySelectorAll('body *')) {
            if (!e.checkVisibility() || ![...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
            const s = getComputedStyle(e);
            const [a, b] = [lum(rgba(s.color)), lum(back(e))].sort((x, y) => y - x);
            const size = parseFloat(s.fontSize);
            const need = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5;
            if ((a + 0.05) / (b + 0.05) < need) out.add(e.tagName + '.' + e.className + ' ' + ((a + 0.05) / (b + 0.05)).toFixed(2));
          }
          return [...out];`);
        assert.deepEqual(poor, [], `${path} ${scheme} ${width}`);
      }
    }
    await site.size(1440, 900);
    await site.scheme('light');
    await site.open();
  });

  test('the page asks only for its own files, and logs no error', () => {
    assert.deepEqual(site.problems, []);
    const own = site.requests.map((r) => new URL(r).pathname).filter((p) => !p.startsWith('/docs/'));
    assert.deepEqual([...new Set(own)].sort(), ['/', '/app.js', '/icon.svg', '/style.css', '/theme.css']);
    assert.ok(site.requests.every((r) => r.startsWith(site.url)));
  });

  test('the browser blocks a request from the page, so pasted text cannot be sent away', async () => {
    assert.equal(await run(`return fetch('/?q=text').then(() => 'sent', () => 'blocked')`), 'blocked');
  });
});
