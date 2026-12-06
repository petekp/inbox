# Checked against Claude Code 2.1.333 to 2.1.337

Part of [Claude Code mods](../claude-code-mods.md). It checks the 2.1.333 to 2.1.337 changes in issue #1333.

Checked on 2026-12-05 on Claude Code 2.1.333, 2.1.334, 2.1.335 and 2.1.337, each from its own install. Each session ran under `env -i`, with its own `CLAUDE_CONFIG_DIR`, `HOME` and `XDG_STATE_HOME`, and no Herdr variables. A local server stood in for the Messages API, so no model ran. A probe mod loaded with `--plugin-dir` logged every event it heard, with an id for its module instance. Interactive sessions ran in tmux, with `permissions.defaultMode` set to `default`.

## Session start and end

- SessionStart reaches the mod once per start in every run seen. A terminal start, a `claude -p` run and an SDK run (stream-json in, `CLAUDE_CODE_ENTRYPOINT=claude-desktop`) each raised `classic.SessionStart` with `startup` once and `session.start` once, on every version above. A hot reload raised `session.start` alone, in a new module instance. [CL#2-1-334] says a plugin that finishes loading after the session started "can now hear it twice"; no run here loaded late.
- A second SessionStart changes nothing. `classic.SessionStart` with `startup` returns early unless the session's folder changed (`hooks/mod/mod-load.ts:sessionMoved`), and with `resume` loads only a different conversation (`conversationSwitched`). The test "a SessionStart heard a second time …" in `tests/hooks-startup.test.ts` sends both again and sees no store write, command, toast or pane.
- `/tui` restarts the process in place. On 2.1.337, `/tui classic` raised `session.end` with `other`. The same process then ran again with `--resume <id>`, and a new module instance heard `classic.SessionStart` with `resume`, then `session.start`. The inbox treats `other` as an exit, which is right: the new module starts with no exit mark and publishes again.
- `unload` ends the session's publishing and keeps its state. `/plugin disable` raised `session.end` with `unload`. The inbox treats it as an end that is not an exit: it clears the Herdr labels and removes the session file, the registry entry and the presses folder. It keeps the saved conversation, so `/plugin enable` loads it again. Enabling raised `session.start` in a new module instance, which turns the inbox on. The test "when the plugin is turned off …" in `tests/hooks-herdr-exit.test.ts` covers it.

## Rows and prompts

- `/compact` raised `classic.SessionStart` with `compact`. Its `<command-name>` row reached door `command`, and its output reached door `compaction`. `readCommandRow` in `hooks/mod/claude.ts` never read `<local-command-stdout>`, so the inbox loses nothing.
- `/clear` raised `session.load`, then `session.end` with `clear`, then `classic.SessionStart` with `clear`. The inbox hooks no `*` or `session.*` event, so `session.load` and `session.state` reach none of its hooks.
- A plugin's own prompt sent with `$.prompt.submit({ asUser: true })` reached `session.append` on door `prompt` with origin `{ kind: 'plugin', name, asUser: true }`. The plugin's own `prompt.submit` hook did not hear it. This is the shape `hooks/mod/mod-prompts.ts` reads, so presses are classified as before.

## Headless runs

- The evals' two flag sets (`evals/claude-model.ts` and `CLAUDE_FLAGS` in `evals/agent.ts`) exited 0 with `is_error: false` on 2.1.333 and 2.1.337. Both pass `--tools` and `--allowedTools` as one value each. The exit-1 change in [CL#2-1-337] applies only when auto mode could not check an action, and `--tools ''` leaves no action to check.
- The stream-json reader in `evals/agent-cli.ts` parses each line and keeps a line by its `type`, so a `keep_alive` line is skipped.
- The mod stays off in `-p` and SDK runs that the desktop app did not start, so it has no per-reply work to finish there.

## Not checked here

- The Claude app's bundled engines (2.1.334 in app 18.19841.1, 2.1.335 in app 18.35363.0): `/inbox` registering, presses during a running hook, and a fresh install's first Code session. These need the app's UI, in the inbox-ui VM.
- A plugin that loads after the session started, the case that makes SessionStart arrive twice. The harness test covers what the inbox does then.
