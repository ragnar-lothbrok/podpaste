// The diagrams in docs/diagrams/. Each one is described once here and written twice by `npm run docs`:
// as a .drawio file that opens in draw.io, and as an .svg with the same shapes for the README and the docs.

type Kind = 'main' | 'plain' | 'outside';
interface Box { id: string; x: number; y: number; w: number; h: number; title: string; lines?: string[]; kind?: Kind; fields?: boolean }
interface Group { x: number; y: number; w: number; h: number; title: string }
/** `from` and `to` are a box and a point on its edge, as fractions of its width and height. `via` are the corners in between. */
interface Edge { from: [string, number, number]; to: [string, number, number]; via?: [number, number][]; label?: string; at?: [number, number]; dashed?: boolean }
export interface Diagram { title: string; w: number; h: number; groups?: Group[]; boxes: Box[]; edges: Edge[] }

const LOOK: Record<Kind, { fill: string; line: string }> = {
  main: { fill: '#fddcc6', line: '#a63a06' }, plain: { fill: '#ffffff', line: '#4d5457' }, outside: { fill: '#f3f3f3', line: '#8a8a8a' },
};
const INK = '#16191b';
const SOFT = '#4d5457';
const ROW = 18;
const listed = (id: string, x: number, y: number, w: number, lines: string[], kind: Kind = 'plain'): Box => ({ id, x, y, w, h: 40 + lines.length * ROW, title: id, lines, kind, fields: true });

const architecture: Diagram = {
  title: 'Architecture', w: 1120, h: 680,
  groups: [
    { x: 20, y: 60, w: 800, h: 480, title: 'Your machine: the text and the report stay here' },
    { x: 245, y: 105, w: 360, h: 180, title: 'Browser tab' },
    { x: 245, y: 330, w: 360, h: 180, title: 'Terminal' },
    { x: 860, y: 60, w: 240, h: 480, title: 'GitHub' },
  ],
  boxes: [
    { id: 'input', x: 40, y: 250, w: 165, h: 110, title: 'kubectl output', lines: ['pasted, piped', 'or given as files'] },
    { id: 'page', x: 265, y: 150, w: 145, h: 105, title: 'Web page', lines: ['text box', 'and answers'] },
    { id: 'engineA', x: 440, y: 150, w: 145, h: 105, title: 'Engine', lines: ['bundled', 'into app.js'], kind: 'main' },
    { id: 'cli', x: 265, y: 375, w: 145, h: 105, title: 'Command', lines: ['files or', 'standard input'] },
    { id: 'engineB', x: 440, y: 375, w: 145, h: 105, title: 'Engine', lines: ['bundled into', 'podpaste.mjs'], kind: 'main' },
    { id: 'report', x: 645, y: 250, w: 155, h: 110, title: 'Report', lines: ['on the page, as', 'text or as JSON'] },
    { id: 'repo', x: 880, y: 105, w: 200, h: 75, title: 'Repository', lines: ['source and samples'] },
    { id: 'ci', x: 880, y: 250, w: 200, h: 95, title: 'GitHub Actions', lines: ['type check, build', 'and tests'] },
    { id: 'site', x: 880, y: 415, w: 200, h: 95, title: 'GitHub Pages', lines: ['static files only,', 'no server code'] },
    { id: 'cluster', x: 40, y: 600, w: 365, h: 60, title: 'Kubernetes cluster', lines: ['never contacted'], kind: 'outside' },
  ],
  edges: [
    { from: ['input', 1, 0.3], to: ['page', 0, 0.5], via: [[225, 283], [225, 202.5]] },
    { from: ['input', 1, 0.7], to: ['cli', 0, 0.5], via: [[225, 327], [225, 427.5]] },
    { from: ['page', 1, 0.5], to: ['engineA', 0, 0.5] },
    { from: ['cli', 1, 0.5], to: ['engineB', 0, 0.5] },
    { from: ['engineA', 1, 0.5], to: ['report', 0, 0.3], via: [[625, 202.5], [625, 283]] },
    { from: ['engineB', 1, 0.5], to: ['report', 0, 0.7], via: [[625, 427.5], [625, 327]] },
    { from: ['repo', 0.5, 1], to: ['ci', 0.5, 0], label: 'push', at: [980, 215] },
    { from: ['ci', 0.5, 1], to: ['site', 0.5, 0], label: 'publishes', at: [980, 380] },
    { from: ['site', 0, 0.5], to: ['page', 0.85, 0], via: [[840, 462.5], [840, 30], [388.25, 30]], label: 'page files, downloaded once', at: [590, 30], dashed: true },
    { from: ['site', 0.5, 1], to: ['cli', 0.5, 1], via: [[980, 570], [337.5, 570]], label: 'podpaste.mjs, downloaded once', at: [660, 570], dashed: true },
  ],
};

