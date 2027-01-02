// Opens the built page in a real, headless Chrome, talking to it over its own debugging port.
// Skipped when Chrome or the build is missing. On CI it must run.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';

const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find((p) => p && existsSync(p));
const skip = process.env.CI ? false : !existsSync('_site/app.js') ? 'run npm run build first' : !CHROME ? 'Chrome not found, set CHROME_PATH' : false;
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

describe('the page in Chrome', { skip }, () => {
  let chrome: ChildProcess;
  let server: Server;
  let profile: string;
  let socket: WebSocket;
  let url = '';
  let id = 0;
  const waiting = new Map<number, (m: any) => void>();
  const problems: string[] = [];
  const requests: string[] = [];

  const send = (method: string, params: object = {}) => new Promise<any>((done, fail) => {
    const n = ++id;
    waiting.set(n, (m) => (m.error ? fail(new Error(`${method}: ${m.error.message}`)) : done(m.result)));
    socket.send(JSON.stringify({ id: n, method, params }));
  });
  /** Runs code in the page and returns its value. */
  const run = async (expression: string) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const until = async (expression: string) => {
    for (const end = Date.now() + 30_000; Date.now() < end;) {
      if (await run(`return ${expression}`).catch(() => false)) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail(`never became true: ${expression}`);
  };
  const open = async () => {
    await run('window.old = true');
    await send('Page.navigate', { url });
    await until('!window.old && document.querySelectorAll("#rules dt").length > 0');
  };
  const paste = async (text: string) => {
    await run(`const t = document.getElementById('text'); t.value = ${JSON.stringify(text)}; document.getElementById('report').dataset.old = '1'; document.getElementById('report').replaceChildren(); t.dispatchEvent(new Event('input'));`);
    await until('document.getElementById("report").children.length > 0');
  };
  const sample = (name: string) => run(`const s = document.getElementById('sample'); s.value = '${name}'; s.dispatchEvent(new Event('change'));`);

  before(async () => {
    server = createServer((req, res) => {
      const path = join('_site', new URL(req.url!, 'http://x').pathname.replace(/\/$/, '/index.html'));
      if (!existsSync(path)) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'text/plain' }).end(readFileSync(path));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    assert.ok(CHROME, 'Chrome is needed on CI');
    profile = mkdtempSync(join(tmpdir(), 'podpaste-chrome-'));
    chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', '--disable-background-networking', ...(process.env.CI ? ['--no-sandbox'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    const port = await new Promise<string>((done, fail) => {
      let out = '';
      chrome.stderr!.on('data', (d) => { out += d; const m = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(out); if (m) done(m[1]); });
      chrome.on('exit', () => fail(new Error(`Chrome stopped: ${out}`)));
      setTimeout(() => fail(new Error(`Chrome did not start: ${out}`)), 60_000).unref();
    });
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json() as { type: string; webSocketDebuggerUrl: string }[];
    socket = new WebSocket(tabs.find((t) => t.type === 'page')!.webSocketDebuggerUrl);
    await new Promise((r) => socket.addEventListener('open', r));
    socket.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data));
      if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); }
      if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') problems.push(m.params.entry.text);
      if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url);
    });
    for (const d of ['Page', 'Runtime', 'Log', 'Network']) await send(`${d}.enable`);
    await open();
  });

  after(async () => {
    socket?.close();
    if (chrome && chrome.exitCode === null) { const gone = new Promise((r) => chrome.on('exit', r)); chrome.kill(); await gone; }
    server?.close();
    if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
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

  test('clear empties the page, and nothing is stored', async () => {
    assert.equal(await run(`document.getElementById('clear').click(); return document.getElementById('text').value + document.querySelectorAll('.finding').length`), '0');
    assert.deepEqual(await run(`return [localStorage.length, sessionStorage.length, document.cookie, location.href]`), [0, 0, '', url]);
  });

  test('nothing overflows at phone width', async () => {
    await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
    await sample('rollout-and-pods.txt');
    assert.equal(await run('return document.documentElement.scrollWidth <= innerWidth'), true);
    await send('Emulation.clearDeviceMetricsOverride');
  });

  test('the page asks only for its own files, and logs no error', () => {
    assert.deepEqual(problems, []);
    assert.deepEqual([...new Set(requests.map((r) => new URL(r).pathname))].sort(), ['/', '/app.js', '/icon.svg', '/style.css']);
    assert.ok(requests.every((r) => r.startsWith(url)));
  });

  test('the browser blocks a request from the page, so pasted text cannot be sent away', async () => {
    assert.equal(await run(`return fetch('/?q=text').then(() => 'sent', () => 'blocked')`), 'blocked');
  });
});
