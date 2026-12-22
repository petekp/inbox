# Admin policy that can stop the mod

Part of [Claude Code mods](../claude-code-mods.md).

Terms:
- **Managed settings**: settings an organization delivers "as a file, through MDM, or from the claude.ai admin console". Users can't override them. [A]
- **The guard**: the built-in mod `sec-default@builtin`. "`/plugin` and the debug log list it as `cc-plugin-sec-default`." Its options are keyed `cc-plugin-sec-default@builtin` in `pluginConfigs`. It runs ahead of user mods and limits what they may change. [A#know-what-happens-by-default; A#set-options-on-the-built-in-guard]
- **Tier**: where a mod runs in the order. `e.tier` is one of `prepend|user|append|builtin`. "Every mod a person installs is `user`". [A#enforce-a-policy-with-a-mod-of-your-own]

## When the guard loads

- Only when "The machine has managed settings" or "The user is signed in to Claude Code with a Team or Enterprise plan". Users on an API key, Bedrock, Agent Platform or Foundry get it only with managed settings. [A#know-what-happens-by-default]
- Where the guard loads, it keeps a user's mod from changing "what your managed hooks receive or decide, the system prompt, your managed `CLAUDE.md` and other managed instructions, what any mod reads as settings, or the tools and descriptions of your managed MCP servers." "Everything else is allowed." [A#know-what-happens-by-default]
- Where the guard loads, a user's mod can't approve a call that a `deny` rule refuses, "whichever settings file holds the rule", and a managed `PreToolUse` block is final. "Neither applies to a mod's own `$.fs` and `$.process` calls." [A#know-what-happens-by-default]
- A user mod can still override `ask` rules and non-managed `PreToolUse` blocks. "In auto mode, a call the mod approves runs without a classifier check." [A#know-what-happens-by-default]
- "The guard fails closed: if the guard can't read managed settings, it refuses every user's mod at load. If it can't check the deny rules for a call that a user's mod approved, it refuses the call." [A#set-options-on-the-built-in-guard]

## What the guard skips

The guard's source and live checks of which user-mod hooks it skips, and what that means for the inbox, are in [What the guard skips](guard-skips.md).

## Managed MCP settings and the inbox's tools

`$.tool.register` serves a mod's tools as an `http` MCP server on `127.0.0.1`, named after the plugin. Live, 2026-12-13, Claude Code 2.1.337 and 2.1.346, under `env -i` with a stand-in for the Messages API, a probe mod and `--managed-settings`. The probe read `$.tool.list()` after registering. On 2.1.333, the oldest engine the inbox supports, the list held the probe's tool with no managed settings and left it out under the deny rule.

| Managed setting | `$.tool.register` | Tool reaches the model |
|---|---|---|
| none, or an unrelated key | answers `{ tool }` | yes |
| `allowedMcpServers: [{ serverUrl: "*" }]` | refused: `allowedMcpServers (managed): plugins outside policy may not add tools` | no |
| `allowedMcpServers: [{ serverName: "<plugin>" }]` | refused, same reason | no |
| `deniedMcpServers: [{ serverName: "<plugin>" }]` | answers `{ tool }` | no, and `$.tool.list()` leaves it out |
| `permissions.deny: ["mcp__<plugin>"]` | answers `{ tool }` | no, and `$.tool.list()` leaves it out |
| `disableLocalMcpServers: true` | answers `{ tool }` | yes |

- The guard refuses any user-tier registration while managed `allowedMcpServers` is an array, whatever it lists. Naming the plugin there does not admit it.
- `disableLocalMcpServers` governs only `stdio` servers, so it leaves registered tools alone. Its schema says it is read only from an administrator's managed settings, so the row above shows only that the flag changes nothing here.
- The desktop app's "Allow local MCP servers" (`isLocalDevMcpEnabled`). In app 18.35363.2's source, turning it off on a third-party deployment passes `allowedMcpServers: [{ serverUrl: "*" }]` and `allowManagedMcpServersOnly: true` to Code sessions. On a first-party organization that source passes nothing for it. Claude Code's own organization sign-in turns it into `disableLocalMcpServers`. App 19.9903.1's source does the same [read in the app's bundle, 2026-12-13]. In that app's pane, a managed deny rule `mcp__inbox` shows the red banner.
- The inbox sets `toolsRefused`, which shows the pane's red banner, when a registration is refused or when `$.tool.list()` lacks a registered tool. It reads the list again at each prompt (`hooks/mod/mod-tools.ts`).

## Policies that stop or limit user mods

| Setting (managed) | Effect | Source |
|---|---|---|
| `allowManagedModsOnly` (guard option) | "No mod a user brings runs its hooks": installed plugins, `--plugin-dir`, mods Claude writes. The org's own mods and built-ins still run. Users' settings hooks, plugins' `hooks/hooks.json`, status lines and `/goal` keep working. | [A#stop-user-installed-mods-from-loading] |
| `allowManagedHooksOnly` | "Only your organization's mods and the mods built into Claude Code load". It "also blocks hooks in users' own settings files". | [A#choose-how-much-to-allow] |
| `disableAllHooks` (managed) | The widest. "stops the mods in every installed plugin, yours included", all settings hooks including managed `PreToolUse`, status lines and `/goal`. Built-in mods keep running. | [A#choose-how-much-to-allow] |
| `disableSideloadFlags` | Rejects `--plugin-dir`, `--plugin-url`, `--agents`, `--mcp-config`, and mods Claude writes. `--plugin-dir` exits with "`--plugin-dir is disabled by your organization's managed settings (disableSideloadFlags)`". Also blocks `CLAUDE_CODE_PLUGIN_DIRS` [SETR#disablesideloadflags]. | [A#choose-how-much-to-allow] |
| `allowModsToOverrideDenyRules` (guard option) | Unset: "Deny rules take precedence over users' mods". | [A#set-options-on-the-built-in-guard] |
| `strictKnownMarketplaces` and other plugin controls | Cover mods. | [A#know-which-controls-still-apply] |
| Network policy | Refuses `$.http.fetch` when web fetching is off or "nonessential network traffic is turned off for the session". It "doesn't cover a program the mod starts with `$.process.run`". | [A#know-which-controls-still-apply] |

- Set the guard option this way: `"pluginConfigs": { "cc-plugin-sec-default@builtin": { "options": { "allowManagedModsOnly": true } } }`. Options are read only under that key in managed settings. `prependPlugins` also accepts `sec-default@builtin`; `pluginConfigs` doesn't. "Where the guard doesn't load, neither option applies." [A#set-options-on-the-built-in-guard]
- `allowManagedModsOnly` is read from managed settings only. Users can't undo it. File or MDM delivery works on Bedrock, Agent Platform and Foundry. Console delivery has its own "Platform availability". [A#stop-user-installed-mods-from-loading]
- The Claude desktop app 6.28899.6 does not turn the option on by itself. Engine 2.1.328 lets an app that embeds Claude Code switch it on [CL#2-1-328]. The app copies `allowManagedModsOnly` and `forceHotReloadPrompt` from an admin's device or organization policy into the guard's options for the sessions it starts, and nothing else sets them. Its settings for third-party deployments set `allowManagedHooksOnly` and limits on MCP servers, not this option. [read in the app's bundle, 2026-11-26] Whether the engine keeps an option that reaches it this way was not checked.
- None of these settings affect built-in mods. [A#choose-how-much-to-allow]
- `--safe-mode` turns off installed mods, the org's included. Settings hooks are not deprecated. Managed `PreToolUse` hooks run before any mod, and again on a rewritten call. Other `PreToolUse` hooks "run after the last mod", so a mod that answers a call keeps them from running. [A#know-which-controls-still-apply]
- What a user can load: no controls → any marketplace, `--plugin-dir`, or a mod Claude writes. A marketplace allowlist → allowed marketplaces plus `--plugin-dir`; a mod Claude writes only if `skills-dir` is allowed. Allowlist plus `disableSideloadFlags` → allowed marketplaces only. [A#decide-whether-to-leave-mods-on]

## What counts as the organization's mod

- All three must hold: managed `enabledPlugins` sets it `true`; managed settings name the marketplace as "a directory on the user's machine, by absolute path" (`extraKnownMarketplaces` with source `directory`); the marketplace lists the plugin "by a relative path, so Claude Code loads it in place". [A#install-your-organizations-mods]
- Device management must copy that directory to the same path on every machine. "Managed settings you deliver from the claude.ai admin console can carry the keys, but they can't put the directory on a machine." [A#install-your-organizations-mods]
- "A plugin that Claude Code copies into its cache counts as a user's, even when managed `enabledPlugins` enables it. That covers every plugin from a GitHub, git, URL, or npm source." `prependPlugins` and `appendPlugins` skip it. Its debug line contains `is enabled by managed settings, but`. [A#apply-your-plugin-controls-to-mods]
  - So the inbox, installed from GitHub, is always a user's mod, even when an org enables it on claude.ai. [A#stop-user-installed-mods-from-loading]
- Order: a mod in `prependPlugins` "sees every event before any user's mod and every result after. It can change the event, refuse it, or skip the users' mods." A mod in `appendPlugins` "sees only the events those mods pass on". Setting `prependPlugins` replaces the default list, so it must name `sec-default@builtin`. Repositories can't set either key. A user's own list "neither adds nor removes the built-in guard" and works only with no managed settings and no Team or Enterprise sign-in. [A#install-your-organizations-mods]
- Debug lines that show the tier: `hooks module X loaded` with `tier prepend` means the org's; `tier user` plus `…not an enabled managed plugin with a hooks module; skipped` means not. [A#install-your-organizations-mods]

## Policy mods

- Before each mod loads, a mod in `prependPlugins` gets the `claude plugin validate` list in the `plugin.register` event and "can read that list and refuse the mod". `e.uses.calls` lists calls as `namespace.method`. Returning `{ refuse }` blocks the load. [A#enforce-a-policy-with-a-mod-of-your-own]
- A hook named after a method, such as `fs.write`, sees "every `$.fs.write` call" from other mods. Returning `{ deny }` blocks one call. `next.origin.plugin` names the caller. [A#enforce-a-policy-with-a-mod-of-your-own]
- A `plugin.register` hook that "throws or exceeds its time limit" is skipped, so the check fails open. A `.catch()` handler makes it fail closed. [A#refuse-mods-when-your-check-fails]

## How a refusal shows

- "A user whose mod was refused or didn't load finds the reason in their debug log." [A]
- The refusal comes after a `loaded` line: "An earlier line says that mod's hooks module `loaded`, so look for the refusal." Example: `refused by cc-plugin-sec-default: mods are limited to your organization's by policy (allowManagedModsOnly)`. [A#allow-only-your-organizations-mods]
- A refusal reaches the transcript only "in a session that hot-reloads a plugin directory". [A#enforce-a-policy-with-a-mod-of-your-own]
- Inference: the person sees only a missing band. The inbox can't report its own absence.
