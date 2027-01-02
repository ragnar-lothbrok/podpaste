import { change, confident, local, look, safeImage, yaml, type Context, type Message, type Rule } from '../context.ts';
import { docs } from '../docs.ts';
import type { Level } from '../types.ts';

type PullProblem = 'rate-limit' | 'windows' | 'platform' | 'denied' | 'credentials' | 'not-found' | 'network';

/** Order matters: registries mix several of these phrases in one message. */
const PULL: [PullProblem, RegExp][] = [
  ['rate-limit', /toomanyrequests|429 Too Many Requests|pull rate limit/i],
  // Has a rule of its own, in objects.ts.
  ['windows', /no matching manifest for windows|no match for platform in manifest.*windows/i],
  ['platform', /no matching manifest for|no match for platform in manifest/i],
  ['denied', /repository does not exist or may require|pull access denied|insufficient_scope|requested access to the resource is denied/i],
  ['credentials', /no basic auth credentials|unauthorized|authentication required|403 Forbidden|authorization failed/i],
  ['network', /no such host|i\/o timeout|connection refused|connection reset|deadline exceeded|x509:|TLS handshake|server gave HTTP response|network is unreachable|no route to host/i],
  ['not-found', /manifest unknown|manifest for .+ not found|: not found|404 Not Found|name unknown/i],
];

const isPull = (m: Message) => /Failed to pull image|failed to pull and unpack|ErrImagePull|failed to resolve reference/.test(m.text)
  || /^(ErrImagePull|ImagePullBackOff)$/.test(m.reason);

const classify = (text: string) => PULL.find(([, re]) => re.test(text))?.[0];

/** One match per image, taken from its latest classified message. */
function pulls(ctx: Context, kind: PullProblem): { m: Message; image?: string }[] {
  const latest = new Map<string, { m: Message; image?: string; kind: PullProblem }>();
  for (const m of ctx.messages) {
    if (!isPull(m) || ctx.hasStarted(m.container)) continue;
    const found = classify(m.text);
    if (!found) continue;
    const image = /image "([^"]+)"/.exec(m.text)?.[1] ?? ctx.container(m.container)?.image?.value;
    if (ctx.messages.some((x) => image && x.text.startsWith(`Successfully pulled image "${image}"`) && x.span[0] > m.span[0])) continue;
    const key = image ?? m.container ?? '';
    // Events are read before status messages, and an event row is the better thing to quote.
    const old = latest.get(key);
    if (!old || m.event || !old.m.event) latest.set(key, { m, image, kind: found });
  }
  return [...latest.values()].filter((x) => x.kind === kind);
}

const pullSecret = (ctx: Context) => [
  change(`kubectl create secret docker-registry regcred -n ${ctx.ns} --docker-server=<registry> --docker-username=<user> --docker-password=<token>`, 'Stores the registry login in the pod\'s namespace. Secrets are not shared between namespaces.'),
  yaml('spec:\n  imagePullSecrets:\n    - name: regcred', 'Tells the pod to use that secret when it pulls.'),
];
const checkSecret = (ctx: Context) => look(`kubectl get pod ${ctx.ref} -o jsonpath='{.spec.imagePullSecrets}'`, 'Shows whether the pod names a pull secret at all.');

function pullRule(kind: PullProblem, rule: Omit<Rule, 'check'>, build: (ctx: Context, m: Message, image: string) => {
  explanation: string; reason: string; level?: Level; next: ReturnType<typeof look>[]; fixes?: ReturnType<typeof yaml>[];
}): Rule {
  return {
    ...rule,
    check: (ctx) => pulls(ctx, kind).map(({ m, image }) => {
      const b = build(ctx, m, safeImage(image));
      const [level, reason] = confident(m, b.reason);
      return {
        container: m.container, explanation: b.explanation,
        confidence: [b.level && level === 'high' ? b.level : level, reason],
        evidence: [m.span, ctx.container(m.container)?.image?.span], next: b.next, fixes: b.fixes,
      };
    }),
  };
}

