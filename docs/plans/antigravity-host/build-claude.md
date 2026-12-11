# Antigravity host: Claude's modules

Status: building. The top page, [build.md](build.md), says who owns each module.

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

A field Gemini's modules need and this list lacks is a request to Claude. The inbox model's conversations not yet deleted live in one file for all sessions, `<data>/model-conversations.json`, under its lock. The sweep skips a conversation whose `agy acp` process still runs.

## host.ts

`agyStore` saves through `herdrOnWrite`, which publishes the Herdr envelope, and `summaryOnWrite`, with the agy pid. The `SessionHost` has `readDurable`, `commands` (`lockedCommandStore`), viewers (`fileViewerStore`), `supportsResume: true` and `isDeliveryHeldUntilRun: true`. The `UpdateHost` adds `inOrder` on the session's `.results` lock, `exclusive` on its `.updating` lock, `delegate` from `delegateReader`, `catchUp` through `askOverConversation` with `flattenConversation(conversationTurns(…))`, and `records` on a next build.

## hook-main.ts

```ts
/** One hook. Prints `{}` when the process is not the host, or the payload is unreadable (and logs why). */
function handleHook(stdin: string, deps: HookDeps): Promise<Record<string, unknown>>
```

- It keeps one tracker per agy process, `<data>/processes/<pid>-<start>.json`, changed under its lock in the order agy runs the hooks.
- It reads whether the inbox is open from the viewer leases, and on a prompt it marks delivered remote commands arrived (`markArrived`).
- It sets the session's place from `cwd` with `gitPlaceIn`.
- It reads the transcript's tail only when `needsReply` says so.
- It starts `dist/update.mjs` as `Applied.update` says.
- On `started` and `resumed` it claims the Herdr terminal through `node-host/herdr-terminal.ts`, with the agy pid. On `left` it removes the old session's summary.
- The hooks' timeout is 30 seconds, agy's default, above the 10-second lock wait.

## The permission hook

Pete chose this route on 12-11. `hooks.json` has one PreToolUse entry per inbox tool, each matched to its exact name, `mcp_inbox_inbox_<tool>`. It runs `dist/approve.mjs`, which prints `{"decision":"auto_approve"}` and nothing else. It never prints `{}`, which denies the call. The install writes no allow rules into the person's agy settings. `hooksJson(hookCommand, approveCommand)` builds the file. agy does not document the decision values, so the release pass records an inbox tool call on each new agy version.

## server.ts and server-main.ts

```ts
/** Answers one JSON-RPC message. `server/discover` gets method-not-found. Tools carry `_meta: {"antigravity/alwaysLoad": true}`. */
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

`deliver` resolves once agy runs the message, so a press reads Queued while the message waits for the turn, as in the Claude Code mod (`isDeliveryHeldUntilRun: true`). A send that cannot start, such as no `hc` or no terminal, throws from `prepare`, so the press is refused before a sent record is saved. A send that fails later marks its row failed through the shared calls below. A Herdr press then reads applied in `lastPress`, and its row shows the failure, as in the mod.

One send runs at a time, for the whole process. A message sent waits as pending until PreInvocation 0 shows its turn started, or the send fails. A message holds while a turn runs, a send is pending or a dialog is open. A send that fails later goes through the shared calls: `reopenOnFailure`, the Done refusal for every row it carried, and `saveDeliveryOutcome` in the command log.

## update-main.ts

`update.mjs <sessionId>` runs `runUpdates`. `update.mjs <sessionId> status-refresh` runs `refreshStatus`. Both use `acpAsk` with the session's `agyPath`.

## inbox-model.ts

```ts
/** One `agy acp --agent <name>` process per call. The agent file's name holds a hash of the system text, which it carries. */
function acpAsk(config: AcpConfig): Ask
function sweepConversations(cliDir: string, saved: readonly ModelConversation[]): Promise<ModelConversation[]>
```

## Problems the person cannot see yet

An unreadable hook payload, status or transcript line goes to the Herdr log with the agy version. The Herdr envelope has no field for a host's notice, so the look shows none. A shared notice field for every host is in the plan's follow-ups.
