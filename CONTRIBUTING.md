# Contributing to podpaste

Thanks for helping. podpaste is open source under the [MIT licence](LICENSE), and by sending a change you agree that it is published under the same licence.

The most useful contributions are:

- a failure that podpaste gets wrong or misses, reported with a masked sample
- a new rule, or wording from another Kubernetes version or vendor for an existing rule
- fixes to the docs

## What you need

- Node.js 24 and npm
- git

You do not need `kubectl`, Docker or a cluster. No test contacts a cluster or the network.

## Set up

```bash
git clone https://github.com/ragnar-lothbrok/podpaste.git
cd podpaste
npm ci
npm run build
npm test
```

`npm run dev` builds and serves the page at http://localhost:4378 and the docs at http://localhost:4378/docs/. Set `PORT` to use another port.

## Tests

Everything runs with `npm test`, after `npm run build`. Without a build, the tests of the built files and of the page are skipped.

| File | What it checks |
|---|---|
| `test/relate.test.ts` | Which findings explain each other, and the Markdown report, also with text that tries to break out of it |
| `test/package.test.ts` | The npm package: it is packed, unpacked in an empty folder and used from there |
| `test/rules.test.ts` | Every rule against the texts in `test/cases.ts`: each must match, each near miss must not. Also that evidence is quoted exactly and that commands which change the cluster are marked |
| `test/parse.test.ts` | Input formats, old and new layouts, mixed pastes, broken and oversized input |
| `test/mask.test.ts` | What masking hides and what it keeps |
| `test/cli.test.ts` | Options, output and exit codes of the command line tool |
| `test/samples.test.ts` | The expected answers for every file in `samples/`, and that the page offers each sample. Samples are written by `node scripts/samples.ts`, and the page takes its list from `scripts/build.mjs` |
| `test/docs.test.ts` | That the docs match the code: rule list, options, exports and the report schema |
| `test/web.test.ts` | What the warning lights and the tape show, and the titles, descriptions and preview picture of every page |
| `test/page.test.ts` | The built page in real Chrome: every sample, line jumps, the pod summary, masking, pasted markup staying text, the theme switch, text contrast, widths from 360 to 1440, no stored data and no requests |
| `test/built.test.ts` | That the built command line file runs on its own and the built page loads nothing from other sites |

To run one file:

```bash
node --test test/rules.test.ts
```

`npm run check` checks the types. There is no separate lint step.

The page tests use the Chrome that is already on your machine, in headless mode with a throwaway profile. Without Chrome they are skipped, and CI runs them. Set `CHROME_PATH` if yours is in an unusual place. If you change how the page looks, also open it with `npm run dev` at a desktop and a phone width, then run `npm run shots` to retake the pictures.

The diagrams in `docs/diagrams/` are described in `scripts/diagrams.ts`, and `npm run docs` writes both the `.drawio` and the `.svg` files. Change them there and not in draw.io, or the next run overwrites your change.

## Code layout

- `src/engine/` is the engine. `parse.ts` turns text into pods, the files in `rules/` look for problems, `mask.ts` hides private values and `render.ts` writes the text report. It must not use browser or Node.js APIs.
- `src/cli.ts` is the command line tool and `src/web/` is the page. Both only call the engine.
- `scripts/` builds the output and generates the docs and samples.
- `docs/` is the docs site. Its pages are generated: edit the text in `scripts/pages.ts`, then run `npm run docs`.

## Add a rule

1. Add an object to a file in `src/engine/rules/`. A rule has an id, a title, an `about` line, links to the Kubernetes docs, and a `check` function that gets the parsed pod and returns matches.
2. Add an entry with the same id to `test/cases.ts`, with at least one text that must match and one close text that must not. The tests fail if either is missing.
3. Run `npm run docs` to update the rule lists in the README and the docs.

