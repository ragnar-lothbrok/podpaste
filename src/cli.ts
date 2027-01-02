import { readFileSync, readSync } from 'node:fs';
import { analyze, isAbout, maskReport, NAME, onlyPod, renderMarkdown, renderText, rules, VERSION, type Input, type Report } from './engine/index.ts';

const HELP = `${NAME} ${VERSION}
Explains why a Kubernetes pod is failing, from kubectl output. It never contacts a cluster.

Usage:
  kubectl describe pod my-pod | ${NAME}
  ${NAME} describe.txt logs.txt pod.yaml
  (kubectl describe pod my-pod; kubectl logs my-pod --previous) | ${NAME}

Options:
  --share          Mask likely secrets, IP addresses, private hosts and registries. Can miss things.
  --json           Print the report as JSON
  --markdown       Print the report as Markdown, for a ticket or a pull request
  --pod NAME       Show one pod only. NAME can be shop/web-1 to name the namespace too
  --summary        Print one line per pod and leave out the details
  --fail-on-cause  Exit with status 3 when a likely cause was found
  --rules          List the rules
  --version        Print the version
  --help           Print this help

Exit status: 0 when the text was read, whatever was found. 2 when there was nothing to read,
or the pod named with --pod is not in the text.
3 only with --fail-on-cause, when a likely cause was found.
`;

/** Reads standard input to its end. A pipe can be open with nothing in it yet, for example while kubectl is still working. */
function readStdin(): string {
  const parts: Uint8Array[] = [];
  const chunk = new Uint8Array(65536);
  for (;;) {
    try {
      const n = readSync(0, chunk);
      if (!n) break;
      parts.push(chunk.slice(0, n));
    } catch (e) {
      const { code } = e as { code?: string };
      if (code === 'EOF') break;
      if (code !== 'EAGAIN') throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  return new TextDecoder().decode(Buffer.concat(parts));
}

/** A cause with high or medium confidence, on something that is not running and ready now. */
function hasLikelyCause(report: Report): boolean {
  const fine = report.pods.filter((p) => p.healthyNow);
  return report.findings.some((f) => f.role === 'cause' && f.confidence.level !== 'low' && !fine.some((p) => isAbout(f, p)));
}

function main(argv: string[]): number {
  const files: string[] = [];
  let json = false;
  let markdown = false;
  let pod: string | undefined;
  let share = false;
  let summary = false;
  let failOnCause = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--markdown') markdown = true;
    else if (a === '--pod' || a.startsWith('--pod=')) {
      pod = a === '--pod' ? argv[++i] : a.slice(6);
      if (!pod || pod.startsWith('-')) { process.stderr.write('--pod needs the name of a pod\n'); return 2; }
    }
    else if (a === '--share') share = true;
    else if (a === '--summary') summary = true;
    else if (a === '--fail-on-cause') failOnCause = true;
    else if (a === '--help' || a === '-h') { process.stdout.write(HELP); return 0; }
    else if (a === '--version' || a === '-v') { process.stdout.write(`${VERSION}\n`); return 0; }
    else if (a === '--rules') { for (const r of rules) process.stdout.write(`${r.id.padEnd(32)}${r.about}\n`); return 0; }
    else if (a.startsWith('-') && a !== '-') { process.stderr.write(`Unknown option: ${a}\nTry ${NAME} --help\n`); return 2; }
    else files.push(a);
  }
  if (json && markdown) { process.stderr.write('Choose one of --json and --markdown\n'); return 2; }
  if (!files.length) {
    if (process.stdin.isTTY) { process.stderr.write(HELP); return 2; }
    files.push('-');
  }
  const inputs: Input[] = [];
  for (const f of files) {
    try {
      inputs.push({ name: f === '-' ? 'stdin' : f, text: f === '-' ? readStdin() : readFileSync(f, 'utf8') });
    } catch (e) {
      process.stderr.write(`Cannot read ${f}: ${(e as Error).message}\n`);
      return 2;
    }
  }
  if (inputs.every((i) => !i.text.trim())) {
    process.stderr.write('The input is empty. If kubectl printed an error, it went to the screen and not into the pipe.\n');
    return 2;
  }
  let report = analyze(inputs);
  if (pod) {
    const mine = onlyPod(report, pod);
    if (!mine) {
      const names = report.pods.map((p) => p.name);
      process.stderr.write(`The text has no pod named ${pod}. ${names.length ? `It has: ${names.slice(0, 20).join(', ')}${names.length > 20 ? `, and ${names.length - 20} more` : ''}` : 'It names no pod at all.'}\n`);
      return 2;
    }
    report = mine;
  }
  const status = failOnCause && hasLikelyCause(report) ? 3 : 0;
  if (share) report = maskReport(report, inputs.map((i) => i.text).join('\n'));
  if (json) { process.stdout.write(`${JSON.stringify(report, null, 2)}\n`); return status; }
  if (markdown) { process.stdout.write(renderMarkdown(report)); if (!share) process.stderr.write('This report quotes your input as it is. Use --share before you post it anywhere.\n'); return status; }
  const color = process.stdout.isTTY && !process.env.NO_COLOR;
  const wrap = (code: number) => (s: string) => (color ? `\u001b[${code}m${s}\u001b[0m` : s);
  process.stdout.write(renderText(report, { bold: wrap(1), dim: wrap(2), warn: wrap(33) }, { summaryOnly: summary }));
  if (!share) process.stdout.write('\nThis report quotes your input as it is. Use --share before you post it anywhere.\n');
  return status;
}

process.stdout.on('error', (e: NodeJS.ErrnoException) => { if (e.code === 'EPIPE') process.exit(0); });
process.exitCode = main(process.argv.slice(2));