const pipeline: Diagram = {
  title: 'From pasted text to an answer', w: 1120, h: 440,
  groups: [{ x: 225, y: 20, w: 655, h: 400, title: 'Engine: src/engine/, no page or terminal code' }],
  boxes: [
    { id: 'text', x: 20, y: 75, w: 165, h: 140, title: 'Your text', lines: ['describe, YAML, JSON,', 'events, pod list', 'and logs, mixed'] },
    { id: 'split', x: 245, y: 75, w: 180, h: 140, title: '1. Split and read', lines: ['find each part, build', 'one picture per pod,', 'keep line numbers', 'parse.ts'] },
    { id: 'rules', x: 465, y: 75, w: 180, h: 140, title: '2. Run the rules', lines: ['each rule looks for', 'wording Kubernetes', 'prints, returns lines', 'rules/'], kind: 'main' },
    { id: 'report', x: 685, y: 75, w: 180, h: 140, title: '3. Build the report', lines: ['quote the lines, sort', 'causes before clues,', 'say what to paste next', 'index.ts'] },
    { id: 'out', x: 920, y: 75, w: 180, h: 140, title: 'Answer', lines: ['cards on the page,', 'text or JSON in', 'the terminal'] },
    { id: 'mask', x: 685, y: 310, w: 180, h: 95, title: 'Mask, if you ask', lines: ['secrets, addresses', 'mask.ts'] },
    { id: 'shared', x: 920, y: 310, w: 180, h: 95, title: 'Report to share', lines: ['read it before', 'you post it'] },
  ],
  edges: [
    { from: ['text', 1, 0.5], to: ['split', 0, 0.5] },
    { from: ['split', 1, 0.5], to: ['rules', 0, 0.5] },
    { from: ['rules', 1, 0.5], to: ['report', 0, 0.5] },
    { from: ['report', 1, 0.5], to: ['out', 0, 0.5] },
    { from: ['report', 0.5, 1], to: ['mask', 0.5, 0] },
    { from: ['mask', 1, 0.5], to: ['shared', 0, 0.5] },
    { from: ['text', 0.5, 1], to: ['mask', 0, 0.5], via: [[102.5, 357.5]], label: 'the whole text, to learn what is private', at: [390, 357.5], dashed: true },
  ],
};

