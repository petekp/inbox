# Owners: the states of a sent message

Part of [the look map](../looks.md#who-owns-each-rule).

A press that tells the agent something, such as an answer, sends one message. Try again sends a new message with a new delivery id, also when its words are the same. A message is in one state at a time, and only the functions below move it. They are in `core/runtime/message-moves.ts`, except the ones that hold and release a message, which are in `core/runtime/held-sends.ts`. All five looks draw the state of the row's latest message, so a change to a move shows in every look.

| State | `delivery.state` | `sent` record | The row reads | The question it answers | Cancel | Try again |
| --- | --- | --- | --- | --- | --- | --- |
| Held | `held` | none | "Sending: Yes" | closed | yes | no |
| Waiting for the person's next message | `held` with `waitsForMessage` | none | "Not sent until you write: Yes" | closed, and its row stays on the list | yes | no |
| Being sent | `queued`, or `unconfirmed` on a host that sends at once | `attempting` | "Sending: Yes" | closed | no | no |
| Queued | `queued` | `accepted` | "Queued: Yes" | closed | no | no |
| Arrived | `arrived` | none | "✓ Yes" | closed | no | no |
| Not confirmed | `unconfirmed` | `uncertain` | "Not confirmed: Yes" | open | no | yes |
| Not sent | `failed` | none | "Not sent:" and why | open | no | yes |

| Move | Function | When |
| --- | --- | --- |
| New to Held | `core/view/pressed.ts:pressed` | The person presses an answer, or Try again. The row's press before it is kept as `previous`. |
| Held to what the row read before | `core/view/pressed.ts:pressed` | Cancel. After a lost message that is Not confirmed, and the question opens. |
| Held to Being sent | `core/runtime/held-sends.ts:releaseRows` | Its Cancel time ends, or the person types a message. |
| Held to Waiting | `core/runtime/held-waits.ts:withWaitsMarked` | Its Cancel time ends after the person stopped the agent. Codex only. |
| Queued to Waiting | `codex/src/kept.ts:holdKept` | The person stops the agent before a hook gave it the message. Codex only, since the other hosts cannot take a queued message back. |
| Being sent to Queued | `core/runtime/message-moves.ts:withMessageQueued` | The host took the message. |
| Being sent, Queued or Not confirmed to Arrived | `core/runtime/message-moves.ts:withMessageArrived` | The agent got the message. A question that had opened closes with that answer. |
| Being sent or Queued to Not confirmed | `core/runtime/message-moves.ts:withMessageNotConfirmed` for one message, `core/runtime/message-moves.ts:withRowsNotConfirmed` for some rows, `core/runtime/message-moves.ts:withQueueNotConfirmed` for the agent's whole queue | The send ended without an answer, its process quit, or the agent's queue is gone. |
| Being sent or Queued to Not sent | `core/runtime/message-moves.ts:withMessageNotSent` | The host refused the message, or took it back unread. |
| Held to Not sent | `core/runtime/remote-command-state.ts:blockRemoteDeferred`, `antigravity/src/desktop-host.ts:refuseEarlierHeld` | The remote command or the Antigravity server that held it is gone. |
| Not confirmed or Not sent to Held | `core/view/pressed.ts:pressed` | Try again, which is a new message. The lost one keeps its `uncertain` record, so it can still arrive. |

No other move exists. A Not confirmed row an earlier build closed stays closed, since only a move to Not confirmed opens a question.

## Which message arrived

A move names its message by delivery id. Only an arrival can lack one, because Claude Code, omp and Antigravity show the agent's messages as text, and so does Codex for a message from its own queue. `core/runtime/message-moves.ts:withTextArrived` then picks the message:

- The oldest message with the text arrived. A later one with the same text on another row stays Queued until its own arrival.
- When the oldest is Not confirmed and a later one is on the same row, the later one is Try again of the same press. One arrival settles both, since the lost one may never come and nothing would then settle the new one. If the lost one comes first, the row reads Arrived while the new one is still queued.
- A message an early build saved with no id cannot be told from others with its text, so its rows read Not confirmed.

## Which path makes each move

| Path | Terminal and desktop | Codex | omp | Antigravity |
| --- | --- | --- | --- | --- |
| A send ends | `core/runtime/session-presses.ts:recordDelivery` | The same, also from `codex/src/kept.ts:queueKept` | The same | The same |
| The agent's log or a hook shows the message | `hooks/mod/mod-delivery.ts:arrived`, and by id in `hooks/mod/mod-delivery.ts:settleRewrite` | `codex/src/handover.ts:settleHandovers` by id, `codex/src/rollout-arrivals.ts:withRolloutArrivals` and `core/runtime/session-turns.ts:notePrompt` by text | `core/runtime/session-turns.ts:notePrompt` | `core/runtime/session-turns.ts:notePrompt` and `antigravity/src/transcript-arrivals.ts:settleTranscriptArrivals` |
| The message goes beside a typed one | `core/runtime/pressed-before-typed.ts:pressedBeforeRead` | The same, or `codex/src/handover.ts:settleHandovers` | The same | The same |
| The person stops the agent | `hooks/mod/mod-turns.ts:withTurnOver` | `codex/src/kept.ts:holdKept`, or `codex/src/handover.ts:settleHandovers` once a hook gave it | `omp/src/withdrawn-sends.ts:withdrawnSends` | Inbox makes no move, since agy reports nothing of its queue |
| The agent's queue or its process is gone | `hooks/mod/mod-sessions.ts:broughtBack` and `hooks/mod/mod-delivery.ts:withLostSendsUncertain` | `codex/src/rollout-arrivals.ts:withLostQueue` | `core/runtime/session-presses.ts:withQueueLost` | `antigravity/src/unread.ts:refusedUnread` |
| The process that was sending quit | `core/runtime/session-presses.ts:recoverStrandedAttempts` | The same | The same | The same |
