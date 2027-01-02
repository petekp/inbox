# The Status tab: the page

Part of [the Status tab plan](../status.md).

Status: built.

## The page

From top to bottom:

| Part | What it shows | Who writes it |
| --- | --- | --- |
| Goal | The goal's heading, its text, its Now line and its Prev line, then its milestones as a path on one vertical line. A milestone shows no word or time beside its name: its mark says whether it is done, under way or waiting, and follows its open work. The one the work takes up next is the last on the line, and the rest sit under "Later". The open work outside the goal sits behind one line after the open milestones, as "27 more open", which opens in place, except work that waits on the person, which shows as its own rows above. Finished milestones, and finished work of the goal the person has not seen, sit behind another line after all the open work, as "3 done". The Now line is left out when it only names the current milestone. This replaces the count of done milestones after the goal's text. Once the goal is met, a ✓ in the done tone sits beside "Goal met", and the head becomes the heading of the list after the goal. Once every milestone is done and no work under them is left to show, one line names them in their place, as "Fixes built, Announced". So the line never hides an ask, running work, or work the person has not seen. | The model writes the goal, the milestones and which comes next. Code orders the path and writes the words. |
| Head | A title for what the session is focused on now, and a line under it on what the session is doing about it. The call is asked for a title of at most 3 words, a number and its unit counting as one, and a description of at most 8. Code clips them at 20 and 14. A head with no description yet shows its title alone until the next call writes one. | Model |
| Subject rows | A mark and a short name, with how long it has been idle after the name, as `idle 2d`, once an open subject has had no change for a day and no child of it runs, and a few words on where it stands on the line under the name. The call is asked for a name of at most 3 words and a text of at most 4, with a number and its unit, as "100 ms", counting as one. Code clips them at 20 and 12. | The model writes the status, name and text. Code draws the mark and the stall word, and orders the rows by status, then by last change. |
| Prev line | The plan a change replaced, as "↩ Prev: last-write-wins", or the pieces merged into this one, as "merged in: Banner on hover", until the person has seen it | The model writes it. Code shows it only until the person has looked. |
| Child rows | Running work under its subject. A subagent or workflow run shows the first line of the description it was started with. A Herdr delegate shows the focus its own session publishes to Herdr as `inbox-focus`, or else its Herdr name in words. A delegate shows what Herdr shows: `◆ …` at a question or an approval, and `✓ …` once it stops, until the person has seen the Status. Running work shows no word. | Code, from host events and from Herdr. The model writes the link. |
| Folds | "○ N more" for the open subjects past 6 that the page does not draw. Closed work the person has not seen shows as at most 2 rows. The rest is named after the closed rows, in one fold for each status: "✓ Done: Sync merge, Search speed, +3 more" and "✗ Dropped: Flick option". Each fold shows the two newest names and counts the rest. A look counts only the named work as seen, so the counted work shows on a later visit. Closed work the person has seen leaves the page. | Code |
| Status line | "Last Status update failed. Changes from that reply may be missing." while the last call wrote nothing | Code |

The marks:

| Mark | Meaning | Source |
| --- | --- | --- |
| ● | Work being done now in this session. It moves while the turn runs or a child under it works, and stays still between turns. | Model's status `working` |
| ○ | Work the session will do, not being worked on now: not started yet, or set aside | `queued`. Code also saves `working` as `queued` while the text says only "Not started" and no helper works on it |
| ◌ | Work that waits on something outside the session, such as another team or a build | `waits-on-other` |
| ✓ | Delivered | `done` |
| ✗ | Dropped, with why | `dropped` |
| A mark of its own, proposed `→` | Filed for later. The session will not do it. | A new closed status, not built yet |
| The status's mark in the needs-you tone | Held up by an open ask, at least one of them a question. The question hangs under the row on its own line, marked ?, until it closes. | Code, from the link |
| The status's mark in the tasks tone | Held up only by open tasks. The task hangs under the row on its own line, marked □, until it closes. | Code, from the link |

More rules of the drawn page, all in `core/view/status-page.ts:statusPage`:

- A subject's text wraps to at most 3 lines.
- Rows run held work, ●, ◌, ○, then ✓ and ✗ together, each group newest change first, whether or not the person has seen them.
- At most 2 finished rows show in each part of the list, both unseen. One line names the rest until they are seen. Property 10 asks for more; see "Not built yet".
- Once the person has seen an open row, it keeps where it stands and drops its Prev line.
- At most 3 children show under one subject. The rest read "+ 2 more running".
- A child whose subject is not shown, or that has no link yet, sits at the top of the list.
- At most 6 open rows show, the number the Status call is told to keep. The rest fold into "○ N more", taken from the rows the page would draw last: queued rows first, then rows that wait on others, then working rows.
- A held subject never folds, and its mark does not move. A subject that changed since the last look never folds either, and neither does one with a child row under it, so the child always shows under its subject. So more than 6 open rows can show, and a page the person has never looked at folds nothing.
- The fold's mark is always ○, whatever rows it holds. Every row in it is one the person has already seen, and none waits on them. ○, the mark of work set aside, says that.
- The Asks row of a linked ask reads "Holds up" and the subject's name.

