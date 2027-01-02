// Opens the built site in a headless Chrome and talks to it over its debugging port. Used by the page tests and by scripts/shots.ts.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

export const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find((p) => p && existsSync(p));
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

export async function openSite() {
  if (!CHROME) throw new Error('Chrome not found, set CHROME_PATH');
  const server = createServer((req, res) => {
    const path = join('_site', new URL(req.url!, 'http://x').pathname.replace(/\/$/, '/index.html'));
    if (!existsSync(path)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'text/plain' }).end(readFileSync(path));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  const profile = mkdtempSync(join(tmpdir(), 'podpaste-chrome-'));
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', '--disable-background-networking', '--hide-scrollbars', ...(process.env.CI ? ['--no-sandbox'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const waiting = new Map<number, (m: any) => void>();
  const problems: string[] = [];
  const requests: string[] = [];
  let socket: WebSocket | undefined;
  let id = 0;

  const close = async () => {
    socket?.close();
    if (chrome.exitCode === null) { const gone = new Promise((r) => chrome.on('exit', r)); chrome.kill(); await gone; }
    server.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  const send = (method: string, params: object = {}) => new Promise<any>((done, fail) => {
    const n = ++id;
    waiting.set(n, (m) => (m.error ? fail(new Error(`${method}: ${m.error.message}`)) : done(m.result)));
    socket!.send(JSON.stringify({ id: n, method, params }));
  });
  /** Runs code in the page and returns its value. */
  const run = async (expression: string): Promise<any> => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const until = async (expression: string) => {
    for (const end = Date.now() + 30_000; Date.now() < end;) {
      if (await run(`return ${expression}`).catch(() => false)) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`never became true: ${expression}`);
  };
  const open = async (path = '') => {
    await run('window.old = true');
    await send('Page.navigate', { url: url + path });
    await until('!window.old && document.readyState === "complete"');
  };
  const size = (width: number, height: number, scale = 1) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: width < 600 });
  const scheme = (value: 'light' | 'dark') => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }, { name: 'prefers-reduced-motion', value: 'reduce' }] });

  try {
    const port = await new Promise<string>((done, fail) => {
      let out = '';
      chrome.stderr!.on('data', (d) => { out += d; const m = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(out); if (m) done(m[1]); });
      chrome.on('exit', () => fail(new Error(`Chrome stopped: ${out}`)));
      setTimeout(() => fail(new Error(`Chrome did not start: ${out}`)), 60_000).unref();
    });
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json() as { type: string; webSocketDebuggerUrl: string }[];
    const s = socket = new WebSocket(tabs.find((t) => t.type === 'page')!.webSocketDebuggerUrl);
    await new Promise((r) => s.addEventListener('open', r));
    s.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data));
      if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); }
      if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') problems.push(m.params.entry.text);
      if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url);
    });
    for (const d of ['Page', 'Runtime', 'Log', 'Network']) await send(`${d}.enable`);
  } catch (e) { await close(); throw e; }
  return { url, problems, requests, send, run, until, open, size, scheme, close };
}
