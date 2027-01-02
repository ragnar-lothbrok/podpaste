import { analyze, CHANGES, isAbout, maskReport, place, podSummary, renderMarkdown, renderText, SUMMARY_FROM, type Command, type Finding, type Fix, type Report } from '../engine/index.ts';
import { lamps, tape } from './recorder.ts';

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
  const where = place(f);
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
    ...(f.explainedBy ? [el('div', 'because', el('h4', '', 'Explained by'), el('ul', '', ...f.explainedBy.map((x) => el('li', '',
      button('', () => toFinding(report!.findings.findIndex((y) => y.rule === x.rule && y.title === x.title && y.pod === x.pod && y.object === x.object && y.namespace === x.namespace)), x.title), el('span', 'where', place(x))))))] : []),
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
  const a = el('article', `finding ${f.role}`, ...parts);
  a.tabIndex = -1;
  return a;
}

/** One line per pod, shown when many pods were pasted. A pod with findings jumps to its first one. */
function summary(r: Report): HTMLElement {
  const rows = podSummary(r);
  const healthy = rows.filter((x) => x.state === 'healthy');
  const list = el('ul', 'pods');
  for (const x of rows.filter((y) => y.state !== 'healthy')) {
    const what = x.top ? `${x.top}${x.findings > 1 ? ` (+${x.findings - 1} more)` : ''}` : 'no rule matched';
    const name = el(x.top ? 'button' : 'span', 'pod', x.label);
    if (x.top) {
      (name as HTMLButtonElement).type = 'button';
      name.addEventListener('click', () => {
        // The cards are in the order of the findings.
        toFinding(r.findings.findIndex((f) => isAbout(f, x)));
      });
    }
    list.append(el('li', `row-${x.state}`, name, ...(x.status ? [el('span', 'status', x.status)] : []), el('span', 'what', what)));
  }
  // Findings about a Job, CronJob or Deployment name no pod, so they get a row of their own.
  for (const f of r.findings.filter((x) => !x.pod && x.object)) list.append(el('li', 'row-finding', el('span', 'pod', f.object!), el('span', 'what', f.title)));
  if (healthy.length) list.append(el('li', 'row-healthy', el('span', 'what', `${healthy.length} ${healthy.length > 1 ? 'pods look' : 'pod looks'} healthy`)));
  return el('div', 'summary', el('h3', '', `${rows.length} pods`), list);
}

function toFinding(index: number): void {
  const target = document.querySelectorAll<HTMLElement>('.finding')[index];
  target?.scrollIntoView({ block: 'start' });
  target?.focus({ preventScroll: true });
}

