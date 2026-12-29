# Answering a question with several points

Status: building. The first two pull requests below are built. "Every rule on one page" was picked on 2026-12-28 from four mocks.

An agent sometimes asks for one decision on several things at once, such as seven design rules to approve. Today the person reads them in the chat or in a browser page, and types one long reply. This plan lets the agent hand over the points with the question. Inbox then opens them on one page that slides in over the list. Each point has its text, its picture, OK and Comment. One Send answers all of them.

A point is one numbered part of a question that the person can agree to or comment on. Points that each need their own choice between options stay separate questions.

## How the agent hands over the points

`record` gains one field, `points`, for a question. It is a list of 2 to 12 texts. The first line of each is its name, at most 60 characters, and the rest is at most 600 characters of plain text. Names must differ. A number the agent writes before a name is dropped, since the page numbers the points.

- A field is needed because `context` holds 200 characters, and Inbox cannot tell where a point starts in free text. It could then not show which point an OK or a comment is for.
- Seven separate questions would need no field. They would also make seven rows, seven messages and seven agent turns for one decision.
- Pictures use the existing `previews` field, which today is read only against `options`. With `points`, it holds one entry for each point, in order, with "" for none. An entry that is a page or a link shows as a button that opens it.
- `points` takes the place of `options`, `option_notes` and `rec`. A record with both is refused, since the page would ask for two kinds of answer. The answers that ask the agent for a `rec`, for notes or for something to look at leave out a question with points that has pictures.
- The text is drawn plain, as every row's text is, so no app needs a Markdown reader.

A host copies each picture as it records the question. An agent often deletes or overwrites its own file, and an OK must stay tied to the picture the person saw. The copies go in a folder of their own, `pictures`, in Inbox's state folder. A copy stays while an open question names it, and for 14 days after the question closes, so Undo finds it. The previews folder cannot hold them, since its cleanup removes any file that is not a previews page. A copy is named by its content, so a file the agent overwrote counts as a changed picture, and sessions share a copy of the same picture. Each session with an open question that names a copy holds it, with an empty file beside it. A fork that closes the question lets go of its own hold only. A closed question holds its pictures for one more hour, since Undo, a refused message or a new fork can still show them. Two processes can save one session at once, so a hold less than a minute old stays, and a copy goes only after a second look finds no hold.

The folder holds at most 250 MB. One question can bring 60 MB, so 14 days of them could fill a disk. Past the limit, the oldest copies of closed questions go first, once that hour has passed. A copy that an open question names is never removed to make room, with two exceptions. Its session has not run for 14 days, since questions nobody comes back to could fill the folder for good. Or the question was reopened or forked, and that session has not run for over an hour. If there is still no room, the new picture is left out, as one over 5 MB is.

A picture may be PNG, JPEG, WebP, GIF or SVG, at most 5 MB and 8,000 pixels a side. When a file is missing or breaks a limit, the question is still recorded, and the answer to the agent names the picture that was left out. The page shows "No picture: the file is missing" in its place, since Herdr draws an empty space for such a file.

## What is saved, and for how long

Points are saved on the question, as `Item.points`. Answers are in one of two places.

- Before Send, they are in the row's draft in the app the person uses, as `Draft.points`, by point name. Each keeps the text and picture it was given to, which shows whether the point changed since and what it said before.
- From Send on, the host saves them on the question's points. So a person who sends 3 of 7 comes back to those 3 marked as sent, in every app, and All good cannot contradict a comment sent earlier.

The draft is the right place because it already comes back after a restart, holds its row in place and returns when a send is cancelled or fails. Today it does this for text alone. The code that counts a draft as holding words, saves it, clears it and restores it must also count and carry points. Without that, six OKs and no comment would not be saved at all. All new fields are optional, so older saved state needs no conversion.

An answer does not count as sent when its message failed or nothing says it arrived. Every app then offers it on the page again, beside the ones not sent there. The row keeps each such send through later presses, such as a typed reply or another Send. It drops one once its message arrives, or once a newer answer to the same point does. An answer the person takes back stays out in that app, which may offer it again after a restart. If the agent asks the question again without points, the reply field of every app opens with the comments that did not arrive.