export const imageRules: Rule[] = [
  pullRule('not-found', {
    id: 'image-not-found', title: 'The image name or tag does not exist',
    about: 'The registry answered that the image or tag was not found.', docs: [docs.images],
  }, (_ctx, _m, image) => ({
    explanation: 'The registry was reached and it answered that this image or tag does not exist. Check for a typing mistake, a tag that was never pushed or was removed, or a missing registry host at the front of the name.',
    reason: 'The registry itself said "not found".',
    next: [look(`docker manifest inspect ${image}`, 'Asks the registry for the same image from your machine.')],
    fixes: [yaml('containers:\n  - name: <container>\n    image: <registry>/<repository>:<existing tag>', 'Point to a tag that exists. If a build should have pushed it, check that build first.')],
  })),
  pullRule('credentials', {
    id: 'image-no-credentials', title: 'The registry refused the login',
    about: 'The registry asked for credentials or rejected them.', docs: [docs.privateRegistry, docs.images],
  }, (ctx) => ({
    explanation: 'The registry needs a login and the node did not send one that works. The pull secret may be missing, in another namespace, for another registry host, or expired.',
    reason: 'The registry answered with an authorisation error.',
    next: [checkSecret(ctx), look(`kubectl get secrets -n ${ctx.ns} --field-selector type=kubernetes.io/dockerconfigjson`, 'Lists pull secrets in this namespace.')],
    fixes: pullSecret(ctx),
  })),
  pullRule('denied', {
    id: 'image-denied', title: 'Image not found, or private without a login',
    about: 'The registry gives one answer for both a wrong name and a private image.', docs: [docs.privateRegistry, docs.images],
  }, (ctx, _m, image) => ({
    explanation: 'Some registries, Docker Hub among them, give the same answer for an image that does not exist and one you may not see. So this is either a wrong name or a missing login. Check the name first, since that is quicker.',
    reason: 'The message is clear, but the registry hides which of the two causes applies.', level: 'medium',
    next: [look(`docker manifest inspect ${image}`, 'If this works while you are logged in, the name is right and the cluster lacks a login.'), checkSecret(ctx)],
    fixes: pullSecret(ctx),
  })),
  pullRule('rate-limit', {
    id: 'image-rate-limit', title: 'The registry is limiting how often you can pull',
    about: 'Rate limit answers such as toomanyrequests or HTTP 429.', docs: [docs.hubLimits, docs.privateRegistry],
  }, (ctx) => ({
    explanation: 'The registry has refused more pulls for now. Pulls without a login are usually counted by IP address, so all nodes behind one address share the allowance. The image name is probably fine.',
    reason: 'The registry said that the limit was reached.',
    next: [ctx.events('Shows whether a later try worked. Kubernetes keeps trying.')],
    fixes: [...pullSecret(ctx), yaml('containers:\n  - name: <container>\n    imagePullPolicy: IfNotPresent', 'Reuses an image already on the node instead of asking the registry each time. Use it with fixed tags.')],
  })),
  pullRule('platform', {
    id: 'image-wrong-platform', title: 'The image has no build for this node\'s CPU type',
    about: 'The image exists but not for the CPU type of the node.', docs: [docs.images],
  }, (_ctx, _m, image) => ({
    explanation: 'The image exists, but it was not built for the CPU type of the node that pulled it, for example an amd64-only image on an arm64 node.',
    reason: 'The registry has the image, with no entry for this platform.',
    next: [look('kubectl get nodes -L kubernetes.io/arch', 'Shows the CPU type of each node.'), look(`docker buildx imagetools inspect ${image}`, 'Lists the CPU types the image was built for.')],
    fixes: [local('docker buildx build --platform linux/amd64,linux/arm64 -t <image> --push .', 'Builds for both common CPU types. This pushes an image but does not touch the cluster.'),
      yaml('spec:\n  nodeSelector:\n    kubernetes.io/arch: amd64', 'If the cluster has both kinds of node, this keeps the pod on nodes that can run it.')],
  })),
  pullRule('network', {
    id: 'image-registry-unreachable', title: 'The node could not reach the registry',
    about: 'DNS, timeout, refused connection or certificate errors during a pull.', docs: [docs.images],
  }, (_ctx, m) => ({
    explanation: /x509|server gave HTTP response/.test(m.text)
      ? 'The node reached a server but could not agree on a secure connection. The registry certificate may be signed by an authority the node does not trust, or the registry only speaks plain HTTP.'
      : 'The pull failed on the network, before the registry could answer about the image. Look at DNS, a firewall or proxy on the node, and the registry host name.',
    reason: 'The message is a network or certificate error, not an answer about the image.',
    next: [look('kubectl get pods -A -o wide --field-selector status.phase=Pending', 'If other images on the same node also fail, the node is the problem rather than this pod.')],
  })),
  {
    id: 'image-name-invalid', title: 'The image name is not valid',
    about: 'InvalidImageName: the name cannot be parsed.', docs: [docs.images],
    check: (ctx) => {
      const c = ctx.pod.containers.find((x) => x.state?.reason?.value === 'InvalidImageName');
      const m = ctx.last((x) => /InvalidImageName|couldn't parse image (reference|name)|Failed to apply default image tag/.test(`${x.reason} ${x.text}`));
      if ((!c && !m) || ctx.hasStarted(c?.name ?? m?.container)) return [];
      return [{
        container: c?.name ?? m?.container,
        explanation: 'Kubernetes could not read the image name, so it never contacted a registry. Look for capital letters in the repository, a space, "https://" at the front, two colons, or a template variable that was left empty.',
        confidence: ['high', 'Kubernetes rejected the name itself.'],
        evidence: [c?.state?.reason?.span, m?.span, c?.image?.span],
        next: [look(`kubectl get pod ${ctx.ref} -o jsonpath='{.spec.containers[*].image}'`, 'Shows the exact name, including stray characters.')],
        fixes: [yaml('containers:\n  - name: <container>\n    image: registry.example.com/team/app:1.0.0', 'The form is host/repository:tag, in lower case and without https://.')],
      }];
    },
  },
  {
    id: 'image-never-pull', title: 'The image is not on the node and pulling is turned off',
    about: 'ErrImageNeverPull: imagePullPolicy is Never.', docs: [docs.images],
    check: (ctx) => {
      const c = ctx.pod.containers.find((x) => x.state?.reason?.value === 'ErrImageNeverPull');
      const m = ctx.last((x) => /ErrImageNeverPull|is not present with pull policy of Never/.test(`${x.reason} ${x.text}`));
      if ((!c && !m) || ctx.hasStarted(c?.name ?? m?.container)) return [];
      return [{
        container: c?.name ?? m?.container,
        explanation: 'imagePullPolicy is Never, so Kubernetes only looks on the node, and the image is not there. This often happens on local clusters when the image was built on the laptop but not loaded into the cluster.',
        confidence: ['high', 'Kubernetes names the pull policy as the reason.'],
        evidence: [c?.state?.reason?.span, m?.span],
        next: [look(`kubectl get pod ${ctx.ref} -o jsonpath='{.spec.containers[*].imagePullPolicy}'`, 'Confirms the policy.')],
        fixes: [yaml('containers:\n  - name: <container>\n    imagePullPolicy: IfNotPresent', 'Lets the node pull the image when it is missing.'), change('kind load docker-image <image>', 'For a local kind cluster only: copies the image onto its nodes.')],
      }];
    },
  },
  {
    id: 'image-pull-secret-missing', title: 'A pull secret named by the pod could not be read',
    about: 'FailedToRetrieveImagePullSecret events.', docs: [docs.privateRegistry],
    check: (ctx) => {
      const m = ctx.last((x) => x.reason === 'FailedToRetrieveImagePullSecret' || /Unable to retrieve some image pull secrets/.test(x.text));
      if (!m || ctx.healthy || ctx.hasStarted()) return [];
      const name = /secrets \(([^)]+)\)/.exec(m.text)?.[1];
      return [{
        explanation: `The pod refers to ${name ? `the pull secret "${name}"` : 'a pull secret'}, but the node could not get it. Kubernetes still tries the pull without a login, which works for public images only.`,
        confidence: ['medium', 'The secret problem is certain. It only stops the pod if the image is private.'],
        evidence: [m.span],
        next: [look(`kubectl get secrets -n ${ctx.ns}`, 'The secret has to be in the same namespace as the pod.')],
        fixes: pullSecret(ctx),
      }];
    },
  },
  {
    id: 'image-pull-no-detail', title: 'The image could not be pulled, but the text does not say why',
    about: 'ErrImagePull or ImagePullBackOff without the registry\'s answer.', docs: [docs.images],
    check: (ctx) => {
      const c = ctx.pod.containers.find((x) => /^(ErrImagePull|ImagePullBackOff)$/.test(x.state?.reason?.value ?? ''));
      const table = /^(Init:)?(ErrImagePull|ImagePullBackOff)$/.test(ctx.pod.tableStatus?.value ?? '') ? ctx.pod.tableStatus : undefined;
      const m = ctx.last((x) => /^Back-off pulling image|^Failed to pull image/.test(x.text) && !ctx.hasStarted(x.container));
      if (!c && !table && !m) return [];
      if (ctx.messages.some((x) => isPull(x) && classify(x.text))) return [];
      return [{
        container: c?.name ?? m?.container, role: 'clue',
        explanation: 'Kubernetes could not pull the image and is waiting before it tries again. The answer from the registry is needed to tell a wrong name from a missing login, a rate limit or a network problem.',
        confidence: ['low', 'The failed pull is certain. Its cause is not in the pasted text.'],
        evidence: [c?.state?.reason?.span ?? table?.span, m?.span],
        next: [ctx.describe('Look for the event that starts with "Failed to pull image".')],
      }];
    },
  },
];
