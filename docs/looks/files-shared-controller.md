# Files: the shared UI controller

Part of [the look map](../looks.md#files).

The UI controller decides how a look's tabs, cursor, fields and presses change. It is pure: it does no IO and sets no timers. A host builds the view, sends each event to `reduceUi`, runs the commands it returns and wakes it at `nextWakeAt`. No look calls it yet. `docs/plans/ui-controller.md` says how each look moves onto it.

| File | Role |
| --- | --- |
| `core/view/ui-controller.ts` | Shared module. `reduceUi` takes a look's state, the view, an event and the time, and returns the new state, the commands the host runs and when to wake it. `restoredUi` is the state to go on from after a reload. The `demo` event sets aside what the person typed in the real inbox while the sample shows, and `withoutDemo` gives it. `rowErrorOf` and `noticeOf` give a refused press's text while it shows, and `keptUiStates` picks the other sessions' states a host keeps. |
| `core/view/ui-controller-types.ts` | Shared module. The controller's state, events and commands, `LookConfig` for the differences on purpose it reads, and `freshUi`. |
| `core/view/ui-controller-tabs.ts` | Shared module. The tab a look shows: the move an open makes, following rows that arrive while the shown tab is empty, holding them while the list is in use, and the records of new and closed rows for the title tint. |
| `core/view/choice-field.ts` | Shared module. Closes the field on a choice once the page draws the choice no more, and keeps its draft. |
| `core/view/ui-controller-selection.ts` | Shared module. Each row tab's cursor: the row it is on, how it moves when its row closes or rows arrive, the press guard, title presses, collapses and folds. |
| `core/view/click-run.ts` | Shared module. Whether a later click of a quick run acts: only when it lands on the row or fold the run began on. |
| `core/view/ui-controller-step.ts` | Shared module. The row `j` and `k` move to in the look's own order, also from a PR's block. |
| `core/view/ui-controller-restored.ts` | Shared module. The row or choice an Undo or Cancel brings back, with a cancelled reply's words or answers. |
| `core/view/ui-controller-sent-reply.ts` | Shared module. Whether a host has saved a sent reply, and whether it has taken one whose press the look still draws as out |
| `core/view/ui-controller-sent-drafts.ts` | Shared module. A draft's life around a send: what leaves it when its field opens again, how the reply went, and when its words come back or go. |
| `core/view/draft-parts.ts` | Shared module. The two parts of a row's draft, a reply's words and the answers to a question's points, and moving one part without the other. |
| `core/view/ui-controller-points.ts` | Shared module. Opening the page of a question's points, answering there and leaving. Also what a read does to the page and to the answers not sent. |
| `core/view/points-open.ts` | Shared module. The page of a question's points as it opens, on the first point without an answer. |
| `core/view/points-page.ts` | Shared module. The page of a question's points: which one shows, each point's mark, comment, field, how it was before and what the agent changed, Send and All good. Also the row's button that opens it. |
| `core/view/point-lines.ts` | Shared module. A question's points as numbered lines, for a look that has no page for them. |
| `core/view/ui-controller-reply.ts` | Shared module. Fields, drafts and presses: the holds a host passes with the view and a press, which presses are dropped, what a press's answer does, when a press gives up, and when a sent reply's draft is deleted. |
| `core/view/unshown-press.ts` | Shared module. A press the controller has out that the view does not show yet, from the row's last action when it was pressed (`PressOut.lastBefore`, which `lastActionKey` in `core/view/session-view.ts` gives), and what its row reads meanwhile: "Opening x…" for an open or copy, else "Sending…", and nothing new for a Mark press. A reply the person has cancelled reads nothing. A look that runs presses after the key's draw, as omp does, draws it. |
| `core/view/shown-press.ts` | Shared module. Which presses a look draws applied before its host answers them (`isShownAtPress`): a press that folds a question, task or finding, such as an answer, Fix or a typed reply, and an Undo or Cancel of one. `withPressesShown` applies them to the session the look last read, with the shared press reducer, each timed at its press. The Codex tab and the Herdr panel use it. |
| `core/view/ui-controller-clock.ts` | Shared module. `nextWakeAt`, the next time something drawn changes on the clock or the controller has work due. Also the first-read Undo clock, the ends of notes, errors and the notice, and the demo's replies. |
| `core/view/typed-words.ts` | Shared module. What a session keeps of the words the person typed and has not sent: which drafts and sent replies it saves, when a save is due, when a receipt clears them, how a look draws them again after a restart, and how two looks' changes merge by row. |
| `core/view/scroll-fades.ts` | Shared module. The fades at a scrolling list's edges: how far each reaches, how long it takes to come and go, when an edge shows one, and whether a row's first line can be read clear of them. |
| `core/view/open-row.ts` | Shared module. Which row opens by itself: `firstWaiting` by default, `openOnArrival` when rows arrive, `rowAfterClose` after a close, and `nextInRun` after the person's press settles a row on All. A row the person collapsed or responded to never does. |
| `core/domain/responses.ts` | Shared module. Whether the person responded to a row as it reads now: which presses are responses, when the last one was, and a hash of what the row asked then. |