A build older than points can open on answers that were sent and are still on their way, after someone goes back a version. It would show the send's label, "1 of 3 answered", in the reply field as words the person typed. So the label is not saved with them. That build then shows an empty field and none of the answers.

Unsent answers last as long as typed words do today: with the session in Claude Code, Codex, omp and Antigravity, for 30 days after the session was last seen in Herdr, and on the device in Exact, the iPhone and web app. They go when their message arrives or the person dismisses the question. Each app keeps its own unsent answers, as it keeps its own typed words. Sharing them would change every reply, so this plan leaves it out.

The page opens at the first point without an answer. Inbox works that out from the answers, so it saves no scroll position. The row reads "3 of 7 answered".

## What goes back to the agent

Send makes one new press, `answer-points`, which carries the answers by point name. The host writes one message from them:

```
Re "Approve the seven scrolling rules?":
OK: 1 Page keeps its place, 2 Header stays, 4 Tabs remember.
Comment on 3 Lists keep their place: Only when the list is longer than the screen.
Not answered: 5 Search, 6 Dialogs, 7 Side panel. You changed 7 after my OK.
```

- Every point is named, since the message can wait for the agent's turn to end, and the agent may reorder its points meanwhile.
- A new press is needed because a typed reply carries only text. The host could not tell which points are settled, so it could not mark them as sent. No older host gets this press, since only a host that saved points offers the page.
- When every point is OK, now or from an earlier Send, the message is "OK: all 7." It closes the question at once, as picking an option does, because nothing is left to decide.
- After any other message the question waits on the agent, as after a typed reply. The agent closes it, or records it again by its id with only the points still to settle.
- The model that updates the inbox after each reply cannot close the question while a point has no answer. `applyUpdate` ignores such a line, whatever the model writes. The agent still can close it, since the person may settle the rest in the chat.
- The text Inbox gives the agent with each prompt lists the points and their sent answers. The agent then still knows them after its context is compacted.

On Send the page slides back and the row reads "Sending: 4 of 7 answered" with Cancel, for the same few seconds as any reply. Cancel brings back every answer. If the send is refused or fails, the page opens again with the reason beside Send, unless the person has moved on. The row then says it. The answers stay in both cases.

Exact refuses a reply over 8,000 characters. Every app uses that limit for one message, and says so beside Send.

## What the buttons cover

- OK and Comment act on one point. A point has one answer, so a comment takes the place of an OK. Emptying the comment clears it. Enter saves the comment and closes its field in every app. It never sends the page, because a person writing several comments would send too early.
- "Send 3 of 7" sends the answers given so far, and lists the others as not answered.
- All good gives an OK to every point without an answer, then sends. It never covers a point with a comment, sent or not, or one that changed after the person answered it. Its label says so, as "All good but 3". Comments not sent yet go with it.
- "OK the rest" does the same without sending, for a person who wants to read on.
- All good is on the page only. On the row it would approve points nobody has opened.

## When the agent changes a point meanwhile

A record with new `points` replaces the whole list, by the question's id or by asking the same open question again. Inbox matches old and new points by name, and a point that did not change keeps its sent answer.

| Change | What the person sees |
| --- | --- |
| Text or picture changed | An OK is taken back, and the point reads "Changed after your OK" with its old words after "Before". A comment stays and reads "Changed after your comment", and the message says that too. |
| Point added | It has no answer. |
| Point removed or renamed | Its OK goes. Its comment stays at the end of the page as "Removed by the agent", and is still sent. |

An open field keeps its words and its caret, and the point being typed in stays where it is on screen. A Send that crosses with a change sends nothing. The existing row check refuses it with "This changed before your press. Nothing was sent."

## What each app draws

The page has no line that repeats what a mark or a button's label shows. An answered point has its mark and no "Answered" beside it. The count is only in Send's label.

Only one field is open at a time in every app, and the other comments show as text. A press on a comment opens its field. This fits the shared controller, which knows one open field. Herdr, checked in the real app, could also hold seven.