function button(cls: string, onClick: () => void, ...kids: (Node | string)[]): HTMLElement {
  const b = el('button', cls, ...kids) as HTMLButtonElement;
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/** The recorder: one cause line, the warning lights and the tape. Without a report it is switched off. */
function recorder(r?: Report, message?: [kind: string, line: string, at: string]): void {
  const f = r?.findings[0];
  const fine = !!r && !f && r.pods.length > 0 && r.pods.every((p) => p.healthyNow);
  const [kind, line, at] = message ?? (f
    ? [f.role === 'cause' ? 'Likely cause' : 'Clue, not a full answer', f.title, [f.object, f.pod && `pod ${f.pod}`, f.container && `container ${f.container}`, `confidence ${f.confidence.level}`].filter(Boolean).join(', ')]
    : fine ? ['No fault', 'This pod looks healthy', 'running and ready'] : ['No answer yet', 'No rule matched', 'paste more of the output']);
  const readout = el('div', 'readout', el('p', 'kind', kind), el('p', 'line', f ? button('', () => toFinding(0), line) : line), el('p', 'at', at));
  readout.setAttribute('role', 'status');

  const empty: Report = { tool: '', version: '', detected: [], pods: [], findings: [], askFor: [], notes: [] };
  const lights = el('ul', 'lamps', ...lamps(r ?? empty).map((l) => {
    const word = el('small', '', l.state === 'off' ? 'off' : l.state);
    const light = l.state === 'off' ? el('span', 'lamp', l.name, word) : button(`lamp ${l.state}`, () => toFinding(l.finding), l.name, word);
    light.title = `Findings about ${l.about}`;
    return el('li', '', light);
  }));
  lights.setAttribute('aria-label', 'Warning lights');

  const t = r && tape(text.value, r);
  const marks = el('ol', '', ...(t?.marks ?? []).map((m) => {
    const b = button('', () => jump(m.line), el('span', '', m.when), el('strong', '', m.what));
    b.title = `Go to line ${m.line}`;
    return el('li', `${m.bad ? 'bad' : 'good'}${m.key ? ' key' : ''}`, b);
  }));
  const strip = el('div', 'tape', ...(t
    ? [el('h3', '', 'Tape of ', el('span', '', t.who), ...(t.earlier ? [`, ${t.earlier} older events left out`] : [])), marks]
    : [el('h3', '', 'Tape'), el('p', 'none-yet', r ? 'This text has no run, event age or state to put on the tape.' : 'The last run, the events and the state now appear here.')]));

  const box = $('recorder');
  box.className = `fresh is-${f ? f.role : fine ? 'ok' : 'none'}`;
  box.replaceChildren(readout, lights, strip);
}

let report: Report | undefined;
/** The name of the sample in the box, until someone changes the text. */
let sample = '';

function show(): void {
  const out = $('report');
  const value = text.value;
  $('share').hidden = true;
  if (!value.trim()) {
    report = undefined;
    $('detected').textContent = '';
    recorder(undefined, ['Waiting for text', 'Nothing recorded yet', 'paste kubectl output, or load a sample']);
    out.replaceChildren(el('div', 'empty', el('h3', '', 'What to paste'), el('ul', 'steps',
      ...[['kubectl describe pod my-pod', 'The best start. It has the state, the last run and the events.'], ['kubectl logs my-pod --previous', 'The log of the run that crashed.'], ['kubectl get events', 'For a whole namespace, or when no pod appears at all.']]
        .map(([run, why]) => el('li', '', code(run), el('p', '', why))))));
    return;
  }
  if (value.length > MAX) {
    report = undefined;
    $('detected').textContent = '';
    recorder(undefined, ['Too much text', 'This text is over 5 MB', 'nothing was read']);
    out.replaceChildren(el('p', 'empty', 'Paste the describe output and the last few hundred log lines instead.'));
    return;
  }
  report = analyze(value);
  recorder(report);
  $('detected').textContent = `${sample ? `This is the sample ${sample}. Paste to replace it. ` : ''}Read as: ${report.detected.map((d) => `${d.kind}, lines ${d.from} to ${d.to}${d.note ? ` (${d.note})` : ''}`).join('; ')}`;
  const nodes: Node[] = report.findings.map(card);
  if (!nodes.length) {
    const fine = report.pods.length > 0 && report.pods.every((p) => p.healthyNow);
    nodes.push(el('div', 'none', el('h3', '', fine ? 'This pod looks healthy' : 'No rule matched'),
      el('p', '', fine ? 'It is running and ready, and nothing in the text matches a known problem.' : 'That does not mean the pod is fine. The text may lack the part that shows the problem, or no rule covers it yet.')));
  }
  if (report.pods.length >= SUMMARY_FROM) nodes.unshift(summary(report));
  if (report.askFor.length) nodes.push(el('div', 'ask', el('h3', '', 'What to paste next'), el('ul', 'steps', ...report.askFor.map(commandItem))));
  for (const n of report.notes) nodes.push(el('p', 'note', n));
  out.replaceChildren(...nodes);
  $('share').hidden = !report.findings.length;
}

let timer = 0;
text.addEventListener('input', () => { sample = ''; clearTimeout(timer); timer = window.setTimeout(show, 200); });

const select = $<HTMLSelectElement>('sample');
for (const name of Object.keys(SAMPLES)) select.append(new Option(name, name));
function loadSample(name: string): void {
  text.value = SAMPLES[name];
  text.scrollTop = 0;
  sample = name;
  show();
}
select.addEventListener('change', () => { if (select.value) { loadSample(select.value); select.value = ''; } });
// Pasting over an untouched sample replaces it, so the two are never mixed.
text.addEventListener('paste', () => { if (sample) text.select(); });
$('clear').addEventListener('click', () => { text.value = ''; sample = ''; show(); text.focus(); });

const picker = $<HTMLInputElement>('files');
async function load(files: FileList | null | undefined): Promise<void> {
  if (!files?.length) return;
  text.value = (await Promise.all([...files].map((f) => f.text()))).join('\n\n');
  sample = '';
  show();
}
$('open').addEventListener('click', () => picker.click());
picker.addEventListener('change', () => { void load(picker.files); picker.value = ''; });
text.addEventListener('dragover', (e) => e.preventDefault());
text.addEventListener('drop', (e) => { if (e.dataTransfer?.files.length) { e.preventDefault(); void load(e.dataTransfer.files); } });

const dialog = $<HTMLDialogElement>('preview');
const form = $<HTMLSelectElement>('pv-form');
$('share').addEventListener('click', () => {
  if (!report) return;
  const masked = maskReport(report, text.value);
  $('pv-note').textContent = masked.notes.at(-1) ?? '';
  const write = () => { $('pv-text').textContent = form.value === 'md' ? renderMarkdown(masked) : renderText(masked); $('pv-state').textContent = ''; };
  form.onchange = write;
  write();
  dialog.showModal();
});
$('pv-save').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([$('pv-text').textContent ?? ''], { type: 'text/plain' }));
  a.download = `podpaste-report.${form.value}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  $('pv-state').textContent = 'Saved as a file';
});
$('pv-copy').addEventListener('click', async () => { $('pv-state').textContent = (await copy($('pv-text').textContent ?? '')) ? 'Copied' : 'The browser blocked copying. Select the text and copy it.'; });
$('pv-close').addEventListener('click', () => dialog.close());

// The page opens with a sample, so it shows what an answer looks like.
if (text.value.trim()) show(); else loadSample('exit-137-liveness.txt');
