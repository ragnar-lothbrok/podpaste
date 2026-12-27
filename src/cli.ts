import { readFileSync } from 'node:fs';
import { analyze, maskReport, NAME, renderText, rules, VERSION, type Input, type Report } from './engine/index.ts';

const HELP = `${NAME} ${VERSION}
Explains why a Kubernetes pod is failing, from kubectl output. It never contacts a cluster.

Usage:
  kubectl describe pod my-pod | ${NAME}
  ${NAME} describe.txt logs.txt pod.yaml
  (kubectl describe pod my-pod; kubectl logs my-pod --previous) | ${NAME}

Options:
  --share          Mask likely secrets, IP addresses, private hosts and registries. Can miss things.
  --json           Print the report as JSON
  --summary        Print one line per pod and leave out the details
  --fail-on-cause  Exit with status 3 when a likely cause was found
  --rules          List the rules
  --version        Print the version
  --help           Print this help

Exit status: 0 when the text was read, whatever was found. 2 when there was nothing to read.
3 only with --fail-on-cause, when a likely cause was found.
`;

/** A cause with high or medium confidence, on something that is not running and ready now. */
function hasLikelyCause(report: Report): boolean {
  const fine = new Set(report.pods.filter((p) => p.healthyNow).map((p) => p.name));
  return report.findings.some((f) => f.role === 'cause' && f.confidence.level !== 'low' && !(f.pod && fine.has(f.pod)));
}

function main(argv: string[]): number {
  const files: string[] = [];
  let json = false;
  let share = false;
  let summary = false;
  let failOnCause = false;
  for (const a of argv) {
    if (a === '--json') json = true;
    else if (a === '--share') share = true;
    else if (a === '--summary') summary = true;
    else if (a === '--fail-on-cause') failOnCause = true;
    else if (a === '--help' || a === '-h') { process.stdout.write(HELP); return 0; }
    else if (a === '--version' || a === '-v') { process.stdout.write(`${VERSION}\n`); return 0; }
    else if (a === '--rules') { for (const r of rules) process.stdout.write(`${r.id.padEnd(32)}${r.about}\n`); return 0; }
    else if (a.startsWith('-') && a !== '-') { process.stderr.write(`Unknown option: ${a}\nTry ${NAME} --help\n`); return 2; }
    else files.push(a);
  }
  if (!files.length) {
    if (process.stdin.isTTY) { process.stderr.write(HELP); return 2; }
    files.push('-');
  }
  const inputs: Input[] = [];
  for (const f of files) {
    try {
      inputs.push({ name: f === '-' ? 'stdin' : f, text: readFileSync(f === '-' ? 0 : f, 'utf8') });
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
  const status = failOnCause && hasLikelyCause(report) ? 3 : 0;
  if (share) report = maskReport(report, inputs.map((i) => i.text).join('\n'));
  if (json) { process.stdout.write(`${JSON.stringify(report, null, 2)}\n`); return status; }
  const color = process.stdout.isTTY && !process.env.NO_COLOR;
  const wrap = (code: number) => (s: string) => (color ? `\u001b[${code}m${s}\u001b[0m` : s);
  process.stdout.write(renderText(report, { bold: wrap(1), dim: wrap(2), warn: wrap(33) }, { summaryOnly: summary }));
  if (!share) process.stdout.write('\nThis report quotes your input as it is. Use --share before you post it anywhere.\n');
  return status;
}

process.stdout.on('error', (e: NodeJS.ErrnoException) => { if (e.code === 'EPIPE') process.exit(0); });
process.exitCode = main(process.argv.slice(2));