| App | The page | Pictures |
| --- | --- | --- |
| Herdr | A new page on the stack above the session's page, with the same slide. The way back is the bar's name or Backspace. Tab goes to the next comment, and the page scrolls to it, since Herdr does not. | Beside the text, under it in a narrow pane. The look copies them into its app home, the only place Herdr draws from, and fetches them through Herdr for a session on another machine. From All sessions or a coordinator's page, the row opens the session's own page with the points over it, so the answers have one home. |
| Claude Code terminal | Takes the tab's place, as Help does. Arrow keys move between points, and the letters act on the selected one. | Open picture ↗. Only some terminals can draw a picture. |
| Claude desktop app | The same page, by clicks. Its keys do nothing there, and Enter in a field reaches Inbox, which saves the comment. | Open picture ↗. The app draws SVG only, and a photo inside an SVG is unchecked. |
| Codex tab, and Antigravity's app | Slides over the list. | In the page, as data the page holds. Antigravity's app is unchecked, and falls back to Open picture ↗. |
| omp | Takes the tab's place, by keys. | Open picture ↗. |
| iPhone and web (Exact) | A screen of its own on the app's navigation stack, so the list keeps its place under it, and Back and the edge swipe return to it. The page ends with room for the keyboard and the tab bar, and Send stays above both. A wide browser shows that screen with no slide, so the page adds one. | From the Mac, through the bridge that serves previews today. |

A look built before this change shows the question with Reply, and the points stay in the agent's chat reply.

## Checks in the real apps

Herdr 0.1.21 passes. A throwaway mod drew seven points with pictures in the real app, in a test VM, beside five made-up sessions that each printed 20 lines a second. Herdr stops a draw at 50 ms.

| Moment | Seven open fields | One open field |
| --- | --- | --- |
| Script time to draw the whole page, on an M2 Pro | 0.8 to 5.6 ms | 0.8 to 8.9 ms |
| A key typed in the fourth field, to the end of its draw | 0.6 to 2.7 ms, first key 7.3 ms | 1 to 5.7 ms |
| Time between frames while scrolling, median and longest | 17 ms and 70 ms | the same |

No script runs while the page scrolls. The terminals beside it also cause gaps of up to 68 ms with nothing scrolling, so the longest gaps may not come from the page. The probe did not run inside Inbox's own look, so pull request 3 measures the real page again.

Herdr drew PNG, JPEG, WebP, GIF, SVG, BMP and TIFF. It drew nothing, and showed no message, for AVIF, a broken file, a missing file, a path outside its app home, a PNG 17,000 pixels wide and a PNG of 30 MB. A PNG of 14 MB and one 9,000 pixels wide did draw. A tall picture runs out of its box unless the box clips it. A file that arrives after the page is drawn may stay blank, so the copy is made first.

The iPhone app and Safari pass with changes, on an iPhone 17 Pro simulator with iOS 27.2. A throwaway page held seven points, with boxes in place of pictures.

| Check | iPhone app | Safari on the iPhone |
| --- | --- | --- |
| The keyboard over fields 1, 4 and 7 | The field stays visible. After field 7, Send is behind the keyboard's top bar until the page scrolls. | The field and Send stay visible. |
| From one field to the next | A tap moves with no jump. The keyboard has no next button. | The keyboard's next arrow moves from 1 to 2. It was grey on field 4, unexplained. |
| Closing the keyboard | The page stays, except at its end, where it drops and Send goes under the tab bar. | The page stays, except near its end. |
| The page over the list | The list row was at the same place after Back and after the edge swipe. | The same after Back. The edge swipe is unproven. |

- Safari lost letters in the throwaway page: "one two three" became "one o hree". The app's own reply field kept every letter in the same browser. The cause is unknown, so the page uses that reply field, and pull request 7 tests fast typing there.
- In a browser 1,280 pixels wide, a new screen appeared at once with no slide, and the list kept its place after Back. A column drawn over the list did slide, but the browser's own Back button lost the list's place. Adding that slide to a new screen is untried.
- The slide on the iPhone was not captured, and no real picture was drawn there.

## Who owns each rule

`docs/looks/owners-question-points.md` lists the built ones. "New" marks a file to add.

