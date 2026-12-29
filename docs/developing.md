# Developing the inbox

Read [AGENTS.md](../AGENTS.md) first. [Who owns each rule](looks.md#who-owns-each-rule)
points to the code behind each behavior.

## Where to make a change

- If a row button is missing everywhere, check the [shared action plan](../core/view/action-plan.ts).
- If only one client draws it incorrectly, check [intentional differences](looks.md#differences-on-purpose)
  before editing its renderer. Claude Code and Claude desktop share [the pane](../hooks/pane/).
  The Antigravity desktop pane uses the Codex tab.
- If the button appears but pressing it fails, trace the [press](looks/owners-presses.md)
  to the [host that runs it](adding-a-host.md#what-a-host-supplies).

## Try a client

Run the mod from a clone:

```sh
claude --plugin-dir /path/to/inbox
```

The session reloads the mod when you change one of its files.

The Codex plugin shares the rules in `core/` with the mod. To try a change
to either in Codex, rebuild its bundles:

```sh
npm --prefix codex ci         # once
npm --prefix codex run build
```

[codex/README.md](../codex/README.md) covers trying a build in Codex.

The omp extension in `omp/` shares the rules in `core/` too. It runs on Bun,
and omp installs it from a bundle, so to try a change to `omp/src` or the
shared modules in omp, rebuild the bundle:

```sh
bun install --cwd omp --frozen-lockfile --ignore-scripts   # once
npm --prefix omp run build
```

Bun's bundler writes different output in different Bun versions. So the build
runs the Bun version that `omp/package.json` pins, whichever Bun starts it, and
the install above puts that Bun in `omp/node_modules`. The pin covers macOS on
Apple silicon only. On another platform, add the matching `@oven/bun-*` package
at the same version to the `devDependencies` in `omp/package.json`, or build
with that Bun version installed.

Try the omp bundle in a [separate test environment](test-session-environment.md).
Use a fresh home and state folder, and pass only the variables the check needs.

```sh
env -i HOME=/path/to/empty/home XDG_STATE_HOME=/path/to/empty/state PATH="$PATH" TERM="$TERM" omp -e "$PWD/omp/dist/host.js"
```

## Antigravity

The Antigravity host draws the Codex tab's page in the Antigravity app's side
pane, and publishes `agy` sessions to the Herdr pane.
Its [release checks](plans/antigravity-host.md#before-the-host-ships) are still open.

```sh
npm ci --ignore-scripts --no-audit --no-fund
bun install --cwd antigravity --frozen-lockfile --ignore-scripts
npm --prefix antigravity run build
```

Root `npm ci` provides `esbuild`, and Preact for the shared MCP App tab. `bun install` provides the tools for the
host's types and tests.

This builds the plugin into `antigravity/plugin/dist`, with a copy of the Herdr mod in `herdr/mods/inbox`.
[antigravity/README.md](../antigravity/README.md) says how to install it.

## Developer tools

- [Inbox UI Studio](../tools/inbox-ui-studio/README.md#run-it) compares the same
  demo across clients. After setup, run `npm run inbox-ui-studio` from the
  repository root and open the printed file URL.
- The [video guide](../tools/videos/README.md#running) covers recording demos,
  checking timelines and rendering cuts with Remotion.

## Built bundles

An install runs no build, so `next` and `main` commit the built bundles: `codex/plugin/dist`,
`omp/dist`, `herdr/mods/inbox` and `antigravity/plugin/dist`. A pull request carries source only. Its CI fails when its
commits change a bundle, and still fails when a bundle does not build. After each push to
`next`, `.github/workflows/bundles.yml` rebuilds the bundles and commits any change to `next`
as "Rebuild bundles for <short sha>". A release fast-forwards `main` to `next`, and CI on `main`
fails when a committed bundle does not match its sources.

`./scripts/bundles.sh build` builds the tracked bundles in your working tree, so you can try it.
Leave those changes out of your commits: stage files by name, and run
`./scripts/bundles.sh restore` to put the bundles back to your branch's copies.
`./scripts/merge-next.sh` takes next's bundles when it merges, and `check.sh` fails when your
branch's commits change one.

## Checks

`./scripts/check.sh` runs Prettier, a file-size check, `claude plugin validate`, a type check and
the tests, and builds the Codex, omp, Herdr and Antigravity bundles. The type check needs the
types Claude Code writes to `.claude-plugin/types/` the first time it loads
the mod. It takes Prettier, TypeScript and esbuild from the root `package.json`, so install
those once:

```sh
npm ci --ignore-scripts
```

[CI](../.github/workflows/checks.yml) runs a subset on pull requests and pushes
to `next` and `main`. The local checks also cover Antigravity types and tests,
the root and Herdr types, Exact types when set up, the Herdr runtime and
a short fuzz run. [Checks](checks.md) lists the dependencies and coverage.
Run `./scripts/check.sh` before asking for a merge. A new check that
needs neither sign-in nor the Herdr app goes in both.

## Performance benchmarks

Run `node scripts/benchmark.mjs` to measure committed `HEAD`. Install the root development
dependencies first. The full set uses Node, Bun and the Claude CLI. Run
`node scripts/benchmark.mjs --help` for case names. The benchmarks use synthetic data
and make no model calls.

Compare with the commit where your branch diverged from `next` on the same idle Mac.

```sh
node scripts/benchmark.mjs --base "$(git merge-base HEAD origin/next)"
node scripts/benchmark.mjs --base HEAD~1 --only core --only codex-turn --samples 12 --json
```

Use only trusted revisions. The runner extracts and executes their code in temporary
folders. It ignores uncommitted edits. The same driver runs both versions in alternating
order and checks that the measured results match.

Each case starts six fresh processes per revision by default. The table shows the
median of their warm median times in milliseconds. It also reports each process's
peak memory footprint on macOS, including startup and output checks, as a median in MiB.
The JavaScript heap reading follows garbage collection with the last result still in
memory. The Claude runner does not expose it. Use `--json` for runtime versions and
individual samples.

The core and list cases use 100 questions. Codex reads a conversation or its last turn.
Antigravity reads a transcript tail or checks a running turn through its desktop server.
Claude’s plugin runner switches between Finds and Asks in each look. The omp and Herdr
cases build terminal lines and pane blocks with test styles. Exact measures the shared
helper, cache and selection code. To measure display time, use the running client.