export const dataModel: Diagram = {
  title: 'Data model', w: 1240, h: 720,
  boxes: [
    listed('Input', 50, 30, 165, ['name', 'text']),
    listed('Parsed', 50, 160, 165, ['lines', 'detected', 'pods']),
    listed('Line', 50, 310, 165, ['source', 'n', 'text']),
    listed('Detected', 50, 450, 165, ['kind', 'source', 'from', 'to', 'note']),
    listed('Pod', 290, 30, 185, ['name', 'object', 'settings', 'namespace', 'phase', 'reason', 'message', 'owner', 'tableStatus', 'tableReady', 'conditions', 'containers', 'events', 'logs'], 'main'),
    listed('PodEvent', 290, 370, 185, ['type', 'reason', 'message', 'object', 'namespace', 'container', 'loose']),
    listed('LogChunk', 290, 590, 185, ['span', 'container']),
    listed('Container', 550, 30, 175, ['name', 'init', 'image', 'state', 'lastState', 'ready', 'restarts', 'memoryLimit', 'probes']),
    listed('StateInfo', 550, 290, 175, ['kind', 'reason', 'message', 'exitCode']),
    listed('Rule', 550, 470, 175, ['id', 'title', 'about', 'docs', 'check'], 'main'),
    listed('Report', 800, 30, 185, ['tool', 'version', 'detected', 'pods', 'findings', 'askFor', 'notes'], 'main'),
    listed('Finding', 800, 250, 185, ['rule', 'title', 'role', 'pod', 'namespace', 'container', 'object', 'explanation', 'confidence', 'evidence', 'next', 'fixes', 'docs', 'explainedBy']),
    listed('ReportPod', 1055, 30, 165, ['name', 'namespace', 'status', 'healthyNow', 'findings', 'top']),
    listed('Evidence', 1055, 225, 165, ['source', 'line', 'text']),
    listed('Command', 1055, 345, 165, ['run', 'why', 'changesCluster']),
    listed('Fix', 1055, 465, 165, ['kind', 'body', 'why', 'changesCluster']),
    listed('DocLink', 1055, 605, 165, ['label', 'url']),
  ],
  edges: [
    { from: ['Input', 0.5, 1], to: ['Parsed', 0.5, 0], label: 'parse', at: [132.5, 131] },
    { from: ['Parsed', 0.5, 1], to: ['Line', 0.5, 0] },
    { from: ['Parsed', 0, 0.5], to: ['Detected', 0, 0.5], via: [[25, 207], [25, 515]] },
    { from: ['Parsed', 1, 0.5], to: ['Pod', 0, 177 / 292] },
    { from: ['Pod', 0.5, 1], to: ['PodEvent', 0.5, 0] },
    { from: ['Pod', 0, 0.9], to: ['LogChunk', 0, 0.5], via: [[260, 292.8], [260, 628]] },
    { from: ['Pod', 1, 0.25], to: ['Container', 0, 73 / 202] },
    { from: ['Container', 0.5, 1], to: ['StateInfo', 0.5, 0] },
    { from: ['Rule', 0, 0.5], to: ['Pod', 1, 0.85], via: [[512, 535], [512, 278.2]], label: 'reads', at: [512, 420], dashed: true },
    { from: ['Rule', 1, 0.5], to: ['Finding', 0, 0.5], via: [[762, 535], [762, 387]], label: 'gives', at: [762, 460], dashed: true },
    { from: ['Report', 0.5, 1], to: ['Finding', 0.5, 0] },
    { from: ['Report', 1, 0.5], to: ['ReportPod', 0, 83 / 148] },
    ...(['Evidence', 'Command', 'Fix', 'DocLink'] as const).map((to, i): Edge => ({ from: ['Finding', 1, 0.5], to: [to, 0, 0.5], via: [[1020, 387], [1020, [272, 392, 521, 643][i]]] })),
  ],
};

export const diagrams: Record<string, Diagram> = { architecture, 'text-to-answer': pipeline, 'data-model': dataModel };

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const point = (d: Diagram, [id, fx, fy]: [string, number, number]): [number, number] => {
  const b = d.boxes.find((x) => x.id === id)!;
  return [b.x + b.w * fx, b.y + b.h * fy];
};

