import { isMap, isScalar, isSeq, LineCounter, parseAllDocuments } from 'yaml';
import type { Container, Detected, Fact, Input, InputKind, Line, LogChunk, Parsed, Pod, PodEvent, Span, StateInfo } from './types.ts';
import { OBJECTS, TABLES } from './objects.ts';

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const EVENT_ROW = /^\s*(Normal|Warning)\s+([A-Z]\w+)\s+/;
const EVENTS_HEADER = /^\s*(NAMESPACE\s+)?LAST SEEN\s+.*\bREASON\b.*\bMESSAGE\b/;
const PODS_HEADER = /^\s*(NAMESPACE\s+)?NAME\s+READY\s+STATUS\s+RESTARTS\s+AGE\b/;
const KUBECTL = /^\s*(?:[^\s"'{]*(?:\s[^\s"'{]*){0,3}[$#%>❯]\s*)?(?:kubectl|oc|k)\s+(?:-\S+\s+(?:[^-\s]\S*\s+)?)*(logs?|describe|get|events)\b(.*)$/;
const YAML_TOP = /^(apiVersion|kind|metadata|spec|status|items|data|stringData|type|count|eventTime|firstTimestamp|lastTimestamp|involvedObject|message|reason|reportingComponent|reportingInstance|source|series|action|regarding|note|related|---|- |\.\.\.|#)/;

/** Messages that are recognisable even when pasted without their event row. */
const LOOSE: [RegExp, string][] = [
  [/^\s*Failed to pull image "/, 'Failed'],
  [/^\s*Back-off pulling image "/, 'BackOff'],
  [/^\s*Back-off restarting failed container/, 'BackOff'],
  [/^\s*(?:Warning:? )?0\/\d+ nodes are available: /, 'FailedScheduling'],
  [/^\s*MountVolume\.\S+ failed for volume "/, 'FailedMount'],
  [/^\s*Unable to attach or mount volumes: /, 'FailedMount'],
  [/^\s*Multi-Attach error for volume "/, 'FailedAttachVolume'],
  [/^\s*(?:Liveness|Readiness|Startup) probe (?:failed|errored): /, 'Unhealthy'],
  [/^\s*Error: (?:configmap|secret) "[^"]+" not found\s*$/, 'Failed'],
  [/^\s*Error: couldn't find key \S+ in (?:ConfigMap|Secret) /, 'Failed'],
  [/^\s*Error: container(?:'s runAsUser breaks| has runAsNonRoot)/, 'Failed'],
  [/^\s*Failed to create pod sandbox: /, 'FailedCreatePodSandBox'],
  [/^\s*Job has reached the specified backoff limit/, 'BackoffLimitExceeded'],
  [/^\s*Job was active longer than specified deadline/, 'DeadlineExceeded'],
  [/^\s*error: deployment "[^"]+" exceeded its progress deadline/, 'ProgressDeadlineExceeded'],
  [/^\s*Waiting for deployment "[^"]+" rollout to finish: /, 'RolloutWaiting'],
];

const READ = ['Pod', 'Event', ...Object.values(OBJECTS).map((o) => o.label)].join(', ').replace(/, (\w+)$/, ' and $1');
const objectTable = (t: string) => TABLES.find((x) => x.header.test(t));

interface Segment { kind: InputKind | 'other describe'; start: number; end: number; hint?: LogHint }

/** What a pasted `kubectl logs` line says about the log below it. */
interface LogHint { pod?: string; namespace?: string; container?: string }

export function parse(inputs: Input[]): Parsed {
  const lines: Line[] = [];
  const segments: Segment[] = [];
  for (const input of inputs) {
    const start = lines.length;
    const raw = input.text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(ANSI, '').split('\n');
    while (raw.length && raw[raw.length - 1].trim() === '') raw.pop();
    raw.forEach((text, i) => lines.push({ source: input.name, n: i + 1, text }));
    segments.push(...split(lines, start, lines.length));
  }

  const pods: Pod[] = [];
  const detected: Detected[] = [];
  const looseEvents: PodEvent[] = [];
  const logs: { chunk: LogChunk; from?: LogHint }[] = [];

  for (const s of segments) {
    const d: Detected = {
      kind: s.kind === 'other describe' ? 'describe' : s.kind,
      source: lines[s.start].source, from: lines[s.start].n, to: lines[s.end].n,
    };
    detected.push(d);
    if (s.kind === 'describe') mergePod(pods, parseDescribe(lines, s));
    else if (s.kind === 'other describe') {
      const w = parseObject(lines, s);
      looseEvents.push(...w.events);
      d.note = w.kind ? `a ${w.kind}, so its status lines and events were read` : 'not a pod, so only its events were read';
    } else if (s.kind === 'yaml' || s.kind === 'json') {
      const y = parseYaml(lines, s);
      y.pods.forEach((p) => mergePod(pods, p));
      looseEvents.push(...y.events);
      if (y.skipped.length) d.note = `skipped ${[...new Set(y.skipped)].join(', ')}: only ${READ} objects are read`;
    } else if (s.kind === 'events') looseEvents.push(...parseEventTable(lines, s));
    else if (s.kind === 'object table') {
      const t = parseObjectTable(lines, s);
      looseEvents.push(...t.events);
      d.note = t.label;
    } else if (s.kind === 'pod table') parsePodTable(lines, s).forEach((p) => mergePod(pods, p));
    else {
      for (let i = s.start; i <= s.end; i++) {
        const hit = LOOSE.find(([re]) => re.test(lines[i].text));
        if (!hit) continue;
        const rollout = /^\s*(?:error: |Waiting for )deployment "([^"]+)"/.exec(lines[i].text)?.[1];
        looseEvents.push({ reason: hit[1], message: lines[i].text.trim(), span: [i, i], loose: true, object: rollout && `deployment/${rollout}` });
      }
      logs.push({ chunk: { span: [s.start, s.end], container: s.hint?.container }, from: s.hint });
    }
  }

  attachEvents(pods, looseEvents);
  if (logs.length) {
    const loose: LogChunk[] = [];
    for (const { chunk, from } of logs) {
      if (!from?.pod) { loose.push(chunk); continue; }
      let pod = pods.find((p) => p.name === from.pod && sameNamespace(p, from));
      if (!pod) { pod = { name: from.pod, namespace: from.namespace, conditions: [], containers: [], events: [], logs: [] }; pods.push(pod); }
      pod.logs.push(chunk);
    }
    // Other logs carry no pod name, so they are only tied to a pod when there is one to choose from.
    const real = pods.filter((p) => !p.object);
    const broken = real.filter((p) => !podIsHealthy(p));
    const target = real.length === 1 ? real[0] : broken.length === 1 ? broken[0] : undefined;
    if (!loose.length) return { lines, detected, pods };
    if (target) target.logs.push(...loose);
    else pods.push({ conditions: [], containers: [], events: [], logs: loose });
  }
  return { lines, detected, pods };
}

// ---------- splitting ----------

function markerAt(lines: Line[], i: number, end: number): Segment['kind'] | 'command' | 'fence' | undefined {
  const t = lines[i].text;
  if (/^\s*```/.test(t)) return 'fence';
  if (KUBECTL.test(t)) return 'command';
  if (/^Name:\s+\S/.test(t)) {
    for (let j = i + 1; j < Math.min(i + 12, end); j++) if (/^(Namespace|Roles):\s/.test(lines[j].text)) return 'describe';
  }
  if (/^(apiVersion|kind): \S/.test(t)) {
    for (let j = i; j < Math.min(i + 400, end); j++) if (/^(kind|metadata|items|spec):/.test(lines[j].text) && j !== i) return 'yaml';
  }
  if (/^(status|spec|metadata):\s*$/.test(t) && i + 1 < end && /^\s+[\w-]+:/.test(lines[i + 1].text)) return 'yaml';
  if (/^\s*\{\s*$/.test(t)) {
    for (let j = i + 1; j < Math.min(i + 4, end); j++) if (/^\s*"apiVersion"\s*:/.test(lines[j].text)) return 'json';
  }
  if (/^\s*\{.*"apiVersion"\s*:.*"kind"\s*:|^\s*\{.*"kind"\s*:.*"apiVersion"\s*:/.test(t)) return 'json';
  if (EVENTS_HEADER.test(t)) return 'events';
  if (/^Events:\s*$/.test(t) || /^\s*Type\s+Reason\s+Age\s+From\s+Message\s*$/.test(t)) return 'events';
  if (EVENT_ROW.test(t) && splitDescribeEvent(t)) return 'events';
  if (PODS_HEADER.test(t)) return 'pod table';
  if (objectTable(t)) return 'object table';
  return undefined;
}

function split(lines: Line[], from: number, end: number): Segment[] {
  const out: Segment[] = [];
  let hint: LogHint | undefined;
  let i = from;
  const push = (kind: Segment['kind'], start: number, stop: number) => {
    let last = stop - 1;
    while (last > start && lines[last].text.trim() === '') last--;
    out.push({ kind, start, end: last, hint: kind === 'logs' ? hint : undefined });
  };
  while (i < end) {
    if (lines[i].text.trim() === '') { i++; continue; }
    const m = markerAt(lines, i, end);
    const start = i;
    if (m === 'command') {
      const c = KUBECTL.exec(lines[i].text)!;
      hint = c[1].startsWith('log') ? logHint(lines[i].text, c[2]) : undefined;
      i++;
      continue;
    }
    if (m === 'fence') { i++; continue; }
    if (m === 'describe') {
      i = endOfDescribe(lines, i, end);
      let isPod = false;
      for (let j = start; j < i; j++) if (/^(Init )?Containers:\s*$|^Node:\s|^QoS Class:/.test(lines[j].text)) { isPod = true; break; }
      push(isPod ? 'describe' : 'other describe', start, i);
    } else if (m === 'yaml') {
      i++;
      while (i < end && (/^\s/.test(lines[i].text) || lines[i].text === '' || YAML_TOP.test(lines[i].text)) && !(lines[i].text !== '' && ['command', 'fence', 'describe', 'events', 'pod table', 'object table'].includes(markerAt(lines, i, end) ?? '') && !/^\s/.test(lines[i].text))) i++;
      push('yaml', start, i);
    } else if (m === 'json') {
      const indent = /^\s*/.exec(lines[i].text)![0];
      if (lines[i].text.trim() === '{') {
        while (i < end && lines[i].text !== `${indent}}`) i++;
      }
      i = Math.min(i + 1, end);
      push('json', start, i);
    } else if (m === 'events') {
      i++;
      while (i < end && eventsContinue(lines, i, end)) i++;
      push('events', start, i);
    } else if (m === 'pod table') {
      i++;
      while (i < end && /^\s*(\S+\s+)?\S+\s+\d+\/\d+\s+\S+/.test(lines[i].text)) i++;
      push('pod table', start, i);
    } else if (m === 'object table') {
      i++;
      while (i < end && lines[i].text.trim() && !markerAt(lines, i, end)) i++;
      push('object table', start, i);
    } else {
      i++;
      while (i < end && !markerAt(lines, i, end)) i++;
      push('logs', start, i);
    }
  }
  return out;
}

/** Reads `kubectl logs web-1 -c app -n shop`. Logs of a Deployment or a selector name no pod. */
function logHint(line: string, args: string): LogHint {
  const plain = (v?: string) => (v && /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(v) ? v : undefined);
  const words: string[] = [];
  const list = args.trim().split(/\s+/);
  for (let i = 0; i < list.length && !/^[|>&;]/.test(list[i]); i++) {
    if (/^(-[cnl]|--(container|namespace|selector|tail|since|since-time|limit-bytes|context|kubeconfig|max-log-requests))$/.test(list[i])) i++;
    else if (list[i] && !list[i].startsWith('-')) words.push(list[i]);
  }
  return {
    pod: plain(words[0]?.replace(/^(pods?|po)\//, '')),
    namespace: plain(/(?:^|\s)(?:-n|--namespace)[ =](\S+)/.exec(line)?.[1]),
    container: /(?:^|\s)(?:-c|--container)[ =](\S+)/.exec(args)?.[1] ?? plain(words[1]),
  };
}

const isTableRow = (t: string) => /^\s*(\S+\s+)?\S+(\s\(x\d+ over [^)]+\))?\s+(\S+\s+)*?(Normal|Warning)\s+[A-Z]\w+\s/.test(t);
const isRowLike = (t: string) => EVENT_ROW.test(t) || isTableRow(t);

/** Probe output can hold line breaks, so a stray line counts as part of the table if more rows follow. */
function eventsContinue(lines: Line[], i: number, end: number): boolean {
  const t = lines[i].text;
  if (isRowLike(t) || /^\s*-{4}\s/.test(t) || /^\s*Type\s+Reason\s+Age/.test(t)) return true;
  if (['command', 'fence', 'describe', 'yaml', 'json', 'pod table', 'object table'].includes(markerAt(lines, i, end) ?? '')) return false;
  for (let j = i + 1; j < Math.min(i + 15, end); j++) {
    const k = markerAt(lines, j, end);
    if (isRowLike(lines[j].text)) return true;
    if (k) return false;
  }
  return false;
}

function endOfDescribe(lines: Line[], start: number, end: number): number {
  let i = start + 1;
  while (i < end) {
    if (/^Events:/.test(lines[i].text)) {
      i++;
      while (i < end && eventsContinue(lines, i, end)) i++;
      return i;
    }
    const m = markerAt(lines, i, end);
    if (m === 'command' || m === 'describe' || m === 'fence' || m === 'yaml' || m === 'json' || m === 'pod table' || m === 'object table') return i;
    i++;
  }
  return i;
}

// ---------- kubectl describe ----------

function parseDescribe(lines: Line[], s: Segment): Pod {
  const pod: Pod = { conditions: [], containers: [], events: [], logs: [] };
  let section = '';
  let labels = false;
  let c: Container | undefined;
  let state: StateInfo | undefined;
  let block = '';
  for (let i = s.start; i <= s.end; i++) {
    const t = lines[i].text;
    const fact = (value: string): Fact => ({ value: value.trim(), span: [i, i] });
    const top = /^([A-Z][\w -]*?):(?:\s+(.*))?$/.exec(t);
    if (top) labels = !section && top[1] === 'Labels';
    const label = labels && /^(?:Labels:)?\s+([\w./-]+)=([\w.-]*)\s*$/.exec(t);
    if (label) (pod.labels ??= {})[label[1]] = label[2];
    if (top) {
      const [, key, value = ''] = top;
      if (/^(Init Containers|Containers|Ephemeral Containers|Conditions|Volumes|Events)$/.test(key) && (!value || key === 'Events')) {
        section = key; c = undefined; state = undefined; block = '';
        if (key === 'Events') { pod.events = parseEventRows(lines, i, s.end); break; }
        continue;
      }
      if (/^(QoS Class|Node-Selectors|Tolerations)$/.test(key)) { section = key; continue; }
      if (!section) {
        if (key === 'Name') pod.name = value.trim();
        else if (key === 'Namespace') pod.namespace = value.trim();
        else if (key === 'Node' && value && !value.startsWith('<none>')) pod.node = fact(value.split('/')[0]);
        else if (key === 'Status') pod.phase = fact(value.split(' ')[0]);
        else if (key === 'Reason') pod.reason = fact(value);
        else if (key === 'Message') pod.message = fact(value);
        else if (key === 'Controlled By') pod.owner = fact(value);
        continue;
      }
    }
    if (section === 'Conditions') {
      const m = /^\s{2}(\w+)\s+(True|False|Unknown)\s*$/.exec(t);
      if (m) pod.conditions.push({ type: m[1], status: m[2], span: [i, i] });
      continue;
    }
    if (!/Containers$/.test(section)) continue;
    const name = /^ {2}([a-z0-9][a-z0-9.-]*):\s*$/.exec(t);
    if (name) {
      c = { name: name[1], init: section === 'Init Containers', span: [i, i], probes: {} };
      pod.containers.push(c); state = undefined; block = '';
      continue;
    }
    if (!c) continue;
    const f = /^ {4}([A-Z][\w -]*?):(?:\s+(.*))?$/.exec(t);
    if (f) {
      const [, key, value = ''] = f;
      block = key; state = undefined;
      if (key === 'Image') c.image = fact(value);
      else if (key === 'State' || key === 'Last State') {
        const kind = value.trim().toLowerCase();
        if (kind === 'running' || kind === 'waiting' || kind === 'terminated') {
          state = { kind, span: [i, i] };
          if (key === 'State') c.state = state; else c.lastState = state;
        }
      } else if (key === 'Ready') c.ready = { value: value.trim() === 'True', span: [i, i] };
      else if (key === 'Restart Count') c.restarts = { value: Number(value) || 0, span: [i, i] };
      else if (key === 'Liveness' || key === 'Readiness' || key === 'Startup') c.probes[key.toLowerCase() as 'liveness'] = fact(value);
      continue;
    }
    const sub = /^ {6}(\S.*?):\s+(.*)$/.exec(t);
    if (sub && state) {
      if (sub[1] === 'Reason') state.reason = fact(sub[2]);
      else if (sub[1] === 'Message') state.message = fact(sub[2]);
      else if (sub[1] === 'Exit Code') state.exitCode = { value: Number(sub[2]), span: [i, i] };
    } else if (sub && block === 'Limits' && sub[1] === 'memory') c.memoryLimit = fact(sub[2]);
    else if (state?.message && !state.exitCode && !/^ {6}(Started|Finished|Signal):/.test(t)) {
      // Termination messages can run over several lines.
      state.message = { value: `${state.message.value}\n${t.trim()}`, span: [state.message.span[0], i] };
    }
  }
  return pod;
}

function splitDescribeEvent(t: string): { type: string; reason: string; message: string } | undefined {
  const m = /^\s*(Normal|Warning)\s+(\S+)\s+(?:<unknown>|<invalid>|\d\w*)(?:\s+\(x\d+ over [^)]+\))?\s+(?:([\w.\/-]+(?:, \S+)?)\s+)?(\S.*)$/.exec(t);
  return m ? { type: m[1], reason: m[2], message: m[4].trim() } : undefined;
}

function parseEventRows(lines: Line[], start: number, end: number): PodEvent[] {
  const out: PodEvent[] = [];
  for (let i = start; i <= end; i++) {
    const e = splitDescribeEvent(lines[i].text);
    if (e) out.push({ ...e, span: [i, i] });
    else if (out.length && lines[i].text.trim() && i > start) {
      const last = out[out.length - 1];
      last.message += `\n${lines[i].text.trim()}`;
      last.span = [last.span[0], i];
    }
  }
  return out;
}

/** `kubectl describe` of an object that is not a pod: a few status lines, the conditions and the events. */
function parseObject(lines: Line[], s: Segment): { kind?: string; events: PodEvent[] } {
  let eventsAt = s.end + 1;
  for (let i = s.start; i <= s.end; i++) if (/^Events:/.test(lines[i].text)) { eventsAt = i; break; }
  const has = (re: RegExp) => { for (let i = s.start; i < eventsAt && i <= s.end; i++) if (re.test(lines[i].text)) return true; return false; };
  const [kind, about] = Object.entries(OBJECTS).find(([, o]) => o.is.every(has)) ?? [];
  let name: string | undefined;
  let namespace: string | undefined;
  let section = '';
  const facts: PodEvent[] = [];
  for (let i = s.start; i < eventsAt && i <= s.end; i++) {
    const t = lines[i].text;
    if (/^\S/.test(t)) section = /^Conditions:\s*$/.test(t) ? 'Conditions' : '';
    name ??= /^Name:\s+(\S+)\s*$/.exec(t)?.[1];
    namespace ??= /^Namespace:\s+(\S+)\s*$/.exec(t)?.[1];
    if (!about) continue;
    if (about.lines.test(t)) facts.push({ setting: true, reason: '', message: t.replace(/:\s+/, ': ').trim(), span: [i, i] });
    // A node has two times between the status and the reason.
    const c = section === 'Conditions' ? /^\s{2}(\w+)\s+(True|False|Unknown)\s+(?:\w{3}, [^+]{10,24}[+-]\d{4}\s+){0,2}(\w+)(?:\s+\S.*)?$/.exec(t) : null;
    if (c && about.bad(c[1], c[2])) facts.push({ type: 'Warning', reason: c[3], message: t.trim(), span: [i, i] });
  }
  const events = [...facts, ...(eventsAt <= s.end ? parseEventRows(lines, eventsAt, s.end) : [])];
  if (kind) for (const e of events) { e.object = `${kind}/${name ?? ''}`; e.namespace = namespace; }
  return { kind: about?.label, events };
}

// ---------- tables ----------

function parseEventTable(lines: Line[], s: Segment): PodEvent[] {
  const header = lines[s.start].text;
  if (!EVENTS_HEADER.test(header)) return parseEventRows(lines, s.start, s.end);
  const names = ['NAMESPACE', 'LAST SEEN', 'FIRST SEEN', 'COUNT', 'NAME', 'KIND', 'SUBOBJECT', 'TYPE', 'REASON', 'OBJECT', 'SOURCE', 'MESSAGE'];
  const cols = names.map((name) => ({ name, at: new RegExp(`(?:^|\\s)${name}(?=\\s|$)`).exec(header) }))
    .filter((c) => c.at).map((c) => ({ name: c.name, at: c.at!.index + (c.at![0].length - c.name.length) }))
    .sort((a, b) => a.at - b.at);
  const out: PodEvent[] = [];
  for (let i = s.start + 1; i <= s.end; i++) {
    const t = lines[i].text;
    if (!isRowLike(t)) {
      if (out.length && t.trim()) { const l = out[out.length - 1]; l.message += `\n${t.trim()}`; l.span = [l.span[0], i]; }
      continue;
    }
    const row: Record<string, string> = {};
    cols.forEach((c, k) => { row[c.name] = t.slice(c.at, cols[k + 1]?.at).trim(); });
    // With -w a long value can push the rest of its row to the right, so no column may start inside a word.
    const aligned = cols.every((c) => c.at === 0 || /\s/.test(t[c.at - 1] ?? ' ')) && (row.TYPE === 'Normal' || row.TYPE === 'Warning') && /^\w+$/.test(row.REASON ?? '');
    if (aligned) {
      const object = row.OBJECT ?? (row.KIND ? `${row.KIND.toLowerCase()}/${(row.NAME ?? '').replace(/\.[0-9a-f]+$/, '')}` : undefined);
      out.push({ type: row.TYPE, reason: row.REASON, message: row.MESSAGE ?? '', object, namespace: row.NAMESPACE || undefined, container: containerOf(row.SUBOBJECT), span: [i, i] });
    } else {
      // Column positions were lost, which happens when text goes through a chat tool.
      const m = /(Normal|Warning)\s+(\w+)\s+([a-z]+\/\S+)\s+(.*)$/.exec(t);
      const namespace = cols[0]?.name === 'NAMESPACE' ? /^\s*(\S+)/.exec(t)?.[1] : undefined;
      if (m) out.push({ type: m[1], reason: m[2], object: m[3], namespace, message: m[4].trim(), span: [i, i] });
    }
  }
  return out;
}

function parsePodTable(lines: Line[], s: Segment): Pod[] {
  const hasNs = /^\s*NAMESPACE\s/.test(lines[s.start].text);
  const out: Pod[] = [];
  for (let i = s.start + 1; i <= s.end; i++) {
    const f = lines[i].text.trim().split(/\s+/);
    const namespace = hasNs ? f.shift() : undefined;
    const [name, ready, status] = f;
    if (!name || !status) continue;
    out.push({ name, namespace, tableStatus: { value: status, span: [i, i] }, tableReady: { value: ready, span: [i, i] }, conditions: [], containers: [], events: [], logs: [] });
  }
  return out;
}

/** `kubectl get service`, `pvc`, `nodes` or `hpa`. Only the cells the rules use are kept. */
function parseObjectTable(lines: Line[], s: Segment): { label: string; events: PodEvent[] } {
  const header = lines[s.start].text;
  const table = objectTable(header)!;
  const events: PodEvent[] = [];
  for (let i = s.start + 1; i <= s.end; i++) {
    const row = lines[i].text.trim().split(/\s+/);
    const namespace = /^\s*NAMESPACE\s/.test(header) ? row.shift() : undefined;
    if (row.length < 3) continue;
    for (const message of table.cells(row, lines[i].text)) events.push({ setting: true, reason: '', message, object: `${table.kind}/${row[0]}`, namespace, span: [i, i] });
  }
  return { label: table.label, events };
}

const containerOf = (path?: string) => /ontainers\{([^}]+)\}/.exec(path ?? '')?.[1];

// ---------- YAML and JSON (JSON is read by the same parser) ----------

function parseYaml(lines: Line[], s: Segment): { pods: Pod[]; events: PodEvent[]; skipped: string[] } {
  const text = lines.slice(s.start, s.end + 1).map((l) => l.text).join('\n');
  const counter = new LineCounter();
  const pods: Pod[] = [];
  const events: PodEvent[] = [];
  const skipped: string[] = [];
  const at = (offset: number) => s.start + Math.max(0, counter.linePos(offset).line - 1);

  const pair = (node: unknown, key: string) =>
    isMap(node) ? node.items.find((p) => isScalar(p.key) && p.key.value === key) : undefined;
  const get = (node: unknown, ...path: string[]): unknown => {
    let cur = node;
    for (const key of path) cur = pair(cur, key)?.value;
    return cur;
  };
  const spanOf = (node: unknown, key: string): Span | undefined => {
    const p = pair(node, key) as { key?: { range?: number[] }; value?: { range?: number[] } } | undefined;
    if (!p?.key?.range) return undefined;
    const from = p.key.range[0];
    const to = p.value?.range ? Math.max(from, p.value.range[1] - 1) : from;
    return [at(from), at(to)];
  };
  const fact = (node: unknown, key: string): Fact | undefined => {
    const v = get(node, key);
    const span = spanOf(node, key);
    return isScalar(v) && v.value != null && span ? { value: String(v.value).trim(), span } : undefined;
  };
  const str = (node: unknown, key: string) => fact(node, key)?.value;
  const seq = (node: unknown, key: string): unknown[] => { const v = get(node, key); return isSeq(v) ? v.items : []; };

  const stateOf = (node: unknown): StateInfo | undefined => {
    for (const kind of ['terminated', 'waiting', 'running'] as const) {
      const inner = get(node, kind);
      const span = spanOf(node, kind);
      if (!span || !isMap(inner)) continue;
      const code = fact(inner, 'exitCode');
      return {
        kind, span: [span[0], span[0]], reason: fact(inner, 'reason'), message: fact(inner, 'message'),
        exitCode: code && { value: Number(code.value), span: code.span },
      };
    }
    return undefined;
  };

  const readPod = (root: unknown): Pod => {
    const spec = get(root, 'spec');
    const status = get(root, 'status');
    const meta = get(root, 'metadata');
    const pod: Pod = {
      name: str(meta, 'name'), namespace: str(meta, 'namespace'), node: fact(spec, 'nodeName'),
      phase: fact(status, 'phase'), reason: fact(status, 'reason'), message: fact(status, 'message'),
      restartPolicy: fact(spec, 'restartPolicy'), conditions: [], containers: [], events: [], logs: [],
    };
    const labels = get(meta, 'labels');
    if (isMap(labels)) pod.labels = Object.fromEntries(labels.items.flatMap((p) => (isScalar(p.key) && isScalar(p.value) ? [[String(p.key.value), String(p.value.value)]] : [])));
    const owner = seq(meta, 'ownerReferences')[0];
    const kind = fact(owner, 'kind');
    if (kind) pod.owner = { value: `${kind.value}/${str(owner, 'name') ?? ''}`, span: kind.span };
    for (const cond of seq(status, 'conditions')) {
      const type = fact(cond, 'type');
      if (type) pod.conditions.push({ type: type.value, status: str(cond, 'status') ?? '', reason: str(cond, 'reason'), message: fact(cond, 'message'), span: type.span });
    }
    for (const [specKey, statusKey, init] of [['initContainers', 'initContainerStatuses', true], ['containers', 'containerStatuses', false]] as const) {
      const byName = new Map<string, Container>();
      const ensure = (node: unknown) => {
        const name = str(node, 'name') ?? '?';
        let c = byName.get(name);
        if (!c) { c = { name, init, span: spanOf(node, 'name'), probes: {} }; byName.set(name, c); pod.containers.push(c); }
        return c;
      };
      for (const node of seq(spec, specKey)) {
        const c = ensure(node);
        c.image = fact(node, 'image');
        c.memoryLimit = fact(get(node, 'resources', 'limits'), 'memory');
        for (const p of ['liveness', 'readiness', 'startup'] as const) {
          const span = spanOf(node, `${p}Probe`);
          if (span) c.probes[p] = { value: lines.slice(span[0], span[1] + 1).map((l) => l.text.trim()).join(' '), span };
        }
      }
      for (const node of seq(status, statusKey)) {
        const c = ensure(node);
        c.image ??= fact(node, 'image');
        c.state = stateOf(get(node, 'state'));
        c.lastState = stateOf(get(node, 'lastState'));
        const ready = fact(node, 'ready');
        if (ready) c.ready = { value: ready.value === 'true', span: ready.span };
        const n = fact(node, 'restartCount');
        if (n) c.restarts = { value: Number(n.value), span: n.span };
      }
    }
    return pod;
  };

  /** An object that is not a pod: the fields the rules use, and the conditions that report a problem. */
  const readWorkload = (root: unknown, kind: string): PodEvent[] => {
    const meta = get(root, 'metadata');
    const where = { object: `${kind}/${str(meta, 'name') ?? ''}`, namespace: str(meta, 'namespace') };
    const out: PodEvent[] = [];
    for (const [part, key, label] of OBJECTS[kind].keys) {
      const f = fact(get(root, part), key);
      if (f) out.push({ ...where, setting: true, reason: '', message: `${label}: ${f.value}`, span: f.span });
    }
    // A Service of this type has no address until the cloud has made its load balancer.
    const type = kind === 'service' ? fact(get(root, 'spec'), 'type') : undefined;
    if (type?.value === 'LoadBalancer' && get(root, 'status') && !seq(get(root, 'status', 'loadBalancer'), 'ingress').length) out.push({ ...where, setting: true, reason: '', message: 'External IP: <pending>', span: type.span });
    for (const cond of seq(get(root, 'status'), 'conditions')) {
      const type = fact(cond, 'type');
      const parts = [type, fact(cond, 'status'), fact(cond, 'reason'), fact(cond, 'message')].filter((x) => x !== undefined);
      if (!type || !OBJECTS[kind].bad(type.value, str(cond, 'status') ?? '')) continue;
      const span: Span = [Math.min(...parts.map((p) => p.span[0])), Math.max(...parts.map((p) => p.span[1]))];
      out.push({ ...where, type: 'Warning', reason: str(cond, 'reason') ?? type.value, message: str(cond, 'message') ?? `${type.value} ${str(cond, 'status')}`, span });
    }
    return out;
  };

  const visit = (root: unknown, fallback?: string): void => {
    const kind = str(root, 'kind') ?? fallback;
    if (!isMap(root)) return;
    if (kind === undefined ? get(root, 'status', 'containerStatuses') || get(root, 'status', 'phase') || get(root, 'spec', 'containers') : kind === 'Pod') pods.push(readPod(root));
    else if (kind === 'Event') {
      const obj = get(root, 'involvedObject') ?? get(root, 'regarding');
      const message = fact(root, 'message') ?? fact(root, 'note');
      const reason = fact(root, 'reason');
      if (message) {
        events.push({
          type: str(root, 'type'), reason: reason?.value ?? '', message: message.value, span: message.span,
          object: str(obj, 'kind') && `${str(obj, 'kind')!.toLowerCase()}/${str(obj, 'name') ?? ''}`,
          namespace: str(obj, 'namespace'), container: containerOf(str(obj, 'fieldPath')),
        });
      }
    } else if (kind && /List$/.test(kind)) for (const item of seq(root, 'items')) visit(item, kind === 'List' ? undefined : kind.replace(/List$/, ''));
    else if (kind && OBJECTS[kind.toLowerCase()]) events.push(...readWorkload(root, kind.toLowerCase()));
    else if (kind) skipped.push(kind);
  };
  for (const doc of parseAllDocuments(text, { lineCounter: counter, logLevel: 'silent', uniqueKeys: false }) as Iterable<{ contents: unknown }>) visit(doc.contents);
  return { pods, events, skipped };
}

// ---------- joining the pieces ----------

function mergePod(pods: Pod[], next: Pod): void {
  const same = pods.find((p) => p.name && next.name && p.name === next.name && (!p.namespace || !next.namespace || p.namespace === next.namespace));
  if (!same) { pods.push(next); return; }
  for (const key of ['namespace', 'node', 'phase', 'reason', 'message', 'restartPolicy', 'owner', 'labels', 'tableStatus', 'tableReady'] as const) {
    if (same[key] === undefined) (same as unknown as Record<string, unknown>)[key] = next[key];
  }
  for (const c of next.containers) {
    const old = same.containers.find((o) => o.name === c.name && o.init === c.init);
    if (!old) { same.containers.push(c); continue; }
    old.image ??= c.image; old.ready ??= c.ready; old.restarts ??= c.restarts; old.memoryLimit ??= c.memoryLimit;
    old.probes = { ...c.probes, ...old.probes };
    // YAML has the waiting message that describe leaves out, so keep the fuller of the two.
    for (const k of ['state', 'lastState'] as const) if (!old[k] || (!old[k]!.message && c[k]?.message)) old[k] = c[k] ?? old[k];
  }
  same.conditions.push(...next.conditions);
  same.events.push(...next.events);
  same.logs.push(...next.logs);
}

const sameNamespace = (a: { namespace?: string }, b: { namespace?: string }) => !a.namespace || !b.namespace || a.namespace === b.namespace;

/** Gives each event to its pod. Every other object gets an entry of its own, so its problems are not mixed with others. */
function attachEvents(pods: Pod[], events: PodEvent[]): void {
  const index = new Map<string, Pod[]>();
  for (const p of pods) if (p.name) index.set(`pod/${p.name}`, [...(index.get(`pod/${p.name}`) ?? []), p]);
  let real = pods.length;
  let unnamed: Pod | undefined;
  const fresh = (more: Partial<Pod>): Pod => { const p = { ...more, conditions: [], containers: [], events: [], logs: [] }; pods.push(p); return p; };
  for (const e of events) {
    const [kind, name] = (e.object ?? '').split('/');
    let pod: Pod;
    if (name) {
      const isPod = /^(pod|pods|po)$/.test(kind);
      const key = isPod ? `pod/${name}` : e.object!;
      const known = index.get(key) ?? [];
      let hit = known.find((p) => sameNamespace(p, e));
      if (!hit) {
        hit = fresh(isPod ? { name, namespace: e.namespace } : { object: key, namespace: e.namespace });
        index.set(key, [...known, hit]);
        if (isPod) real++;
      }
      hit.namespace ??= e.namespace;
      pod = hit;
    } else if (real === 1 && !unnamed) pod = pods.find((p) => !p.object)!;
    else pod = unnamed ??= fresh({});
    if (e.setting) (pod.settings ??= []).push({ value: e.message, span: e.span });
    else pod.events.push(e);
  }
}

export function podIsHealthy(p: Pod): boolean {
  if (p.phase?.value === 'Succeeded' || p.tableStatus?.value === 'Completed') return true;
  const main = p.containers.filter((c) => !c.init);
  if (main.length) return main.every((c) => c.ready?.value === true && c.state?.kind === 'running');
  // In the pod list, Running with 0/1 ready is not healthy: the container runs but does not pass its readiness probe.
  const [up, of] = (p.tableReady?.value ?? '').split('/');
  return p.tableStatus?.value === 'Running' && (!p.tableReady || up === of);
}
