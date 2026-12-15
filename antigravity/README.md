# Inbox for Antigravity

This plugin brings the inbox to the Antigravity CLI, `agy`. agy has no
inbox view of its own, so the inbox shows in a pane of the Herdr app, beside
the terminal agy runs in. Its buttons send your answer to agy as your own message.

## Install

You need:

- agy 1.5.28 or later. The inbox was last checked live with agy 1.5.30.
- The Herdr app.
- Git, Node.js and npm.

Build the plugin from a clone and install it:

```sh
git clone https://github.com/petekp/inbox
cd inbox
npm ci --ignore-scripts
npm --prefix antigravity run build
node antigravity/plugin/dist/install.mjs --home "$HOME"
```

The install writes two folders:

- The plugin, in `~/.gemini/config/plugins/inbox`. agy loads every plugin
  under `~/.gemini/config/plugins`, and `agy plugin list` shows this one as
  `inbox`.
- The inbox's Herdr mod, in `~/.config/herdr-app/mods/inbox`, or under
  `$HERDR_APP_HOME` when you set it. The install says when it finds no Herdr
  app settings folder. Install Herdr, then run the last command again.

The install skips the mod in two cases, and says why: you answered Don't
install when another host asked, or you removed the mod after an earlier
install. agy shows the inbox only in the mod, so add `--herdr-mod` to the
last command to install it anyway.

The plugin's hooks and its MCP server run with the Node that ran the install.
After you switch to another Node, run the last command again.

The install changes no agy setting. The plugin answers agy's permission
prompt for its own tools, `record`, `close` and `order_prs`, so they run
without asking you. Other tools ask as before.

## Open the inbox

1. Start a new agy session in a Herdr app terminal. agy loads plugins when
   it starts, so a session that started before the install runs without the
   inbox.
2. agy has no `/inbox`, so split a pane for the inbox:

   ```sh
   herdr-app do pane.split '{"direction":"right","pane":"<pane id>","mod":"inbox","props":{"beside":"<terminal id>"}}'
   ```

   Take the pane and terminal ids from agy's row in `herdr-app ls`. An inbox
   pane that is already open in the same tab works too. It shows the inbox
   of the terminal you focused last in its tab.

The inbox stays off for an agy that:

- runs outside a Herdr app terminal,
- runs one prompt with `-p`, or runs a command such as `agy plugin`,
- is not the terminal's foreground program,
- or starts while the Herdr mod is missing.

Each agy session saves whether the inbox runs in it, and why, in
`~/.gemini/antigravity-cli/plugin_data/inbox/activation/`. The next agy
start deletes the files of sessions that ended.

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
for the Status tab. They run on Claude Sonnet 5.5 through `agy acp`, with
your agy sign-in. [docs/cost.md](../docs/cost.md) gives the token counts
measured in Claude Code.
