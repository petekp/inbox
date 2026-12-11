# Antigravity host: build contract

Status: building. This page fixes the module interfaces and who builds each one. Two models build the host. Claude leads and builds the host shell. Gemini 4 Neon XHigh, through agy, builds the pure modules. Each reviews the other's changes before they merge into `agy-host`.

## Who owns what

Nobody edits a file the other owns. A change one model needs in the other's file goes to the owner as a request.

| Module | Owner | What it does |
| --- | --- | --- |
| `antigravity/src/activation.ts` | Gemini | Decides once per agy process whether it runs the host. |
| `antigravity/src/hook-events.ts` | Gemini | Reads a hook payload and turns it into turn events. |
| `antigravity/src/session.ts` | Gemini | Applies turn events and terminal statuses to a session, through the shared `session-turns` calls. |
| `antigravity/src/terminal-status.ts` | Gemini | Reads Herdr's terminal status, and what it means for the turn and the open dialog. |
| `antigravity/src/transcript.ts` (new) | Gemini | Reads `transcript_full.jsonl`: the turn's reply and the conversation text for a catch-up. |
| `antigravity/src/state.ts` (moved out of `session.ts`) | Claude | `AgyState`, its store and its upgrade. |
| `antigravity/src/texts.ts` | Claude | The `Host` names and tool names. |
| `antigravity/src/deliver.ts` | Claude | Sends press messages with `hc send` and holds them while a turn runs or a dialog is open. |
| `antigravity/src/inbox-model.ts` | Claude | The inbox model call through `agy acp` and the custom agent file. |
| `antigravity/src/host.ts` (new) | Claude | The store with its Herdr report, and the `SessionHost` the presses and updates use. |
| `antigravity/src/hook-main.ts` (new) | Claude | The hook process. |
| `antigravity/src/server.ts`, `server-main.ts` (new) | Claude | The MCP server process: tools, `hc events`, presses, timers, exit. |
| `antigravity/src/update-main.ts` (new) | Claude | The detached update process. |
| `antigravity/src/hooks-registration.ts`, `antigravity/build.ts`, `antigravity/plugin/`, the installer | Claude | The plugin folder and its install. |
| Shared modules, `scripts/`, `docs/looks.md`, `core/domain/clients-antigravity.ts`, `evals/` | Claude | Registration and checks. |

Tests follow their module's owner. Gemini's tests run on recorded, path-scrubbed agy payloads in `antigravity/tests/fixtures/`.

## Processes

agy starts the plugin's hooks and its MCP server as children of the agy process. Every agy process starts them, so each one first checks activation.

- The hook process, `dist/hook.mjs`, runs once per hook. It reads the payload, checks activation, advances the process's tracker, applies the turn events to the session, prints the notes and starts the update process at a turn's end.
- The server process, `dist/server.mjs`, lives as long as agy. It serves `record`, `close` and `order_prs`, follows `hc events` for its terminal, applies the Herdr look's presses, releases held messages, ends overdue turns and ends the session when its stdin closes.
- The update process, `dist/update.mjs <sessionId>`, runs detached. It runs the shared `runUpdates` with the `agy acp` model call.

A session is one root conversation. Its id is agy's `rootConversationId`. A subagent's conversation belongs to its root's session.

## Gemini's modules

### activation.ts

```ts
type ActivationFacts = { agyPid: number; command: string | null; terminal: string | null; foregroundPid: number | null }
type Activation = { isHost: true; terminal: string } | { isHost: false; why: string }
/** Pure. Interactive agy, in a Herdr terminal, as that terminal's foreground program. */
function activation(f: ActivationFacts): Activation
/** Decides once per agy process (pid and start time) and saves the decision under `dir`. Prunes decisions of processes that no longer run. */
function hostActivation(io: { run: Run; hc: string; agyPid: number; env: Env; dir: string; isRunning(pid: number): boolean }): Promise<Activation>
```

### hook-events.ts

```ts
/** SessionStart, PreInvocation, PostToolUse and Stop. PreToolUse is registered only for the permission hook route, and never reaches parseHook. */
const HOOK_EVENTS: readonly HookEventName[]
function parseHook(stdin: string): HookEvent | { kind: 'unreadable'; why: string }
/** What a hook prints. An unknown top-level key voids the whole output, so it holds only `injectSteps`. */
function injectedSteps(texts: readonly string[]): { injectSteps?: … }
/** Where one agy process stands, saved between hooks by the hook process. */
type Tracker = { root: string | null; running: { prompt: string } | null; paused: { prompt: string } | null }
const NO_TRACKER: Tracker
/** Pure. The turn events one hook gives, and the tracker after it. */
function turnEvents(t: Tracker, e: HookEvent): { tracker: Tracker; events: TurnEvent[] }
```

`TurnEvent` keeps the skeleton's kinds and adds one: `{ kind: 'dialog-answered'; session; toolCall; answer: string }` for `ask_question`'s PostToolUse, so the dialog's outcome reaches the session.

### session.ts

Pure. Every function takes an `AgyState` from `state.ts` and returns one.

```ts
type Applied = { state: AgyState; notes: string[]; sentBy: SentBy | null }
/** `reply` is the turn's reply from the transcript, which only `turn-end` reads. `isOpen` is whether the person can see the inbox. */
function applyTurnEvent(s: AgyState, e: TurnEvent, at: { now: number; isOpen: boolean; reply: string }): Applied
/** Applies one terminal status: the turn's end (Esc, a denial, a lost Stop), the open dialog, a dialog's outcome and a sign-in stop. */
function withTerminalStatus(s: AgyState, status: TerminalStatus, at: { now: number; agyPid: number; foregroundPid: number | null }): AgyState
/** Ends a turn whose Stop has been overdue for STOP_GRACE_MS, and shows a sign-in dialog once it has lasted SIGN_IN_SETTLE_MS. The server calls it each second. */
function withClock(s: AgyState, now: number): AgyState
/** Whether a turn's end needs the transcript. The hook reads it only then. */
function needsReply(e: TurnEvent): boolean
```

