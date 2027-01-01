# Files: shared modules for presses

Part of [the look map](../looks.md#files).

| File | Role |
| --- | --- |
| `core/domain/presses.ts` | Shared module. The press types `RowPress` and `PrActionId`, and `isPrRowId`, which tells whether a row id is a PR row's. |
| `core/domain/press-labels.ts` | Shared module. `actionId` and `pressText`, the action id and label that a press records, and the `capitalized`, `ISSUE_LABEL` and `SHOW_EXPLANATION_LABEL` they use. It imports only types, so importing it loads no other module. |
| `core/domain/last-actions.ts` | Shared module. What a row's saved last action says: whether the row waits on a reply, was handed off or had its fix sent, and whether its press folds the row. Also `upgradeLastActions`, which converts the last actions an earlier build saved. |
| `core/view/press-reducer.ts` | Shared module. The press reducer `applyPress`, the `Effect` type, and the reducers that track a sent press's delivery. Also the done notifications, and whether a press's message is known to have reached the agent. |
| `core/runtime/press-effects.ts` | Shared module. Running a press's local effects and sends through a host's `EffectHost`, a local press's finished result, whether a look could have run a press itself, and the demo press. |
| `core/view/pressed.ts` | Shared module. What each row press does, in `pressed`, and the last action it records, in `recordPress` and `savesLastAction`. Also a local press's pending result, whether a settled row offers Undo or Cancel, and the press that Try again sends after a failed send. |
| `core/domain/press-messages.ts` | Shared module. `messages`, the text each press sends the agent, and the Compare request, which names the comparison page's template and says whether the host's parity record lets it run in the background. |
| `core/runtime/host-press.ts` | Shared module. `press` and `startPress`, which run a press on a host's store, a Herdr press at the time the look pressed it, and `wakeAfterSettle`, which sends what waited for the settle window: held answers and Fixes, then the Done message. |
| `core/runtime/host-press-checks.ts` | Shared module. The PR read-first preflight check (`checkPrFirst`, `withoutCheck`) shared by `host-press.ts`. |
| `core/runtime/held-messages.ts` | Shared module. `dueSends` groups the held messages that are due by the rows that share each. `orderedMessage` joins them into one text, each press's once, in the order pressed. |
| `core/runtime/held-sends.ts` | Shared module. `releaseHeldSends` sends each held press once Cancel ends. `wakeForDone` tells the agent about completed tasks. Both use `sendDeferred` to confirm the saved message and record its delivery. |
| `core/view/message-ends.ts` | Shared module. `messageEndsAt`, when a press's message goes: after `SETTLED_MS`, or later while the person uses the list. `messageWakeAt`, when a look draws again for one, which is never while only a pointer resting on the Status note keeps it. `pressTurnsOf` gives a view the person's use of the list only while it keeps a message, so a pointer move alone changes no view. |
| `core/view/press-words.ts` | Shared module. The words a row says while a press is out (`WORKING_LABELS`) and once it is done (`DONE_LABELS`). |
| `core/view/row-press-applied.ts` | Shared module. `applyRowPress` applies a press on a row, and its Cancel takes the held message back from every row it is on. |
