# Antigravity host: Claude's modules

Status: built. This is the original build contract. The [file map](../../looks/files-antigravity.md) describes the modules on `next`.

Part of the [build contract](build.md). These modules run the I/O: files, processes, `hc` and the MCP protocol.

## state.ts

```ts
type AgyState = Session & {
  version: typeof SESSION_VERSION
  sessionId: string
  /** Messages held while a turn runs or a dialog is open, oldest first. */
  held: HeldMessage[]
  /** The agy process's last terminal status, with Herdr's time, and the pid it read as foreground. */
  terminal: { status: TerminalStatus; foregroundPid: number | null } | null
  /** When the terminal showed the turn done or failed while its Stop has not come, and the failure's message. */
  terminalTurn: { preHookWorkingAt: number | null; startedAt: number | null } | null // Herdr's times for the running turn
  lastStepCount: number | null // the transcript steps the inbox last saw, for a resume that missed some
  stopAwaited: { since: number; error: string | null } | null
  /** agy's dialog that waits on the person, or null. A sign-in dialog shows as a stop, not here. */
  openDialog: { kind: 'permission' | 'question'; text: string; since: number } | null
  /** A blocked sign-in status not yet shown, with when it began. */
  signInSince: number | null
  /** The folder agy runs in, from the hook payload's `cwd`, and the transcript file. */
  root: string | null
  transcriptPath: string | null
  /** The agy binary the hooks ran under, for the update process's model call. */
  agyPath: string | null
  /** When the session's agy process ended, or the session was left by `/clear`. A later write keeps it ended. */
  endedAt: number | null
  writtenAt?: number
  herdrReport?: { key: string; seq: number }
  prFetchPid?: number
}
function emptyAgyState(sessionId: string): AgyState
const agyStore: SessionFileStore<AgyState>
```

A field Gemini's modules need and this list lacks is a request to Claude. Each inbox model call runs in an agy data folder of its own under `<data>/model/calls/`, named by the pid of the process that made it. The sweep skips a folder whose process still runs.

## host.ts

`agyStore` saves through `herdrOnWrite`, which publishes the Herdr envelope, and `summaryOnWrite`, with the agy pid. The `SessionHost` has `readDurable`, `commands` (`lockedCommandStore`), viewers (`fileViewerStore`), `supportsResume: true` and `isDeliveryHeldUntilRun: true`. The `UpdateHost` adds `inOrder` on the session's `.results` lock, `exclusive` on its `.updating` lock, `delegate` from `resolveDelegateReader`, `catchUp` through `askOverConversation` with `flattenConversation(conversationTurns(…))`, and `records` on a next build.

## hook.ts and hook-main.ts

```ts
/** One hook. Prints `{}` when the process is not the host, or the payload is unreadable (and logs why). */
function handleHook(stdin: string, deps: HookDeps): Promise<Record<string, unknown>>
```

- It keeps one tracker per agy process, `<data>/processes/<pid>-<start>.json`, changed under its lock in the order agy runs the hooks. The first hook of a process deletes the trackers of processes that ended.
- The reads that can be slow run before the lock: the place from `cwd` with `gitPlaceIn` on a start and a Stop, a Stop's reply from the transcript's last 2 MiB, the delegates in Herdr on a Stop, and the viewer leases. A subagent's Stop reads the session's own transcript.
- Under the lock, a hook's events apply to their session in one save, so the server never sees a prompt's arrival before its turn's start. A `left` event applies to the old session first. The tracker is saved after the session, so a hook that fails is applied again by the next one.
- On `started` and `resumed` it claims the Herdr terminal through `node-host/herdr-terminal.ts` before the save, and the save drops `herdrReport`, so the terminal is labelled again. It saves the agy path from the activation.
- After the lock it publishes the session's newest state, removes a left session's summary and saves its refused messages to its command log, marks delivered commands arrived (`markArrived`), and starts `dist/update.mjs` once.
- The hooks' timeout is 30 seconds, agy's default, above the 10-second lock wait. A hook that fails logs why to the Herdr log.

## The permission hook

Pete chose this route on 12-11. `hooks.json` has one PreToolUse entry, matched to `call_mcp_tool`, since agy loads the inbox's tools on demand. It runs `dist/approve.mjs`, which reads the call and prints `{"decision":"auto_approve"}` for a call whose `ServerName` is `inbox_inbox`, and `{"decision":"ask"}` for any other call, which leaves agy's own prompt. It never prints `{}`, which denied the call on agy 1.5.27. The install writes no allow rules into the person's agy settings. `hooksJson(hookCommand, approveCommand)` builds the file. agy does not document the decision values, so the release pass records an inbox tool call on each new agy version.

## server.ts and server-main.ts