Before any work, the page reads: "What this session's work is for, where each part stands, and what changed. It fills in once the work starts."

### How it updates

- **After each reply.** The ledger call runs first, then the Status call. A failed ledger call skips it.
- **What the Status call reads:**
  - the head;
  - the open subjects, each with its id, status, name, text and how long ago it last changed;
  - the names of the last 10 finished subjects, so it does not add one again;
  - for each open milestone, the last STEP line: who has it, the work to do and what happens next, or `?` when it has none, the milestone moved since, or work under it began or stopped waiting on someone outside the session;
  - finished work the person does not have yet, with what must still happen, and the choices the agent made alone that are already on the page (`core/domain/status-steps.ts:stepBlocks`);
  - each open ask's id, its first 30 words and its linked subject;
  - each open PR's ref, the first 20 words of its title, and the subjects and milestones that wait on it (`core/domain/status-prs.ts:openStatusPrs`);
  - each linked PR that merged or closed since the last applied Status call, with the open subjects and milestones linked to it (`core/view/pr-ended.ts:endedLinkedPrs`);
  - the running children, and each delegate that finished since the last applied Status call read the Status, while its subject is open, each marked running, blocked or finished;
  - the idle subjects: working or waiting ones with no change for a day or more, that no open ask holds up and no running child works for, each with its status and how long it has gone without a change, so the call closes, drops or keeps each one with a line (`core/domain/status-children.ts:idleSubjects`);
  - the host's task list, where there is one;
  - the person's message, the agent's tool activity and the reply.
- **What it answers:** edits by id, one per line: add a subject, update one, finish one, drop one or drop it into another, write a was line, link an ask, a child or a PR, write the head, say who has a step and what is left of it, say what finished work still needs, and write down a choice the agent made alone. Or `UNCHANGED`. `core/domain/status.ts` parses the answer, and `core/domain/status-ops.ts` applies it.
- **What code does with it:**
  - A new subject whose name holds the same key words as an open one updates that one. One that matches a subject finished since the person last looked reopens that subject, so the page shows the piece once.
  - A new subject or a head named only by a PR or issue number, such as "#3655" or "PR 3655", changes nothing: a number names no work, and the PRs tab shows the PR.
  - An update that keeps the status and has the same content words, in any order, keeps the old text and its place. An update that sets an idle subject working moves its time anyway, so the page shows it working again. A head that comes with finished work and none under way keeps the old head. A head that keeps its title keeps the old title and takes the new description.
  - A line that is not an edit is left out, and the answer's edits apply. An answer with no edit is asked once more. If that fails too, the page stays as it was and the status line says so. While no goal runs, the call reads a `<next-goal>` block that asks for the goal. An answer that leaves an idle subject with no line, or leaves no goal running with no GOAL line, is asked once more, with its first answer, for only those lines. An answer that meets the goal is asked whether the exchange names the next work, even when it already wrote `GOAL: -`, since its prompt did not ask for a goal. A `GOAL: -` to that question keeps the met goal. An answer whose GOAL line code refused for adding a milestone with no work is asked for SERVES lines for the work toward it, and its GOAL line then applies with them. An answer whose where it stands says what is under way, as "fix in progress", is asked for that line again. Code adds only the lines it asked for from the second answer. It does not ask for the goal again while the goal, open subjects and open asks are those its last `GOAL: -`, or the person's Remove, left. Code never writes a goal itself (`core/domain/status-retry.ts:statusRetry`).
- **When the page falls behind.** After five Status calls in a row that read a reply with agent activity and changed nothing the page says, the status line reads "Not updated in 2h", with the time since a call or the person last changed it. Calls during a turn do not count. A failed Status call or a failed update shows in its place (`core/domain/status-freshness.ts`).
- **During a long turn.** The main agent's next tool call, once 10 minutes have passed since the turn began and since the last Status call, starts a Status call. That call reads the person's message and the turn's activity so far.
- **On a catch-up.** The call reads the whole conversation and edits the current subjects.

`core/domain/status.ts` owns the parser, `core/domain/status-ops.ts` how an answer applies, and `core/domain/status-upgrade.ts` how a saved Status loads. `core/view/status-page.ts` owns the drawn page. `core/domain/status-prompt.ts` owns the call's prompts. `docs/looks.md` names the owner of every other rule.