```ts
{
  id: 'my-rule',
  title: 'Plain sentence that says what is wrong',
  about: 'What the rule looks for.',
  docs: [docs.lifecycle],
  check: (ctx) => {
    const m = ctx.last((x) => /exact words from Kubernetes/.test(x.text));
    if (!m || ctx.hasStarted(m.container)) return [];
    return [{
      container: m.container,
      explanation: 'What it means and what usually causes it.',
      confidence: ['high', 'Why this is certain.'],
      evidence: [m.span],
      next: [ctx.describe('What to look for.')],
    }];
  },
}
```

What a good rule does:

- **Matches wording that Kubernetes prints,** not a guess. Say in the pull request where the wording comes from, such as a file in the Kubernetes source or a docs page.
- **Returns the lines that prove it** as evidence. The report quotes them as they are.
- **Is honest about confidence.** Use `high` only when the text names the cause. Use `role: 'clue'` when the match narrows things down without explaining the failure.
- **Ignores problems that are over.** Use `ctx.hasStarted` and `ctx.healthy`, so that a failed pull that later worked is not reported.
- **Suggests safe steps.** Commands in `next` only read. Build fixes with the `yaml` and `change` helpers, which mark them as changing the cluster. Do not suggest deleting anything.
- **Takes names from the input only through `safe()`,** so that pasted text cannot put a shell command into a suggestion.

## Conventions

- TypeScript in strict mode, ES modules, two spaces, single quotes and semicolons. Follow the file you are in.
- Only syntax that Node.js can run without a compile step: no enums, namespaces or parameter properties. The type check enforces this.
- No new runtime dependencies without discussing it first. The engine has one, and the page loads nothing from other sites.
- The page builds its output with `textContent`, never `innerHTML`, because the input is untrusted.
- Regular expressions run on untrusted text. Avoid patterns that can take very long on odd input, and add a case to the "does not hang" tests if in doubt.
- Text for users is plain: short sentences, no jargon where a common word works, no promises the tool cannot keep.
- Commit messages are one short line that says what changed, starting with a capital letter and without a full stop. For example: `Do not suggest tolerating control plane or node problem taints`.

## Propose a change

1. For anything larger than a small fix, open an issue first so we can agree on the approach.
2. Fork the repository and make a branch from `main`.
3. Make the change with its tests. Run `npm run check`, `npm run build` and `npm test`.
4. Open a pull request that says what changed and why. For a rule, include where the wording comes from.

A reviewer checks that:

- the tests pass in CI, and a new rule has a match and a near miss
- answers do not claim more than the text proves
- nothing new contacts the network or changes a cluster without being marked
- the docs are up to date (`npm run docs` changes nothing)
- sample data follows the rule below

## Sample data

Use invented data only, in tests, samples, issues and pull requests.

- Make up pod, image, namespace and host names. `registry.example.com` and names such as `shop/api` are fine.
- Never include real personal data, secrets, tokens, keys, `.env` files, or names of real internal hosts, registries or customers.
- Before you paste real `kubectl` output into an issue, run it through `--share` or "Copy masked report", then read the result yourself. Masking can miss things.

If you find that something private was posted by mistake, say so in the issue so it can be removed, and change the secret: removing it from a page does not make it safe again.

## Security

Some problems could expose someone's data, such as a masking gap with wide effect or a way to make the page run pasted text as code. Please do not post the details of such a problem in a public issue. If the repository's Security tab offers "Report a vulnerability", use that. Otherwise open an issue that only says you have found a security problem, and the maintainer will arrange a private way to share the details.

## Publishing to npm

podpaste is not on npm, and `"private": true` in `package.json` stops anyone from publishing it by accident. The package itself is ready and tested, but nobody has published it yet, so the steps after the second one are untested. Only the owner of the repository should do this.

1. Try the package on your own machine first:

   ```bash
   npm pack
   npm install -g ./podpaste-0.3.0.tgz
   podpaste samples/oom-killed.txt
   ```

2. Remove it again with `npm uninstall -g podpaste`, and delete the `.tgz` file.
3. Check that the name `podpaste` is free on npm, or pick a name with your own scope. Set it in `package.json`.
4. Remove the line `"private": true` from `package.json`.
5. Sign in with `npm login`, then run `npm publish`. It builds the package first, which needs Node.js 24.
6. Replace "It is not on npm" in the README with the install command.
