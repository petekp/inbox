# Antigravity host: Gemini's modules

Status: built. This is the original build contract. The [file map](../../looks/files-antigravity.md) describes the modules on `next`.

Part of the [build contract](build.md). Every module here is pure, or takes its I/O as arguments, and is tested on recorded agy 1.5.28 payloads.

## activation.ts

```ts
type ActivationFacts = {
  agyPid: number
  /** The agy process's argv, or null when `ps` could not read it. */
  args: readonly string[] | null
  terminal: string | null
  foregroundPid: number | null
  /** Whether the Herdr look is installed, from `herdrModNow` in `core/remote/herdr-install.ts`. */
  hasHerdrLook: boolean
}
type Activation =
  | { isHost: true; terminal: string; process: string; agyPath: string | null }
  | { isHost: false; why: string }
/** Pure. Interactive agy, in a Herdr terminal with the look installed, as that terminal's foreground program. */
function activation(f: ActivationFacts): Activation
/**
 * Decides once per agy process (pid and start time) and saves the decision under `dir`, by an atomic rename.
 * Prunes decisions of processes that no longer run. Saves no decision when `hc get` failed to run, exited non-zero, or
 * reported no foreground pid.
 */
function hostActivation(io: {
  run: Run; hc: readonly string[]; agyPid: number; env: Env; dir: string; isRunning(pid: number): boolean
}): Promise<Activation>
```

`ps` runs with `LC_ALL=C TZ=UTC`, as `node-host/lock.ts` does. Reading argv stops at `--`, skips the value after a global flag that takes one, and reads `-p` as print mode only as a flag, never inside another flag's value, such as the prompt `-i` takes. The subcommand is the first word after the global flags, so `agy --disable-telemetry acp` is not interactive. Decisions live in `<data>/activation/`, apart from the trackers.

## hook-events.ts

```ts
/** The events the host reads. The permission hook for the inbox's tools also runs at PreToolUse, as its own program. */
const HOOK_EVENTS: readonly HookEventName[]
/** Reads every field the host uses, `cwd`, `transcriptPath` and `initialNumSteps` included. */
function parseHook(stdin: string): HookEvent | { kind: 'unreadable'; why: string }
/** What a hook prints. An unknown top-level key voids the whole output, so it holds only `injectSteps`. */
function injectedSteps(texts: readonly string[]): { injectSteps?: … }
/** Where one agy process stands, saved between hooks in `<data>/processes/`. */
type Tracker = { root: string | null; running: { prompt: string } | null }
const NO_TRACKER: Tracker
/**
 * Pure. The turn events one hook gives, and the tracker after it. `isTurnRunning` is the session's own reading, and
 * `isStartedByAgy` says that nobody typed the turn's prompt.
 */
function turnEvents(t: Tracker, e: HookEvent, turn: { isTurnRunning: boolean; isStartedByAgy: boolean }): { tracker: Tracker; events: TurnEvent[] }
```

`TurnEvent` changes from the skeleton:

- `started`, `resumed` and `prompt` carry `cwd` and `transcriptPath`.
- `resumed` comes only from PreInvocation 0 with `initialNumSteps` above 1 on a root the tracker has not seen.
- A root change gives `left` for the old root, in place of `cleared`, then `started` or `resumed` for the new one.
- `dialog-asked`, for `ask_question`'s PreToolUse, read only in Antigravity.app: `{ kind; session; toolCall }`.
- `dialog-answered`, for `ask_question`'s PostToolUse: `{ kind; session; toolCall; result: string; error: string | null }`.
- `child-activity` carries `fullyIdle` from a subagent's Stop, so a paused subagent reads apart from an ended one.
- Every root Stop gives `turn-end`, also while a background command or a subagent runs on.
- A PreInvocation 0 of a turn agy starts itself gives `continuation` and `turn-start`, with no `prompt`.

## session.ts

Every function takes an `AgyState` from `state.ts` and returns one.

