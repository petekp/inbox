# Inbox for Antigravity

This plugin brings the inbox to the Antigravity CLI, `agy`. agy has no
inbox view of its own, so the inbox shows in a pane of the Herdr app, beside
the terminal agy runs in. Its buttons send your answer to agy as your own
message.

## Install

You need:

- agy 1.5.28 or later, signed in with `agy login`. The inbox was last
  checked live with agy 1.5.30. Its model calls ask for
  `claude-sonnet-5-5`, so `agy models` must list it.
- The Herdr app, opened at least once so its settings folder exists.
- Git, Node.js 22 or later, and npm.

Build the plugin from a clone and install it:

```sh
git clone https://github.com/petekp/inbox
cd inbox
npm ci --ignore-scripts
npm --prefix antigravity run build
node antigravity/plugin/dist/install.mjs --home "$HOME"
```

The install writes two folders:

- The plugin, in `~/.gemini/config/plugins/inbox`. `agy plugin list` should
  show `inbox (enabled)`. If it shows disabled, run `agy plugin enable inbox`.
- The inbox's Herdr mod, in `~/.config/herdr-app/mods/inbox`. When you set
  `HERDR_APP_HOME`, the mod goes under that folder instead, which must be
  an absolute path. The install says when it finds no Herdr settings folder.
  Open the Herdr app, then run the last command again.

The install skips the mod in two cases, and says why: you answered Don't
install when another host asked, or you removed the mod after an earlier
install. agy shows the inbox only in the mod, so add `--herdr-mod` to the
last command to install it anyway. The install never writes over a
`mods/inbox` that is a link or holds another mod, even with `--herdr-mod`.

The plugin's hooks and its MCP server run with the Node that ran the install.
When a Node version manager removes that Node, they run with a Node 22 or
later from your `PATH`. With none, agy's hooks and inbox tools stop, and
`herdr.log` in the plugin's data folder says why.

The install changes no agy setting. The plugin answers agy's permission
prompt for its own tools, `record`, `close` and `order_prs`, so they run
without asking you. Other tools ask as before.

## Open the inbox

1. Start a new agy session in a Herdr app terminal, and send it a first
   message. agy loads plugins when it starts, so a session that started
   before the install runs without the inbox. The inbox publishes the
   session at its first message.
2. Type `/inbox`, pick `/inbox:open` from agy's list, and send it. The
   inbox opens in a pane to the right of agy's terminal, and agy makes no
   model call. When the pane is already open, it is focused instead. When
   the inbox cannot open, agy shows why as a warning.

The inbox also opens on its own the first time a session has a question or
task for you, unless a pane in the tab shows it already. Only that first
one opens it, so a pane you close stays closed until you start or resume a
session. Herdr's command palette has **Open inbox**
too: press Cmd-Shift-P and type `inbox`. An inbox pane that is already open
in the same tab works as well. It shows the inbox of the terminal you
focused last in its tab.

The inbox stays off for an agy that:

- runs outside a Herdr app terminal, or in one that also has
  `HERDR_PANE_ID` set, as inside Herdr's terminal multiplexer,
- runs one prompt with `-p`, or runs a command such as `agy plugin`,
- is not the terminal's foreground program,
- or starts while the Herdr mod is missing.

Each agy process saves whether the inbox runs in it, and why, in
`~/.gemini/antigravity-cli/plugin_data/inbox/activation/`. When it cannot
tell, it saves nothing and writes the reason to `herdr.log` in
`~/.gemini/antigravity-cli/plugin_data/inbox/`.

## Update

In your clone, pull the new version and repeat the build and install:

```sh
git pull
npm ci --ignore-scripts
npm --prefix antigravity run build
node antigravity/plugin/dist/install.mjs --home "$HOME"
```

The install also updates the Herdr mod when the new build is newer. Start
a new agy session to load the update.

## What it costs

After each reply, the inbox makes two model calls, one for the rows and one
for the Status tab. During a long turn, it can also refresh Status between
replies. The calls ask for Claude Sonnet 5.5 through `agy acp`, with your
agy sign-in. [docs/cost.md](../docs/cost.md) gives token counts measured in
Claude Code and Codex.
