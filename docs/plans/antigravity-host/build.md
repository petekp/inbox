# Antigravity host: build contract

Status: building. These pages fix the module interfaces and who builds each one. Two models build the host. Claude leads and builds the host shell. Gemini 4 Neon XHigh, through agy, builds the pure modules. Each reviews the other's changes before they merge into `agy-host`.

- [Gemini's modules](build-gemini.md): activation, hook events, session, terminal status and transcript.
- [Claude's modules](build-claude.md): state, host, the three processes, delivery, the model call and the plugin folder.

## Who owns what

Nobody edits a file the other owns. A change one model needs in the other's file goes to the owner as a request.

| Module | Owner | What it does |
| --- | --- | --- |
| `antigravity/src/activation.ts` | Gemini | Decides once per agy process whether it runs the host. |
| `antigravity/src/hook-events.ts` | Gemini | Reads a hook payload and turns it into turn events. |
| `antigravity/src/session.ts` | Gemini | Applies turn events and terminal statuses to a session, through the shared `session-turns` calls. |
| `antigravity/src/terminal-status.ts` | Gemini | Reads Herdr's terminal status, and what it means for the turn and the open dialog. |
| `antigravity/src/transcript.ts` (new) | Gemini | Reads `transcript_full.jsonl`: the turn's reply and the conversation for a catch-up. |
| `antigravity/src/state.ts` (moved out of `session.ts`) | Claude | `AgyState`, its store and its upgrade. |
| `antigravity/src/texts.ts` | Claude | The `Host` names and tool names. |
| `antigravity/src/deliver.ts` | Claude | Sends press messages with `hc send`, one at a time, and holds them while a turn runs or a dialog is open. |
| `antigravity/src/inbox-model.ts` | Claude | The inbox model call through `agy acp` and the custom agent file. |
| `antigravity/src/host.ts` (new) | Claude | The store with its Herdr report and summary, and the `SessionHost` the presses and updates use. |
| `antigravity/src/hook-main.ts` (new) | Claude | The hook process. |
| `antigravity/src/server.ts`, `server-main.ts` (new) | Claude | The MCP server process: tools, `hc events`, presses, timers, exit. |
| `antigravity/src/update-main.ts` (new) | Claude | The detached update process. |
| `antigravity/src/hooks-registration.ts`, `antigravity/build.mjs`, `antigravity/plugin/`, the installer | Claude | The plugin folder and its install. |
| Shared modules, `scripts/`, `docs/looks.md`, `core/domain/clients-antigravity.ts`, `evals/` | Claude | Registration and checks. |

Tests follow their module's owner. Gemini's tests run on recorded, path-scrubbed agy 1.5.28 payloads in `antigravity/tests/fixtures/`. Claude records the fixtures on m2, in the test home, and adds each shape a module needs: full hook payloads with `cwd`, `transcriptPath` and `initialNumSteps`, a whole `invoke_subagent` result, an always-loaded tool's PostToolUse, `update_steps`, an answered, a skipped and a two-question `ask_question`, an error Stop, and transcripts of each.

## Processes

agy starts the plugin's hooks and its MCP server as children of the agy process. Every agy process starts them, so each one first checks activation.

- The hook process, `dist/hook.mjs`, runs once per hook. It reads the payload, checks activation, advances the process's tracker, applies the turn events to the session, prints the notes and starts the update process when the session needs one.
- The server process, `dist/server.mjs`, lives as long as agy. It serves `record`, `close` and `order_prs`, follows `hc events` for its terminal and the session files the hooks save, applies the Herdr look's presses, releases held messages, ends overdue turns and ends the session when its stdin closes.
- The update process, `dist/update.mjs <sessionId> [status-refresh]`, runs detached. It runs the shared `runUpdates`, or `refreshStatus` mid-turn, with the `agy acp` model call.

A session is one root conversation. Its id is agy's `rootConversationId`. A subagent's conversation belongs to its root's session. `/clear` starts a new root conversation in the same agy process, and agy keeps the old one, so the old session ends and keeps its ledger.

## How the models work together

1. Claude writes these pages. Gemini reviews them and says what it would change. Disagreements go in "Open disagreements" below with both positions.
2. Each model builds its modules on its own branch: Claude on `agy-host`, Gemini on `agy-host-gemini` in its own worktree.
3. Before a change merges into `agy-host`, the other model reviews it, as an engineer who runs multi-host integrations, and tries to refute it. Each finding is fixed, or answered with evidence, or recorded below.
4. `./scripts/check.sh` passes on `agy-host` after each merge.

## Open disagreements

None yet.