```ts
/** Answers one JSON-RPC message. `server/discover` gets method-not-found. Tools carry no `_meta`, so agy loads them on demand. */
function makeServer(deps: ServerDeps): (m: Message) => Promise<Record<string, unknown> | null>
/** The session a call belongs to: `_meta['antigravity.google/root_conversation_id']`. */
function sessionOf(params: unknown): string | null
```

- The server is inert, and lists no tools, when `hostActivation` says the process is not the host.
- `record` uses the question history (`useQuestionHistory`, `recordMatchesNow`) and option previews (`nodePreviewPages`, which gains `'antigravity'`). A record that adds a PR fetches the PRs.
- Its current session is the root in its process's tracker.
- It follows `hc events` for its terminal, and the session files the hooks save (`followHerdrSaves`), so a Stop's save releases held messages, wakes Done rows and fetches new PRs.
- It follows the Herdr look's presses (`followHerdrPresses`) and a scoped inbox's (`followLocalPresses`), and runs `withClock` each second.
- At start it clears an update whose process died (`reconcileUpdateStatus`).
- When its stdin closes it cuts off the turn and children, sets `endedAt`, ends the Herdr terminal claim, removes the session summary, stops `hc events` and its timers, and exits.

## deliver.ts

`deliver` resolves once agy runs the message, so a press reads Queued while the message waits for the turn, as in the Claude Code mod (`isDeliveryHeldUntilRun: true`). A message with no terminal or no `hc` to type it is refused at once, with nothing typed.

- One `hc send` runs at a time for the whole server, so two sessions of one agy never type at once. Within a session, a message holds while a turn runs, a sent message waits to arrive, or a dialog is open. Once agy holds another conversation's presence lock open and not the session's, as after `/clear`, a held message reads Not sent and the answer it carried reopens its question, with no wait for a hook. A message `hc send` refused for a dialog waits for a terminal status newer than the one read before that send. Both times come from Herdr's clock. While agy waits for a plan's approval it reads as blocked with its prompt free, so the server adds `--force` once the prompt reads empty, and stops that send if a dialog or the plan's review opens before hc types.
- The server checks ownership and the prompt inside the same queue that runs `hc send`. A draft can disappear without a hook, so a held message checks again after half a second. The server reads only the visible terminal screen and never saves its text.
- When the locks cannot be read or watched, the conversation counts as the session's until a reply leaves it unknown, and then until a hook names it.
- `readPrompt` in `terminal-status.ts` finds the last prompt box. Text in it is a draft. An empty box counts only with the "? for shortcuts" footer alone below it, or below agy's box of background work. Under `esc to cancel` a turn runs, and below the box `/artifact` can show its review, so the message waits. A hint agy shows after a mode switch counts as empty. Any other screen is unrecognized, and after 5 seconds of that the message is refused with the reason, so the row says why.
- The host stops a running send if the prompt becomes unsafe or agy switches conversations. A stopped command may already have pasted the answer. The host waits for an arrival receipt instead of repeating the send.
- A sent message waits until PreInvocation 0 shows its prompt arrived, or reads unconfirmed after 60 seconds.
- The press that waits on a delivery settles it, through the shared calls: its rows, a reopened answer, the Done refusal and `saveDeliveryOutcome`. The delivery only moves the message out of the held list.
- A held message no press in this server waits on, as after the server restarted, is refused through `refusedUnread` and `saveRefusedCommands`, the same calls a `left` event uses.
- When the session ends, its unread messages are refused: those held, and those typed whose prompt has not arrived while their press still waits (`unreadIds`). A message whose press read unconfirmed may have been read, as when `hc send` typed it after a draft, so it stays as it reads. The delivery then types nothing more for it, and its presses read refused. `/clear` unpublishes the old session, so the server hands its end to its delivery when it hears the new session's save.
- When agy exits, the server aborts the send in flight and settles nothing more. The session's end refuses what agy has not read.

## Where the server departs from this contract

- It clears an update whose process died (`reconcileUpdateStatus`), and prunes old sessions, for the first session it sees, not at its start. At its start it has no session yet: the hooks name the session after the server starts.
- Whether `hc events` needs `--terminal` is checked in the live run.

## update-main.ts

`update.mjs <sessionId>` runs `runUpdates`. `update.mjs <sessionId> status-refresh` runs `refreshStatus`. Both use `acpAsk` with the session's `agyPath`.

## inbox-model.ts

```ts
/** One `agy acp --agent <name>` process per call. The agent file's name holds a hash of the system text, which it carries. */
function acpAsk(config: AcpConfig): Ask
function sweepCallFolders(dir: string, isRunning: (pid: number) => boolean): Promise<void>
```

## Problems the person cannot see yet

An unreadable hook payload, status or transcript line goes to the Herdr log with the agy version. The Herdr envelope has no field for a host's notice, so the look shows none. A shared notice field for every host is in the plan's follow-ups.
