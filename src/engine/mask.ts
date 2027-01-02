import type { Report } from './types.ts';

export const MASK_NOTICE = 'Likely secrets, IP addresses, private host names and registry names are masked. Masking works by pattern and can miss things, so read the text before you share it. Pod, container, namespace and image path names are kept.';

const PUBLIC_HOST = /(^|\.)(docker\.io|docker\.com|ghcr\.io|quay\.io|gcr\.io|k8s\.io|kubernetes\.io|mcr\.microsoft\.com|public\.ecr\.aws|example\.(com|org|net))$/i;
const SECRET_KEY = String.raw`(?<![\w.-])[\w.-]{0,60}(?:passw(?:or)?d|passwd|pwd|secret|token|api[-_]?key|apikey|access[-_]?key|private[-_]?key|credentials?|auth[-_]?key|client[-_]?key|dsn|connection[-_]?string)[\w.-]{0,60}`;
const PRIVATE_SUFFIX = /\.(internal|local|lan|corp|intra|intranet|private|priv|home|svc|localdomain|cluster)$/i;
const SOURCE_FILE = /\.(js|mjs|cjs|jsx|ts|tsx|go|py|rb|java|kt|scala|rs|php|cs|cpp|cc|ex|exs|pl|lua|swift|sh|sql|html|css|vue|json|ya?ml|toml|xml|conf|cfg|ini|properties|log|txt|jar|so)$/i;
// Lengths are bounded, and a match can only start at the start of a name, so long odd input stays fast.
const HOST = String.raw`(?<![a-z0-9.-])(?:[a-z0-9][a-z0-9-]{0,62}\.){1,10}[a-z][a-z0-9-]{0,61}[a-z0-9]`;

const TOKENS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\beyJ[\w-]{5,2000}\.[\w-]{5,}(?:\.[\w-]*)?/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\b(?:gh[pousr]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{15,}|xox[abprs]-[\w-]{10,}|npm_\w{30,}|AIza[\w-]{30,}|(?:sk|rk|pk)[-_](?:live_|test_|proj-)?[\w-]{16,}|dckr_pat_[\w-]{15,})/g,
];

const V6 = '(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}';
const IPV6 = new RegExp(String.raw`\[(${V6})\]|(?<![\w:.])(${V6})(?![\w:]|\.\d)`, 'gi');
/** Times such as 10:14:08, hardware addresses and names such as a::b look similar, so the shape is checked too. */
const isIpv6 = (ip: string) => ip !== '::1' && /\d/.test(ip) && ip.split('::').length <= 2
  && (ip.includes('::') ? ip.length > 3 : ip.split(':').length === 8 && !/^:|:$/.test(ip));

/** Remembers replacements, so one host gets the same placeholder everywhere. */
export class Masker {
  private hosts = new Map<string, string>();
  private ips = new Map<string, string>();
  private secrets = new Set<string>();

  /** Reads the whole input first: a value may look private in one place only. */
  constructor(input = '') { this.learn(input); }