`applyTurnEvent` also covers, through the shared calls: a typed prompt (`messageTyped`), tool activity for agy's tools (`run_command`, `invoke_subagent`, `call_mcp_tool` and the always-loaded `mcp_<plugin>_<server>_<tool>` names, skipping the inbox's own), PR links and URLs in command output (`noteCommandOutput`), `herdr agent` commands, the task list from `update_steps`, the stop from Stop's `terminationReason` and `error`, and a resumed or unseen conversation marked behind.

### terminal-status.ts

The skeleton's `readTerminalStatus`, `readHcGet`, `readStatusEvent`, `shownDialog` and `turnEndSign`, unchanged in shape.

### transcript.ts

```ts
/** One step of `transcript_full.jsonl`. `args` values are plain JSON on 1.5.28 and JSON-encoded strings on 1.5.27; both read the same. */
type TranscriptStep = { index: number; source: string; type: string; status: string; content: string; toolCalls: { name: string; args: Record<string, unknown> }[] }
/** Reads the file's text. A line it cannot read is skipped and counted, so the host can show a notice. */
function readTranscript(text: string): { steps: TranscriptStep[]; unreadable: number }
/** The last turn's reply: the PLANNER_RESPONSE contents after the last USER_INPUT, joined. Empty when the turn has none, as after Esc. */
function lastReply(steps: readonly TranscriptStep[]): string
/** The conversation as the catch-up call reads it: each prompt without agy's `<USER_REQUEST>` wrapper and metadata, and each reply. */
function conversationText(steps: readonly TranscriptStep[]): string
```

## Claude's modules

### state.ts

```ts
type AgyState = Session & {
  version: typeof SESSION_VERSION
  sessionId: string
  /** Messages held while a turn runs or a dialog is open, oldest first. */
  held: HeldMessage[]
  /** When the terminal showed the turn done or failed while its Stop has not come. */
  stopAwaitedSince: number | null
  /** agy's dialog that waits on the person, from the terminal status, or null. A sign-in dialog shows as a stop, not here. */
  openDialog: { kind: 'permission' | 'question'; text: string; since: number } | null
  /** A blocked sign-in status not yet shown, with when it began. */
  signInSince: number | null
  /** The inbox model's conversations not yet deleted from the person's agy data folder. */
  modelConversations: ModelConversation[]
  /** The folder agy runs in, from the hook payload's `cwd`. */
  root: string | null
  /** The transcript file, from the hook payload. */
  transcriptPath: string | null
}
function emptyAgyState(sessionId: string): AgyState
const agyStore: SessionFileStore<AgyState>
```

A field Gemini's modules need and this list lacks is a request to Claude.

### The process tracker

The hook process keeps one file per agy process under `<data>/processes/<pid>-<start>.json`: the activation decision and the `Tracker`. Hooks of one process change it under its lock, in the order agy runs them.

### hook-main.ts

```ts
/** One hook. Prints `{}` when the process is not the host, or the payload is unreadable (and logs why). */
function handleHook(stdin: string, deps: HookDeps): Promise<Record<string, unknown>>
```

It reads the transcript only when `needsReply` says so, and starts `dist/update.mjs` after a `turn-end`. On `started` and `resumed` it claims the Herdr terminal through `node-host/herdr-terminal.ts`, with the agy pid.

### The permission hook

When the person chose the hook route, `hooks.json` has one PreToolUse entry per inbox tool, each matched to its exact name, `mcp_inbox_inbox_<tool>`. It runs `dist/approve.mjs`, which prints `{"decision":"auto_approve"}` and nothing else. When the person chose the rules route, the installer writes `mcp(inbox_inbox/<tool>)` into `permissions.allow` with their consent, and `hooks.json` has no PreToolUse entry. `hooksJson(command, { approve: string | null })` builds either.

### server.ts

```ts
/** Answers one JSON-RPC message. `server/discover` gets method-not-found. Tools carry `_meta: {"antigravity/alwaysLoad": true}`. */
function makeServer(deps: ServerDeps): (m: Message) => Promise<Record<string, unknown> | null>
/** The session a call belongs to: `_meta['antigravity.google/root_conversation_id']`. */
function sessionOf(params: unknown): string | null
```

The server is inert, and lists no tools, when `hostActivation` says the process is not the host.

### inbox-model.ts

```ts
/** One `agy acp --agent inbox-model` process per call, in a work folder that holds the agent file, which carries the system text. */
function acpAsk(config: AcpConfig): Ask
function sweepConversations(cliDir: string, saved: readonly ModelConversation[]): Promise<void>
```

## How the models work together

1. Claude writes this page. Gemini reviews it and says what it would change. Disagreements go in "Open disagreements" below with both positions.
2. Each model builds its modules on its own branch: Claude on `agy-host`, Gemini on `agy-host-gemini` in its own worktree.
3. Before a change merges into `agy-host`, the other model reviews it, as an engineer who runs multi-host integrations, and tries to refute it. Each finding is fixed, or answered with evidence, or recorded below.
4. `./scripts/check.sh` passes on `agy-host` after each merge.

## Open disagreements

None yet.