| Rule | Owner |
| --- | --- |
| The field and its limits | `core/domain/tool-schemas.ts`, `core/domain/field-limits.ts`, `core/domain/record-input.ts` |
| A point's name | `core/domain/question-points.ts` |
| When an answer still counts, which points All good covers, and saving and taking back answers | `core/domain/point-answers.ts` |
| The message | `core/domain/press-messages.ts` |
| How a record replaces the points, and what its answer asks for | `core/domain/record-update.ts`, `core/domain/question-checks.ts`, `core/domain/option-previews.ts` |
| The points in the agent's text, and what may close the question | `core/domain/inbox-text.ts`, `core/domain/ledger-update.ts:applyUpdate` |
| Which files are pictures, and what the answer says of one left out | `core/domain/point-pictures.ts` |
| Copying and removing pictures | `core/runtime/point-pictures.ts`, with the file calls of each host |
| What a point's button opens | `core/domain/point-opens.ts` |
| The page: order, labels, buttons, first point without an answer | `core/view/points-page.ts` |
| Opening the page, answering and leaving | `core/view/ui-controller-points.ts` |
| What counts as a draft, and saving it | `core/view/timing.ts`, `core/view/draft-parts.ts`, `core/view/typed-words.ts` |
| A draft's life around a send | `core/view/ui-controller-sent-drafts.ts`, `core/view/ui-controller-sent-reply.ts` |
| The press `answer-points`, applying it, and its Cancel | `core/domain/presses.ts`, `core/view/pressed.ts`, `core/view/pressed-points.ts` |
| The row's button and count | `core/view/points-page.ts:pointsButton` |

## Pull requests

The agent gets the field last. Until then the shared demo session, from pull request 3 on, and the tests hold a question with points, so each page can be seen and tested. No real question then depends on an app that cannot show it.

1. Built. The points, their limits, the message, and how a record replaces them, in `core/domain`. Nothing a person sees changes, since an agent's points are read only once its `record` tool has the field. It touches the same record files as [#2113](https://github.com/petekp/inbox/pull/2113).
2. Built. The page's plan, the controller, the drafts and the new press. It adds the `FeatureId` `question-points`, with an entry and a "Differences on purpose" row for each client that has no page yet. The row's button shows only where a client has the page.

   Two parts are built in a pull request of their own, before 3: the picture copies, and the press that opens a point's picture, page or link.
3. Herdr's page. It adds a question with points to the shared demo session, which until then no look could draw. The person sees this first real page before 4 to 7 start. It also carries points through `typed-saves.ts`, `typed-files.ts` and `core/remote/summary.ts`, which hold text alone today, and the new press through `herdr/src/out.ts`, `controller.ts`, `herdr-provider.ts` and `core/remote/remote-press.ts`. Exact's page does the same in `exact/bridge/receipt-outcome.ts`.
4. The Claude Code terminal and desktop page. Waits for 2.
5. The Codex tab's page, which Antigravity's app also shows. Waits for 2.
6. omp's page. Waits for 2.
7. The iPhone and web page, with a higher `VIEW_SCHEMA` and the new press in the bridge's list of keys. Waits for 2.
8. The field in the `record` schema and in the agent's text, and the paid test. Waits for 3 to 7.

4 to 7 can go in any order or at the same time. Each turns its client on and removes that client's row. [#2173](https://github.com/petekp/inbox/pull/2173), [#2191](https://github.com/petekp/inbox/pull/2191) and [#2244](https://github.com/petekp/inbox/pull/2244) are merged, so nothing waits for them. A question with points counts as one open question on the Status page and on All sessions.

## Text a model reads, and its test

Pull request 8 changes the descriptions of `points`, `previews` and `options`, the `record` answer and the text with each prompt. It needs `./scripts/eval.sh --suite agent` with four new cases:

- A request to approve several rules gives `points` with a picture for each.
- One decision with options does not use `points`.
- Two unrelated decisions stay two questions.
- After a comment on point 3, the agent records by id with only the points still to settle.

These run with the nine existing cases on `record` and `previews` that the new text could change. At 5 runs each that is 65 runs on Claude, about $3.50 at the $0.05 a run the last saved agent run cost. The same 65 on Codex report no cost. The model that updates the inbox gets one new case, a partial answer that must not close the question, on Sonnet and Codex. That adds about $0.50 at 8 runs, an estimate. All of it needs a yes first.

## Not in this plan

- Moving pictures and pages the person must click. They open through the point's button.
- Tasks and findings with points.
