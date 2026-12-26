import { analyze, CHANGES, maskReport, renderText, rules, type Command, type Finding, type Fix, type Report } from '../engine/index.ts';

declare const SAMPLES: Record<string, string>;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const text = $<HTMLTextAreaElement>('text');
const MAX = 5_000_000;

/** Builds elements with textContent only, so pasted text can never become markup. */
function el(tag: string, cls = '', ...kids: (Node | string)[]): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...kids);
  return e;
}

function copyButton(value: string): HTMLElement {
  const b = el('button', 'copy', 'Copy') as HTMLButtonElement;
  b.type = 'button';
  b.addEventListener('click', async () => { b.textContent = (await copy(value)) ? 'Copied' : 'Select and copy'; setTimeout(() => { b.textContent = 'Copy'; }, 1600); });
  return b;
}

async function copy(value: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(value); return true; } catch { return false; }
}

const code = (body: string) => el('div', 'code', el('pre', '', body), copyButton(body));
const changes = (when: string) => el('span', 'changes', `${CHANGES[0]}${CHANGES.slice(1).toLowerCase()}${when}`);

function commandItem(c: Command): HTMLElement {
  return el('li', '', code(c.run), el('p', '', c.why, ...(c.changesCluster ? [' ', changes('')] : [])));
}
function fixItem(f: Fix): HTMLElement {
  return el('li', '', el('p', '', f.why, ...(f.changesCluster ? [' ', changes(f.kind === 'yaml' ? ' when applied' : '')] : [])), code(f.body));
}

function jump(line: number): void {
  const lines = text.value.split('\n');
  const from = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
  text.focus();
  text.setSelectionRange(from, from + (lines[line - 1]?.length ?? 0));
  const height = parseFloat(getComputedStyle(text).lineHeight) || 18;
  text.scrollTop = Math.max(0, (line - 4) * height);
  text.scrollLeft = 0;
  text.scrollIntoView({ block: 'nearest' });
}

function card(f: Finding): HTMLElement {
  const where = [f.pod && `pod ${f.pod}`, f.container && `container ${f.container}`].filter(Boolean).join(', ');
  const evidence = el('ol', 'evidence');
  for (const e of f.evidence) {
    const b = el('button', '', String(e.line)) as HTMLButtonElement;
    b.type = 'button';
    b.setAttribute('aria-label', `Go to line ${e.line}`);
    b.addEventListener('click', () => jump(e.line));
    evidence.append(el('li', '', b, el('code', '', e.text)));
  }
  const parts: Node[] = [
    el('p', 'kind', f.role === 'cause' ? 'Likely cause' : 'Clue, not a full answer'),
    el('h3', '', f.title),
    ...(where ? [el('p', 'where', where)] : []),
    el('p', '', f.explanation),
    evidence,
    el('p', 'confidence', el('strong', '', `Confidence: ${f.confidence.level}. `), f.confidence.reason),
  ];
  if (f.next.length) parts.push(el('h4', '', 'To confirm'), el('ul', 'steps', ...f.next.map(commandItem)));
  if (f.fixes.length) {
    const d = el('details', '', el('summary', '', f.fixes.length > 1 ? `Possible fixes (${f.fixes.length})` : 'Possible fix'), el('ul', 'steps', ...f.fixes.map(fixItem)));
    parts.push(d);
  }
  const links = el('p', 'docs', 'Docs: ');
  f.docs.forEach((d, i) => {
    const a = el('a', '', d.label) as HTMLAnchorElement;
    a.href = d.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    links.append(...(i ? [', '] : []), a);
  });
  parts.push(links);
  return el('article', `finding ${f.role}`, ...parts);
}

let report: Report | undefined;

function show(): void {
  const out = $('report');
  const value = text.value;
  $('share').hidden = true;
  if (!value.trim()) {
    report = undefined;
    $('detected').textContent = '';
    out.replaceChildren(el('p', 'empty', 'Answers appear here as soon as you paste. To see how it works, load a sample.'));
    return;
  }
  if (value.length > MAX) {
    out.replaceChildren(el('p', 'empty', 'This text is over 5 MB. Paste the describe output and the last few hundred log lines instead.'));
    return;
  }
  report = analyze(value);
  $('detected').textContent = `Read as: ${report.detected.map((d) => `${d.kind}, lines ${d.from} to ${d.to}${d.note ? ` (${d.note})` : ''}`).join('; ')}`;
  const nodes: Node[] = report.findings.map(card);
  if (!nodes.length) {
    const fine = report.pods.length > 0 && report.pods.every((p) => p.healthyNow);
    nodes.push(el('div', 'none', el('h3', '', fine ? 'This pod looks healthy' : 'No rule matched'),
      el('p', '', fine ? 'It is running and ready, and nothing in the text matches a known problem.' : 'That does not mean the pod is fine. The text may lack the part that shows the problem, or no rule covers it yet.')));
  }
  if (report.askFor.length) nodes.push(el('div', 'ask', el('h3', '', 'What to paste next'), el('ul', 'steps', ...report.askFor.map(commandItem))));
  for (const n of report.notes) nodes.push(el('p', 'note', n));
  out.replaceChildren(...nodes);
  $('share').hidden = !report.findings.length;
}

let timer = 0;
text.addEventListener('input', () => { clearTimeout(timer); timer = window.setTimeout(show, 200); });

const select = $<HTMLSelectElement>('sample');
for (const name of Object.keys(SAMPLES)) select.append(new Option(name, name));
select.addEventListener('change', () => { if (select.value) { text.value = SAMPLES[select.value]; text.scrollTop = 0; select.value = ''; show(); } });
$('clear').addEventListener('click', () => { text.value = ''; show(); text.focus(); });

const picker = $<HTMLInputElement>('files');
async function load(files: FileList | null | undefined): Promise<void> {
  if (!files?.length) return;
  text.value = (await Promise.all([...files].map((f) => f.text()))).join('\n\n');
  show();
}
$('open').addEventListener('click', () => picker.click());
picker.addEventListener('change', () => { void load(picker.files); picker.value = ''; });
text.addEventListener('dragover', (e) => e.preventDefault());
text.addEventListener('drop', (e) => { if (e.dataTransfer?.files.length) { e.preventDefault(); void load(e.dataTransfer.files); } });

const dialog = $<HTMLDialogElement>('preview');
$('share').addEventListener('click', () => {
  if (!report) return;
  const masked = maskReport(report, text.value);
  $('pv-note').textContent = masked.notes.at(-1) ?? '';
  $('pv-text').textContent = renderText(masked);
  $('pv-state').textContent = '';
  dialog.showModal();
});
$('pv-copy').addEventListener('click', async () => { $('pv-state').textContent = (await copy($('pv-text').textContent ?? '')) ? 'Copied' : 'The browser blocked copying. Select the text and copy it.'; });
$('pv-close').addEventListener('click', () => dialog.close());

$('rule-count').textContent = `(${rules.length})`;
for (const r of rules) $('rules').append(el('div', '', el('dt', '', r.title), el('dd', '', r.about)));
show();