  private learn(text: string): void {
    const add = (h: string | undefined) => {
      if (!h) return;
      const host = h.toLowerCase().replace(/\.$/, '');
      if (host === 'localhost' || PUBLIC_HOST.test(host) || /^[\d.]+$/.test(host) || this.hosts.has(host)) return;
      this.hosts.set(host, `[host-${this.hosts.size + 1}]`);
    };
    for (const m of text.matchAll(new RegExp(String.raw`://(?:[^\s/@"']*@)?([a-z0-9][a-z0-9.-]*)`, 'gi'))) add(m[1]);
    // A host in front of a path is a registry, unless it is a Kubernetes label such as app.kubernetes.io/name.
    for (const m of text.matchAll(new RegExp(String.raw`(?:image:?\s*"?|reference "|pull image "|image=|"image":\s*"|for |//)(${HOST}|(?<![a-z0-9-])[a-z0-9-]{1,63}(?=:\d+/))(?::\d+)?/`, 'gi'))) add(m[1]);
    for (const m of text.matchAll(new RegExp(String.raw`\b(${HOST}):\d{2,5}\b`, 'gi'))) if (!SOURCE_FILE.test(m[1])) add(m[1]);
    for (const m of text.matchAll(new RegExp(String.raw`\b(?:lookup|ENOTFOUND|EAI_AGAIN|host name|host:?|UnknownHostException:?)\s+"?([a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*)`, 'gi'))) if (m[1].includes('.') || m[1].includes('-')) add(m[1]);
    for (const m of text.matchAll(new RegExp(String.raw`\b${HOST}\b`, 'gi'))) if (PRIVATE_SUFFIX.test(m[0])) add(m[0]);
    for (const m of text.matchAll(/^Node:\s+([^\s/<]+)|\bnodeName"?:\s*"?([\w.-]+)|\bSuccessfully assigned \S+ to ([\w.-]+)|\bkubelet, ([\w.-]+)/gm)) add(m[1] ?? m[2] ?? m[3] ?? m[4]);
    for (const m of text.matchAll(new RegExp(String.raw`(?:^|[\s"',{[?&;])["']?(${SECRET_KEY})["']?\s*[:=]\s*(?:"([^"\n]+)"|'([^'\n]+)'|([^\s"',;&}]+))`, 'gim'))) this.addSecret(m[2] ?? m[3] ?? m[4]);
    for (const m of text.matchAll(new RegExp(String.raw`name"?:\s*"?${SECRET_KEY}"?,?\s*\n\s*"?value"?:\s*"?([^"\n]+)`, 'gi'))) this.addSecret(m[1]);
    for (const m of text.matchAll(/\b(?:Bearer|Basic)\s+([\w.~+/-]{8,}=*)/g)) this.addSecret(m[1]);
    for (const m of text.matchAll(/:\/\/[^\s/:@"']*:([^\s/@"']+)@/g)) this.addSecret(m[1]);
    for (const m of text.matchAll(/--(?:docker-)?(?:password|token)[= ](\S+)/g)) this.addSecret(m[1]);
  }

  private addSecret(value: string | undefined): void {
    const v = value?.trim();
    // Short or ordinary words would turn up all over the text, and kubectl's "<set to the key ...>" is not a secret.
    if (!v || v.length < 4 || /^[<{[]/.test(v) || /^(true|false|null|none|nil|undefined|empty|missing|required|invalid|expired|error|failed|optional)$/i.test(v)) return;
    this.secrets.add(v);
  }

  mask(text: string): string {
    let out = text;
    for (const re of TOKENS) out = out.replace(re, '[secret]');
    for (const s of [...this.secrets].sort((a, b) => b.length - a.length)) out = out.split(s).join('[secret]');
    out = out.replace(/(:\/\/)[^\s/:@"']+(?::[^\s/@"']*)?@/g, '$1[secret]@');
    // Long random-looking runs. Image digests are kept, since they are public and useful.
    out = out.replace(/(sha256:)?\b[A-Za-z0-9+_-]{40,}={0,2}/g, (m, digest) =>
      digest || !(/\d/.test(m) && /[A-Z]/.test(m) && /[a-z]/.test(m)) ? m : '[secret]');
    for (const [host, tag] of [...this.hosts].sort((a, b) => b[0].length - a[0].length)) {
      out = out.replace(new RegExp(`(?<![\\w.-])${host.replace(/[.\\]/g, '\\$&')}(?![\\w-]|\\.[a-z0-9])`, 'gi'), tag);
    }
    out = out.replace(/(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.]*\w)/g, (ip) => {
      if (ip === '127.0.0.1' || ip === '0.0.0.0' || ip.split('.').some((n) => Number(n) > 255)) return ip;
      if (!this.ips.has(ip)) this.ips.set(ip, `[ip-${this.ips.size + 1}]`);
      return this.ips.get(ip)!;
    });
    return out.replace(IPV6, (all, bracketed, bare) => {
      const ip = (bracketed ?? bare).toLowerCase();
      if (!isIpv6(ip)) return all;
      if (!this.ips.has(ip)) this.ips.set(ip, `[ip-${this.ips.size + 1}]`);
      return this.ips.get(ip)!;
    });
  }
}

/** Masks every string in a report, using the full input to learn which values are private. */
export function maskReport(report: Report, input: string): Report {
  const masker = new Masker(input);
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return masker.mask(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'url' ? x : walk(x)]));
    return v;
  };
  const masked = walk(report) as Report;
  masked.notes = [...masked.notes, MASK_NOTICE];
  return masked;
}