export function svg(d: Diagram): string {
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${d.w} ${d.h}" width="${d.w}" height="${d.h}" role="img" aria-label="${esc(d.title)}" font-family="Helvetica, Arial, sans-serif">`,
    `<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L10 5L0 10z" fill="${SOFT}"/></marker></defs>`,
    `<rect width="${d.w}" height="${d.h}" fill="#ffffff"/>`];
  for (const g of d.groups ?? []) out.push(`<rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" rx="8" fill="#f4f4ef" stroke="#b9beb8"/>`, `<text x="${g.x + 14}" y="${g.y + 24}" font-size="14" font-weight="bold" fill="${SOFT}">${esc(g.title)}</text>`);
  for (const e of d.edges) {
    const all = [point(d, e.from), ...(e.via ?? []), point(d, e.to)];
    out.push(`<polyline points="${all.map((p) => p.map((n) => +n.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="${SOFT}" stroke-width="1.5"${e.dashed ? ' stroke-dasharray="6 4"' : ''} marker-end="url(#arrow)"/>`);
  }
  for (const e of d.edges) if (e.label && e.at) out.push(`<rect x="${e.at[0] - e.label.length * 3.4 - 5}" y="${e.at[1] - 10}" width="${e.label.length * 6.8 + 10}" height="20" fill="#ffffff"/>`, `<text x="${e.at[0]}" y="${e.at[1] + 4.5}" font-size="13" text-anchor="middle" fill="${INK}">${esc(e.label)}</text>`);
  for (const b of d.boxes) {
    const { fill, line } = LOOK[b.kind ?? 'plain'];
    const lines = b.lines ?? [];
    out.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="6" fill="${fill}" stroke="${line}" stroke-width="1.5"${b.kind === 'outside' ? ' stroke-dasharray="6 4"' : ''}/>`);
    const top = b.fields ? b.y + 22 : b.y + (b.h - lines.length * ROW) / 2 + 2;
    out.push(`<text x="${b.x + b.w / 2}" y="${top}" font-size="15" font-weight="bold" text-anchor="middle" fill="${INK}">${esc(b.title)}</text>`);
    if (b.fields) out.push(`<line x1="${b.x}" y1="${b.y + 32}" x2="${b.x + b.w}" y2="${b.y + 32}" stroke="${line}"/>`);
    lines.forEach((l, i) => out.push(b.fields ? `<text x="${b.x + 12}" y="${b.y + 48 + i * ROW}" font-size="13" fill="${INK}">${esc(l)}</text>`
      : `<text x="${b.x + b.w / 2}" y="${top + 20 + i * ROW}" font-size="13" text-anchor="middle" fill="${SOFT}">${esc(l)}</text>`));
  }
  return `${out.join('\n')}\n</svg>\n`;
}

export function drawio(d: Diagram): string {
  const cells: string[] = [];
  const shape = (id: string, value: string, style: string, b: { x: number; y: number; w: number; h: number }) =>
    cells.push(`<mxCell id="${id}" value="${esc(value)}" style="${style}" vertex="1" parent="1"><mxGeometry x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" as="geometry"/></mxCell>`);
  (d.groups ?? []).forEach((g, i) => shape(`group-${i}`, g.title, `rounded=1;arcSize=2;html=1;fillColor=#f4f4ef;strokeColor=#b9beb8;fontColor=${SOFT};fontStyle=1;fontSize=14;verticalAlign=top;align=left;spacingLeft=8;spacingTop=4;`, g));
  for (const b of d.boxes) {
    const { fill, line } = LOOK[b.kind ?? 'plain'];
    const base = `html=1;whiteSpace=wrap;fillColor=${fill};strokeColor=${line};fontColor=${INK};strokeWidth=1.5;${b.kind === 'outside' ? 'dashed=1;' : ''}`;
    const body = (b.lines ?? []).map(esc).join('<br>');
    if (b.fields) shape(b.id, `<div style="text-align:center;font-size:15px;padding-top:6px"><b>${esc(b.title)}</b></div><hr size="1"><div style="padding-left:10px">${body}</div>`, `${base}overflow=fill;align=left;verticalAlign=top;fontSize=13;`, b);
    else shape(b.id, `<b style="font-size:15px">${esc(b.title)}</b><br>${body}`, `${base}rounded=1;arcSize=6;fontSize=13;`, b);
  }
  d.edges.forEach((e, i) => {
    const style = `html=1;rounded=0;endArrow=block;endFill=1;strokeColor=${SOFT};strokeWidth=1.5;${e.dashed ? 'dashed=1;' : ''}exitX=${e.from[1]};exitY=${e.from[2]};exitDx=0;exitDy=0;entryX=${e.to[1]};entryY=${e.to[2]};entryDx=0;entryDy=0;`;
    const via = e.via ? `<Array as="points">${e.via.map(([x, y]) => `<mxPoint x="${x}" y="${y}"/>`).join('')}</Array>` : '';
    cells.push(`<mxCell id="edge-${i}" style="${style}" edge="1" parent="1" source="${e.from[0]}" target="${e.to[0]}"><mxGeometry relative="1" as="geometry">${via}</mxGeometry></mxCell>`);
    if (e.label && e.at) shape(`label-${i}`, e.label, `text;html=1;align=center;verticalAlign=middle;fillColor=#ffffff;fontColor=${INK};fontSize=13;`, { x: e.at[0] - e.label.length * 3.4 - 5, y: e.at[1] - 10, w: e.label.length * 6.8 + 10, h: 20 });
  });
  return `<mxfile host="app.diagrams.net"><diagram name="${esc(d.title)}"><mxGraphModel dx="${d.w}" dy="${d.h}" grid="1" gridSize="10" page="1" pageWidth="${d.w}" pageHeight="${d.h}" background="#ffffff"><root><mxCell id="0"/><mxCell id="1" parent="0"/>\n${cells.join('\n')}\n</root></mxGraphModel></diagram></mxfile>\n`;
}

/** The files to write, by path. */
export const diagramFiles = (): Record<string, string> =>
  Object.fromEntries(Object.entries(diagrams).flatMap(([name, d]) => [[`docs/diagrams/${name}.drawio`, drawio(d)], [`docs/diagrams/${name}.svg`, svg(d)]]));
