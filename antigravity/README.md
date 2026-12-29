# Inbox for Antigravity

This plugin brings the inbox to both the Antigravity desktop app
(`Antigravity.app`) and the Antigravity CLI (`agy`):

- In **Antigravity.app**, the inbox renders natively inside Antigravity's
  side pane (`+` -> **Plugins** -> **Inbox**). No Herdr app is needed.
- In **`agy` CLI**, `agy` has no inbox view of its own, so the inbox shows
  in a pane of the Herdr app beside the terminal `agy` runs in.

In both modes, its buttons send your answer to Antigravity as your own
message.

## Install

You need:

- `agy` 1.5.30 or later, signed in with `agy login` — required in both
  `Antigravity.app` and `agy` CLI because the inbox model updates rows and
  Status through `agy acp`. The inbox was last checked live with `agy`
  1.6.4 and `Antigravity.app` 2.43.1. Its model calls ask for
  `claude-sonnet-5-5`, which `agy models` lists with its effort, as in
  `claude-sonnet-5-5-low`.
- For `agy` CLI only: the Herdr app, opened at least once so its settings
  folder exists.
- Git, and Node.js 22 or later.

After each reply, Inbox makes about two small model calls through your own `agy` sign-in, and they count toward your plan.
[What it costs](#what-it-costs) says more.

Install the plugin from a clone, which holds the built plugin:

```sh
git clone https://github.com/petekp/inbox
cd inbox
node antigravity/plugin/dist/install.mjs --home "$HOME"
```

The install writes up to two folders:

- The plugin, in `~/.gemini/config/plugins/inbox` (loaded by both
  `Antigravity.app` and `agy`). `agy plugin list` should show
  `inbox (enabled)`. If it shows disabled, run `agy plugin enable inbox`.
- For `agy` CLI: the inbox's Herdr mod, in `~/.config/herdr-app/mods/inbox`.
  When you set `HERDR_APP_HOME`, the mod goes under that folder instead,
  which must be an absolute path. If Herdr is not installed, the install
  prints a note and still works natively in `Antigravity.app`; open Herdr
  and run the last command again later if you also want `agy` CLI support.

The install skips the mod in two cases, and says why: you answered Don't
install when another host asked, or you removed the mod after an earlier
install. `agy` CLI shows the inbox only in the mod, so add `--herdr-mod`
to the last command to install it anyway. The install never writes over a
`mods/inbox` that is a link or holds another mod, even with `--herdr-mod`.

The plugin's hooks and its MCP server run with the Node that ran the install.
When a Node version manager removes that Node, they run with a Node 22 or
later from your `PATH`. With none, hooks and inbox tools stop, and
`herdr.log` in the plugin's data folder says why.

The install changes no Antigravity setting. The plugin answers permission
prompts for its own agent tools (`record`, `close`, `order_prs`,
`set_milestones` and `open_inbox`) so they run without asking you. Other tools ask as before.

## Open the inbox

### In Antigravity.app

1. Restart Antigravity after installing so it loads the plugin.
2. Type `/inbox` in a conversation and press Enter twice: once to pick it from
   the list, and once to send it. The agent opens Inbox in the side pane. To
   open it without a model call, click **+** in the side pane header, then
   **Plugins** and **Inbox**.

Inbox also opens there on its own when the agent records the first question
or task of a conversation. If you were in another conversation then, the next
one opens it. Once Inbox has shown, a pane you close stays closed. A question
or task a subagent records does not open it.

Inbox saves unsent replies locally for each conversation. After quitting,
open the same row and press Reply to continue. Opening a draft never sends
it to the agent.

Closing the Inbox tab with its × cancels any unsent reply waiting on Undo or
a running turn, and its row then says that it was not sent. Hiding the side
pane cancels nothing.

### In `agy` CLI (Herdr)

1. Start a new agy session in a Herdr app terminal, and send it a first
   message. agy loads plugins when it starts, so a session that started
   before the install runs without the inbox. The inbox publishes the
   session at its first message.
2. Type `/inbox` and press Enter twice: agy completes it to `/inbox:inbox`,
   then sends it. The inbox opens in a pane to the right of agy's terminal,
   and agy makes no model call. When the pane is already open, it is focused
   instead. When the inbox cannot open, agy shows why as a warning.

The inbox also opens on its own the first time a session has a question or
task for you, unless a pane in the tab shows it already. Only that first
one opens it, so a pane you close stays closed until you start or resume a
session. Herdr's command palette has **Open inbox**
too: press Cmd-Shift-P and type `inbox`. An inbox pane that is already open
in the same tab works as well. It shows the inbox of the terminal you
focused last in its tab.

The inbox stays off for an agy CLI process that:

- runs outside a Herdr app terminal, or in one that also has
  `HERDR_PANE_ID` set, as inside Herdr's terminal multiplexer,
- runs one prompt with `-p`, or runs a command such as `agy plugin`,
- is not the terminal's foreground program,
- or starts while the Herdr mod is missing.

agy can also run its conversations in one shared background server, a
setting that is off by default. The inbox does not support it.

Each process saves whether the inbox runs in it, and why, in its plugin data
folder's `activation/` directory (`~/.gemini/antigravity/plugin_data/inbox/`
for `Antigravity.app`, `~/.gemini/antigravity-cli/plugin_data/inbox/` for
`agy`). When it cannot tell, it saves nothing and writes the reason to
`herdr.log` there.

## Update

In your clone, pull the new version and repeat the install:

```sh
git pull
node antigravity/plugin/dist/install.mjs --home "$HOME"
```

The install also updates the Herdr mod when the new build is newer. A running
`Antigravity.app` or `agy` loads the new build by itself, once no message
waits to be sent. An open Inbox pane changes within a few seconds, and keeps
what you typed.

When the install asks you to quit and reopen Antigravity and each running
`agy`, restart them once. It asks when the update changes the part of the
server that loads the others, and when it replaces 0.10.1 or older. In
`Antigravity.app`, a line at the top of Inbox asks too. Restart before you
install again: the install compares files, so a second one does not ask,
though the old server still runs.

## What it costs

After each reply, the inbox makes two model calls, one for the rows and one
for the Status tab. During a long turn, it can also refresh Status between
replies. Both `Antigravity.app` and `agy` CLI make those calls for Claude
Sonnet 5.5 through `agy acp`, using your `agy login` sign-in.
[docs/cost.md](../docs/cost.md) gives token counts measured in Claude Code
and Codex.