```ts
type Applied = {
  state: AgyState
  /** Notes print only on SessionStart and PreInvocation, the hooks whose injectSteps agy reads. */
  notes: string[]
  sentBy: SentBy | null
  /** Whether the hook starts `update.mjs`: `needsUpdate` holds, or `claimedStatusRefresh` claimed a mid-turn refresh. */
  update: 'none' | 'exchange' | 'status-refresh'
}
/** `reply` is the turn's reply from the transcript, which only `turn-end` reads. `isOpen` is whether the person can see the inbox, and `tab` names the tab they see. */
function applyTurnEvent(s: AgyState, e: TurnEvent, at: { now: number; isOpen: boolean; reply: string; tab?: ScreenTab | null }): Applied
/** Saves one terminal status of the agy process, and applies it: the turn's end, the open dialog and a sign-in stop. */
function withTerminalStatus(s: AgyState, status: TerminalStatus, at: { now: number; agyPid: number; foregroundPid: number | null }): AgyState
/** Ends a turn whose Stop has been overdue for STOP_GRACE_MS, and shows a sign-in stop once it has lasted SIGN_IN_SETTLE_MS. The server calls it each second. */
function withClock(s: AgyState, now: number): AgyState
/** Whether a turn's end needs the transcript. The hook reads it only then. */
function needsReply(e: TurnEvent): boolean
```

What `applyTurnEvent` covers, through the shared calls:

- A typed prompt (`messageTyped`), and a resumed or unseen conversation marked behind only when `isUnseen` holds or steps were missed. `startContext` gets `'resume'` for a session it has seen.
- Tool activity for agy's tools: `run_command`, `edit_file` and `write_file` (`edited <path>`), `invoke_subagent`, `call_mcp_tool` and the always-loaded `mcp_<plugin>_<server>_<tool>` names. It skips the inbox's own tools under either name.
- PR links and URLs in command output (`noteCommandOutput`), `herdr agent` commands (`delegatesRan`), and the task list from `update_steps`.
- Subagents through `childStarted`, `childWorked`, `childEnded` and `childrenCutOff`.
- The stop from Stop's `terminationReason` and `error`. An error stop is `api-error`, which Resume answers.
- A late Stop for a turn the server ended applies its reply and error, and marks the ledger behind.
- `dialog-asked` saves the first question as the open dialog, until its answer, the turn's end or the next prompt.
- `dialog-answered` through `noteAnsweredDialog`, with its `answers` record keyed by question text. agy's result holds one `A<n>: <answer>` line per question, after a `Duration:` line when the call asked more than one. `A<n>: User Skipped` is no answer, so that question stays open.
- `left`: the running turn and children are cut off, unread messages (held, or typed with no prompt arrived) fail through the shared press calls, the open dialog clears and `endedAt` is set. The ledger stays.

What `withTerminalStatus` covers:

- It saves the agy process's last status, with Herdr's own time, on `AgyState`. It applies only statuses whose foreground pid is the agy pid. When `hc get` gave no pid, the last known one stands.
- A turn's start reconciles against a status already saved, so an `idle`, `done` or `error` that reached the server before PreInvocation still ends the turn. Times compare with Herdr's times, never the hook's clock.
- An `error` status keeps its message for the stop.
- Permission titles drop agy's leading `Approve `, so the shared `Allow …?` title reads once.
- A sign-in stop it set clears when the status leaves `blocked` sign-in. A stop from the model call does not.

Before a session exists, at agy's launch, the folder-trust and sign-in dialogs show only in Herdr's own terminal status.

## terminal-status.ts

The skeleton's `readTerminalStatus`, `readHcGet`, `readStatusEvent`, `shownDialog` and `turnEndSign`. `error` keeps `msg`.

## transcript.ts

```ts
/** One step of `transcript_full.jsonl`. `content` is "" on a step with only tool calls. */
type TranscriptStep = {
  index: number; source: string; type: string; status: string; content: string; error: string | null
  toolCalls: { name: string; args: Record<string, unknown> }[]
}
/** A line it cannot read is skipped and counted. With `isTail`, the first line, which a tail read cut, is skipped uncounted. */
function readTranscript(text: string, opts?: { isTail?: boolean }): { steps: TranscriptStep[]; unreadable: number }
/** The last turn's reply: the PLANNER_RESPONSE contents after the last USER_INPUT, skipping ERROR steps, joined. Empty after Esc. */
function lastReply(steps: readonly TranscriptStep[]): string
/** The turns `flattenConversation` in `core/domain/conversation.ts` reads for a catch-up. */
function conversationTurns(steps: readonly TranscriptStep[]): Turn[]
```

`conversationTurns` gives each prompt without agy's `<USER_REQUEST>` wrapper and metadata, each reply, each tool call as an activity line, `ask_question` outcomes, permission denials and agy's own `SYSTEM` messages (`agy: <content>`). It skips `SYSTEM_SDK` steps, which hold the inbox's own injected notes.
