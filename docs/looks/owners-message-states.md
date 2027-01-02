# Owners: the states of a sent message

Part of [the look map](../looks.md#who-owns-each-rule).

A press that tells the agent something, such as an answer, sends one message. Try again sends a new message with a new delivery id, also when its words are the same. A Merge that was not sent offers Merge alone, which sends a new message for the commit shown (`core/view/pr-press.ts:retryAction`). A message is in one state at a time, and only the functions below move it. They are in `core/runtime/message-moves.ts`, except the ones that hold and release a message, which are in `core/runtime/held-sends.ts` and `core/runtime/held-waits.ts`. All five looks draw the state of the row's latest message, so a change to a move shows in every look.

| State | `delivery.state` | `sent` record | The row reads | The question it answers | Cancel | Try again |
| --- | --- | --- | --- | --- | --- | --- |
| Held | `held` | none | "Sending: Yes" | closed | yes | no |
| Waiting for the person's next message | `held` with `waitsForMessage` | none | "Not sent until you write: Yes" | closed, and its row stays on the list | yes | no |
| Being sent | `queued`, or `unconfirmed` on a host that sends at once | `attempting` | "Sending: Yes" | closed | no | no |
| Queued | `queued` | `accepted` | "Queued: Yes" | closed | no | no |
| Arrived | `arrived` | none | "✓ Yes" | closed | no | no |
| Not confirmed | `unconfirmed` | `uncertain` | "Not confirmed: Yes" | open | no | yes |
| Not sent | `failed` | none | "Not sent:" and why | open | no | yes |

A settled row's label changes with the state, and the longest one is several words longer than the shortest. So the terminal, desktop, omp, the Codex tab and Antigravity's pane put the result beside the title only where every label of that row fits there, and under it otherwise. The row then keeps its form until it leaves. `core/view/settled-state.ts:settledLabels` lists the labels. The Codex tab and Antigravity's pane lay them out unseen in `codex/src/tab-settled-line.tsx:SettledLine`. The other looks measure them.

| Move | Function | When |
| --- | --- | --- |
| New to Held | `core/view/pressed.ts:pressed` | The person presses an answer, Merge, or Try again. The row's press before it is kept as `previous`. |
| Held to what the row read before | `core/view/pressed.ts:pressed` | Cancel. After a lost message that is Not confirmed, and the question opens. |
| Held to Being sent | `core/runtime/held-sends.ts:releaseRows` | Its Cancel time ends, or the person types a message. A PR press goes only after [a read of its PR](#a-held-press-on-a-pr). |
| Held to Waiting | `core/runtime/held-waits.ts:withWaitsMarked` | Its Cancel time ends after the person stopped the agent. Codex only. |
| Being sent or Queued to Waiting | `core/runtime/message-moves.ts:withMessageWaiting` | The person stops the agent, and the message is certain not to have reached it. The record goes, and each row it carried waits with its own words. |
| Waiting to Held | `core/runtime/held-waits.ts:withWaitsEnded` | The person types a message in Claude Code or omp. The answer goes beside that message, or as its own after a message typed into a running turn. Codex releases it as it gives that message its notes. |
| Being sent to Queued | `core/runtime/message-moves.ts:withMessageQueued` | The host took the message. |
| Being sent, Queued or Not confirmed to Arrived | `core/runtime/message-moves.ts:withMessageArrived` | The agent got the message. A question that had opened closes with that answer. For a message the agent read beside a newer typed one, `core/runtime/message-moves.ts:withMessageReadBeside` also keeps its answers out of the next prompt's list of closed questions. |
| Being sent or Queued to Not confirmed | `core/runtime/message-moves.ts:withMessageNotConfirmed` for one message, `core/runtime/message-moves.ts:withRowsNotConfirmed` for some rows, `core/runtime/message-moves.ts:withQueueNotConfirmed` for the agent's whole queue | The send ended without an answer, its process quit, or the agent's queue is gone. |
| Being sent or Queued to Not sent | `core/runtime/message-moves.ts:withMessageNotSent` | The host refused the message, or took it back unread. |
| Not confirmed to Arrived, by telling the agent | `core/runtime/message-moves.ts:withLostAnswersTold` | The person types a message while a question whose answer is Not confirmed is open. The question closes with that answer, and the note beside the message lists it. Not in Codex. |
| Held to Not sent | `core/runtime/remote-command-state.ts:blockRemoteDeferred`, `antigravity/src/desktop-host.ts:refuseEarlierHeld`, `core/runtime/held-sends.ts:refusedHeld` | The remote command or the Antigravity server that held it is gone, the host refuses the message as its wait ends, or [a held press on a PR](#a-held-press-on-a-pr) no longer applies. |
| Held or Queued to gone | `codex/src/kept.ts:dropReplaced`, `codex/src/kept.ts:withEarlierJoined` | The person answers the row again before the agent read the first answer. The first joins the later one, or gives way to it. Codex only. |
| Not confirmed or Not sent to Held | `core/view/pressed.ts:pressed` | Try again, which is a new message. The lost one keeps its `uncertain` record, so it can still arrive. |

No other move exists. A Not confirmed row an earlier build closed stays closed, since only a move to Not confirmed opens a question.

## A row with several presses

A row keeps the latest press of each of its actions, and each press ends on its own. A later press on the row neither ends nor hides the work of an earlier one. The newest is the row's last action, and the others are in its `earlierPresses` (`core/domain/kept-presses.ts:pressesToKeep`). A session saved before that field loads as it is, and an earlier build ignores the field.

`core/view/row-presses.ts:rowPresses` reads which buttons are out and which say "again" from every press. A button stays out until its own press ends:

| Press | What ends it |
| --- | --- |
| Explain, Discuss | The agent's reply to that message, or the end of the turn that read it |
| Compare | The question recorded again with its page, or `COMPARE_LIMIT_MS` |
| Resolve conflicts, Fix, Address, Draft reply, Address all, Merge | The end of the turn that read the message, then a fetch of the PR after that turn. With no fetch, `PR_READ_WAIT_MS` (60 seconds) after the turn ended |
| An open, a copy, Re-run, a read of the PR | Its result. A result that never comes counts for `PRESS_TIMEOUT_MS` (60 seconds) |
| Any message | A refusal, or a delivery that nothing confirms. Its button can then be pressed again |

A press waits for the turn that reads its message, and `core/runtime/message-moves.ts:withMessageArrived` sets which one that is. When two presses go out before the agent reads either, the turn that answers the first does not end the second.

A message the host refused, or an open that failed, stays until the next message on the row. The next open replaces only a failed open. A Done, a Dismiss, an answer and a typed reply are never kept behind a later press. The sends of an answer to one point have their own list, `earlierSends`. A row's presses go when the inbox forgets the row.

A row shows one status, and a second when an open or a copy was pressed while a message on the row was not sent. The first of these is the row's status (`core/view/feedback.ts:feedbackOf`):

1. The newest press, when it is an open, a copy or a re-run that runs, failed or has just finished.
2. A message that was refused.
3. The newest press while its own work goes on.
4. Once the newest is over, an earlier message that is Not confirmed, then an earlier press still at work, then the newest.

An open sends the agent nothing, so it takes only the place under the buttons. The message that was not sent keeps its words after the title, or on its own line there, and keeps Try again (`core/view/feedback.ts:statusPlaces`). Its button does not read "again", since the agent never got it. An open that fails, or does not go out, leaves the message in place too. The next press that is not an open or a copy takes both away. A closed row shows only the message. A row that was answered meanwhile, and still offers Undo, says that its open failed (`core/view/feedback.ts:feedbackIn`). The web and iPhone apps draw the message on its own line under the title, in an open row and a closed one (`exact/not-sent.contract`). A place with one line, such as a PR block or a Status line, reads both, the message first (`core/view/feedback.ts:besideNotSent`).

On All and a coordinator's page, Herdr runs an open itself, and its result has no turn or fetch to end it (`herdr/src/scoped-open-here.ts`). One that Herdr stopped before it began ends as failed after 5 seconds, and one with no result after 15 seconds. Either gives its button back, and a result that comes later replaces the failure. A failed open also goes once a later open on the same row works, on any page.

Cancel and Undo bring back the presses the row kept (`core/domain/kept-presses.ts:lastOfKept`).

A Done message leaves out a task the person replied on after Done, since the reply is their latest word (`core/view/press-reducer.ts:isDoneNoticeDue`). A reply that was refused or may be lost does not count (`core/domain/closed-answers.ts:isReplyLostSince`). The Done message then goes, and where the reply was typed, the row stays with why it was not sent, its text and Discard. When the reply reads Not confirmed but is still in the agent's queue, Done goes after it, because Inbox cannot tell a lost reply from a late one.

## A held press on a PR

A PR can change while its message is held. As the hold ends, `core/runtime/held-sends.ts:releaseRows` reads the PR through the host's `refreshPrs`, and `core/view/held-pr-press.ts:heldPrRefusal` says whether the press still applies. When it does not, or the PR or its comments could not be read, nothing is sent. The row reads Not sent with the reason, such as "PR #12 has new commits since you pressed.", and its button can be pressed again. A Merge's row in Asks stays to say so until the agent's next turn ends, also when the PR is no longer ready to merge (`core/view/pr-asks-settled.ts`). The merges of an order name each PR by its address, so an order in which two or more PRs have none is not sent. A PR that merged or closed settles its block instead, and the press goes with it.

On the PRs tab and the Status page, only Merge is held. `core/view/pr-tab.ts:prBlockActions` draws its Cancel last in the PR's block, so no other button moves. On the Status page's PR line, which has one button, Cancel takes Merge's place, and a click within `PRESS_GUARD_MS` of the press does not count as Cancel (`core/view/ui-controller-reply.ts:press`).

| Press | It goes only while |
| --- | --- |
| Merge | The PR's head commit is the one the message names, and the PR reads ready to merge |
| Resolve conflicts | The PR still has conflicts |
| Address, Address all | A comment the press covers still waits on the person |
| Fix | The check still fails |
| Ask again | The PR still waits for a review |
| Discuss, Draft reply, Rank again | Always, with no read |

Address all records its press on the PR's row and on each comment's row. `core/view/held-pr-press.ts:pressesIn` finds the rows that hold one press, so they are sent or refused together, once.

A press that would replace the message held on a PR row sends that message first, as a press on a question or task does (`core/runtime/host-press.ts:startPress`). When that message cannot go, the new press sends nothing either, and the row says why. An open or a copy leaves it held. A Dismiss takes it back with the PR, and the Dismiss's Undo brings back both. A hook runs in a process of its own, so in Codex and Antigravity it reads the PR with `core/runtime/hook-pr-read.ts:hookPrRead`, which gives each command 5 seconds.

## After the person stops the agent

The person answered once, so an answer the agent did not read goes with their next typed message, and they press nothing again. Which move does that depends on what the host tells Inbox:

- Claude Code says that it took a queued message out, and omp puts it back in its editor. Codex keeps the message in Inbox until a hook gives it, and runs no hook at a stop, so its server reads the chat's log every 3 seconds while a turn runs or a message is kept (`codex/src/server-host.ts:watchTurn`). Outside a Herdr terminal and with the chat's Inbox tab closed, it reads the log of each chat that shows a running turn every 30 seconds (`node-host/running-chats.ts:followRunningChats`). In these three the answer waits, with Cancel.
- When Claude Code, omp or Antigravity does not say whether the agent read the answer, it reads Not confirmed and its question is open. The next typed message tells the agent the answer and closes the question. An answer the agent did read is told twice, in a note that says the item is closed.
- Codex does not tell a Not confirmed answer again, because the person can have deleted that message from Codex's own queue. It keeps Try again.

An answer that waited is always older than the typed message that carries it, whatever the host knows of either time (`core/runtime/pressed-before-typed.ts:givePressedBefore`). The note says that the message is newer. When the person typed another message after the answer, such as "stop" before Escape, the agent can have read that one first. The answer then also has the line that it was pressed before the last message they typed. Codex hears a message typed into a running turn only as the agent reads it, so it goes by that time. A Not confirmed answer has the same line where the next message tells it.

Try again shows on an answer until one of these carries it. Four limits remain:

- A question with points closes once the agent has an OK for every point, whichever messages carried them, while the press that made them all OK is the row's latest. `core/view/pressed-points.ts:withPointsSettled` checks it after a message arrives, is lost or is refused, and after Cancel.
- Only an answer that settles its question is told beside the next message: one picked from its options, or an OK for all its points. A typed reply that is Not confirmed keeps Try again.
- A Done notice, Explain or Discuss that a stop took back reads Not sent.
- When the person changed the text omp put back in its editor, the row reads Not sent, since their next message holds that text.
- When the person answered a row twice and the stop took back both messages, the later one waits. The earlier one reads Not sent, and what it answered is open again. Codex joins the two instead.

## Which message arrived

A move names its message by delivery id. Only an arrival can lack one, because Claude Code, omp and Antigravity show the agent's messages as text, and so does Codex for a message from its own queue. What a Codex hook gives as a turn ends is shown to the person, so it has no id either. `codex/src/handover.ts:settleHandovers` finds it by its words, in a row of that turn's log written after the hook gave it. `core/runtime/message-moves.ts:withTextArrived` then picks the message:

- The oldest message with the text arrived. A later one with the same text on another row stays Queued until its own arrival.
- When the oldest is Not confirmed and a later one is on the same row, the later one is Try again of the same press. One on another row of the same PR is too, since Address all sends Address's text when one comment is left. One arrival settles both, since the lost one may never come and nothing would then settle the new one. If the lost one comes first, the row reads Arrived while the new one is still queued.
- An arrival also settles a message that already reads Not confirmed, and after a restart of Claude Code.
- Two rows with the very same question and answer have the same text, so the oldest is taken to arrive first.
- A message an early build saved with no id cannot be told from others with its text, so its rows read Not confirmed.

## Which path makes each move

| Path | Terminal and desktop | Codex | omp | Antigravity |
| --- | --- | --- | --- | --- |
| A send ends | `core/runtime/session-presses.ts:recordDelivery` | The same, also from `codex/src/kept.ts:queueKept` | The same | The same |
| The agent's log or a hook shows the message | `hooks/mod/mod-delivery.ts:arrived`, and by id in `hooks/mod/mod-delivery.ts:settleRewrite` | `codex/src/handover.ts:settleHandovers` by id, or by its words in the turn a hook gave it to beside a prompt or at the turn's end, `codex/src/rollout-arrivals.ts:withRolloutArrivals` and `core/runtime/session-turns.ts:notePrompt` by text | `core/runtime/session-turns.ts:notePrompt` | `core/runtime/session-turns.ts:notePrompt` and `antigravity/src/transcript-arrivals.ts:settleTranscriptArrivals` |
| The message goes beside a typed one | `core/runtime/pressed-before-typed.ts:pressedBeforeRead` | The same, or `codex/src/handover.ts:settleHandovers` | The same | The same |
| The person stops the agent | `hooks/mod/mod-host.ts:deliver` for a message Claude Code took out, `hooks/mod/mod-turns.ts:withTurnOver` for one it had taken | `codex/src/kept.ts:holdKept`, or `codex/src/handover.ts:settleHandovers` once a hook gave it | `omp/src/withdrawn-sends.ts:withdrawnSends` | Inbox makes no move, since agy reports nothing of its queue |
| The agent's queue or its process is gone | `hooks/mod/mod-sessions.ts:broughtBack` and `hooks/mod/mod-delivery.ts:withLostSendsUncertain` | `codex/src/rollout-arrivals.ts:withLostQueue` | `core/runtime/session-presses.ts:withQueueLost` | `antigravity/src/unread.ts:refusedUnread` |
| The person's next typed message carries it | `hooks/mod/mod-prompts.ts:notePrompt` | `codex/src/handover.ts:nextToGive` | `omp/src/host-turns.ts:arrive` | `core/runtime/session-turns.ts:recordPrompt`, as in the terminal and omp for an answer that is Not confirmed |
| The process that was sending quit | `core/runtime/session-presses.ts:recoverStrandedAttempts` | The same | The same | The same |
