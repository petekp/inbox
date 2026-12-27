# Inbox for Codex

The inbox as a plugin for Codex in the ChatGPT desktop app. It keeps one list
of what waits on you in a conversation: Codex's questions, the tasks only you
can do, the findings Codex recorded, and the PRs of the conversation and your
branch. The list shows in an Inbox tab beside the conversation, and its
buttons send your answer to Codex as your own message.

Inbox saves unsent replies locally for each conversation. After quitting,
open the same row and press Reply to continue. Opening a draft never sends
it to the agent.

## Install

```sh
codex plugin marketplace add petekp/inbox
codex plugin add inbox@inbox
```

Without a `codex` command on your PATH, run the one inside the desktop app:

```sh
/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex
```

Then, in the desktop app:

1. Trust the plugin's hooks. Codex runs a plugin's hooks only after you
   trust them. Since Codex 0.164.0 the trust covers every file in the plugin,
   so an update stops the hooks until you trust them again. Open Settings, then Hooks,
   then Inbox, then Trust all. A hook icon beside the prompt's approval setting may
   also offer Allow all.
   The hooks give Codex the inbox at each prompt, record what it does, and
   update the inbox after each reply.
2. Open the Inbox tab: click the side panel button at the top right of the
   window. On the New tab page it opens, click the Inbox tile, or if there is
   none, open the page's ⋯ menu and choose Inbox.

In the Codex CLI, the inbox opens in a Herdr app terminal. Send
`$inbox:open` alone, or pick it from the list `$` opens. The inbox opens in
a pane to the right of the terminal, or is focused when it is already open,
and Codex makes no model call. Codex shows what happened as the reason it
stopped the prompt. Start the CLI with `codex --no-daemon`: a CLI in Codex's
shared daemon cannot tell which terminal it runs in. The inbox also opens on
its own the first time a session has a question or task for you, unless a
pane in the tab shows it already. Only that first one opens it, so a pane
you close stays closed until you start or resume a session. See [the inbox in the Herdr app](../docs/herdr.md).

To update, run `codex plugin marketplace upgrade`, then
`codex plugin add inbox@inbox`, and start a new chat. On Codex 0.164.0 and
later, trust the plugin's hooks again, as in step 1. Until you do, the hooks do not run, and the
Inbox tab says Codex stopped them.

## What it costs

The plugin runs `codex exec` with your Codex sign-in. It makes separate
calls for rows and Status after a reply. Status can also refresh during long
turns. These calls count toward your plan's usage. See [Cost](../docs/cost.md).

## Needs

- The ChatGPT desktop app on macOS. The hooks and the plugin's server run on
  the Node.js the app ships with, or on `node` from your PATH outside the app.

## Working on it

The source is in `src/`, and the plugin Codex installs is `plugin/`. The
plugin shares the modules in `../core` with the Claude Code mod, and esbuild bundles them into `plugin/dist`. The bundle bot commits the builds on `next`. Pull requests carry source only.

```sh
npm ci           # once
npm run build    # after changing src/ or the shared modules
npm test
```

After a build, reinstall with `codex plugin add inbox@inbox`. Restart Codex
if you changed the loader in `src/server-main.ts` or `../node-host/handler-loader.ts`.

To change the tab or the server while you watch them, run `npm run dev`. On
each save it rebuilds the tab's page and the server's handler, and points the
installed plugin's server at both. An open Inbox tab swaps to the new page
within a few seconds, and the server's next call runs the new handler. The
tab can swap only if its own page came from a build that has this feature.

Codex can keep a plugin's server process running across reinstalls. That
process is a small loader, `src/server-main.ts`, which uses `../node-host/handler-loader.ts` to import the
handler, `dist/server-handler.mjs`, again whenever its file changes. Codex
installs each version in its own folder and deletes the old one on update, so
once the loader's own folder is gone it imports the handler from the newest
version's folder. So a build, a reinstall and an update take effect without
restarting Codex. Codex removes an open tab once the server's tool list
names another address for its page, so every build lists the same address,
and an open tab swaps to the new build's page itself. Codex also drops a tab
whose page comes back under another address than the one it asked for, so
the server answers under the address asked for. Only a change to the loader
itself needs Codex quit and reopened. The tab says when its page and the running handler
come from different builds.

Codex closes the server's input when it quits, and sends no signal. The loader
then stops the companion listener, and the handler stops its watchers on the
Herdr presses and the saved sessions. The process ends once the PR reads and
saves in flight have finished.

`../scripts/check.sh` checks the bundles are current, the types and the
tests. The design and what was measured are in
[docs/plans/codex-plugin.md](../docs/plans/codex-plugin.md).
