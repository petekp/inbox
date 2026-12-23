# Inbox

The inbox gathers what an agent session needs from the person, and what the
agent noticed along the way, into one place beside the conversation. The agent
runs in Claude Code, in Codex, in omp, or in Antigravity's agy CLI, whose
sessions show in the Herdr look.

## Language

### What waits on the person

**Asks**:
Everything that waits on the person: open questions, and their tasks.
Its tab's id is `needsYou`.
_Avoid_: Needs you, waiting

**Question**:
Something the agent asked that only the person can answer.
_Avoid_: decide, decision

**Context**:
Why the agent asked a question, in at most 20 words, from the `context` the
agent gave when it recorded the question. The question's row draws it first
under its title while the row is selected.
_Avoid_: background, body

**Earlier answer**:
The answer the person gave before to the question most like a new one, found in
the question history. The new question's row draws it on one line under its
context while the row is open. Stored as `Item.earlier`.
_Avoid_: duplicate, repeat

**Question history**:
The answers the person gave, one file per session in a folder every host
shares, kept 180 days. Each host writes only its own sessions' files.

**Option note**:
What picking one of a question's options does, in at most 12 words. The agent
gives one for each option when it records the question, and a dialog's option
descriptions fill in where it gave none. The selected row draws each one under
its option's button. Stored as `Item.optionDescriptions`.

**Design choice**:
A question whose options the agent could try and show side by side, such as
two layouts. The agent marks it when it records the question, and the inbox
model marks a question it adds. A recorded question whose two or more options
each have a preview is a design choice too, even when the agent left it
unmarked (`withBody` in `core/domain/question-checks.ts`). Only these show
Compare.

**Comparison page**:
The page an agent makes after every Compare press. The agent writes the
comparison as JSON and appends it to a copy of the template
`hooks/compare-page.html`. The page draws the pick first, then the choices with
their measures, then the previews. The agent's reply has no table: it gives the
pick, the reason, anything unexpected and the page's path.

**Option preview**:
An image, page or file that shows what picking one of a question's options
looks like, as an absolute file path or an https link. The agent gives one for
each option when it records the question. Stored as `Item.optionPreviews`.

**Previews page**:
The page with every option's preview side by side, which a question's Open
previews button opens. The host writes it from the comparison page template
when the agent records the question, and rewrites it at each later inbox tool
call: record, close or order_prs. A closed question's page stays 14 days, so
Undo finds it, and a page unchanged for 14 days is removed.

**Task**:
Something only the person can do, such as signing in. When the agent needs
the result back, such as a check on the person's screen, the task carries the
results as options, and a press on one answers it.
_Avoid_: do, todo

**Closed item**:
A question or task no longer open: answered, done, dismissed, expired,
or closed by the agent.
_Avoid_: decided

**Held row**:
A closed item or finding that stays in place while the person replies to it.
A row is held when its reply field is open or its draft holds unsent words,
and the reply began before the close. It shows why it closed, does not count
toward Asks, and offers Reply and Discard. After its reply sends, it
becomes a settled row. When that reply is not confirmed, it stays held and
reads "Reply not confirmed" with the reply's words. After Discard, it folds at once.

**Settled row**:
A row drawn in place with its result after the person pressed it or the agent
closed it, such as "Done" or "Closed by Claude: fixed". It stays for
`SETTLED_MS` after the close, then folds into the Closed fold or leaves the
list. Where its press allows Undo, it offers Undo for that time. It folds
sooner when the person switches tab, closes the inbox, or sends a message they
typed once its Undo has ended. A message a press sent does not fold it. It
stays past that time while its message is on its way to the agent, and while
a press is under way on a row of its tab. It also waits while the person is
using the list, until `FOLD_QUIET_MS` after their last press, key, scroll or
pointer move. A refused or unconfirmed message does not hold it: its Closed
line shows what happened. Its title and mark take a tint that shows how it closed, from
the press on. The tint is in the done tone once the row was handled (answered,
done, or closed by the agent), at every step of its message's way. There is
none once the row was dismissed or lapsed, and it is in the error tone once a message
failed to send (`closedTitleTone`). It holds then fades back to the title's own
color on the clock of a new row's tint, from when a look first draws the row
closed (`closedTitleClock`). Its mark and label carry the state from then on. A
settled PR takes no tint.

**Mark**:
The glyph before a row or a group title that says where its work stands or what
kind it is, such as ? for a question to you, □ for a step only you can do, or ◆, waits on your answer or approval
for something that is not one of your questions. Each glyph means one thing wherever a look draws it. `core/view/help.ts:MARK_LEGEND` lists them all.
Help calls them Indicators.

**Result mark**:
The mark of what came of a row: ✓ when handled, ✕ when dismissed, ✗ when it
lapsed (⊘ in the terminal and omp), as when the agent closed it because the work overtook it. It runs, as
a Status mark does, while what the row sent is sending to the agent. A closed
row's mark is the queued ○ while its message waits for the agent's turn to end.

**Finding**:
An issue or opportunity the agent noticed outside the current task.
_Avoid_: note

**Finds**:
The tab that lists the findings. Its id is `findings`.
_Avoid_: Findings, as the tab's name. A find, for one finding.

### Surfaces

**Status (the tab)**:
The first tab: what the session's work is for, and where each part of it
stands, from what needs the person to what is finished. The inbox model
updates it after each reply, in a
second call after the one that updates the rows. It is not a list of events.
Its id is `overview`, the name it had before it was called Status. The saved
state keeps that id and the fields `overview`, `overviewFailure` and
`lastOverviewCallAt`, so builds before the rename still read it. The code calls
the tab's data `SessionStatus`.
_Avoid_: Overview, as the tab's name. "Status" alone for a subject's status.

**Head**:
The top of the Status: a title of a few words, like a subject's name, for
what the session is focused on now, and one line under it on what the session
is doing about it. The inbox model writes it, and checks it at each update
against the open and finished subjects, so it moves on when the work does,
even across many small exchanges. When the work it names is done and nothing
else is working, it stays. While a goal runs, it is the goal's Now line. While
no goal is set, or once the goal is met, it is the heading of the list after the
goal, in the place of "Other work", with its one line under it. While no goal is
set and the session has one open subject, a title named like that subject is left
out, and the line under it stays. A Now line that names a working subject is left
out too.

**Subject**:
One part of the session's work on the Status, such as a feature, a fix or a
release. It has a name, a status, a few words on where it stands, and the time
it last changed. Its status (a subject's status, not the Status tab) is one of
working, queued, waits on others, done and dropped. The inbox model adds and changes subjects by id, and code keeps their
times. The inbox model also links an open question or task to the subject it
holds up. While that item is open, the subject keeps its status's mark, drawn
in the needs-you tone while an open question holds it up, else in the tasks tone, and the item's Asks row reads "Holds up" and the subject's name.
The item then hangs under the subject's description on the tree connector, as a child does: the item's mark, ? for a
question or □ for a task, its own words in that tone, and a View question or View task button, which opens Asks with
that item selected (the oldest question while one is open, else the oldest task).
An open PR that open work waits on or names hangs there too, with where the PR stands and View PR. So does a finding
it names, with View finding. A draft PR the subject does not name hangs there only while the subject waits on someone else or an open item.
_Avoid_: workstream, stream, item (an item is a question or task)

**Goal**:
The one outcome the session's work is for, with a finish line someone could
check, such as "2.5 in the store". It has 2 to 5 milestones. The Status draws
it above the head, and the head becomes its Now line. It is met once every
milestone it keeps is done, and a met goal stays until the next one is set.
When a new goal replaces one, the old goal's text shows under the new one, after
its Now line, as "↩ Prev: ...", until the person has seen it. A milestone the plan changed shows
its old text the same way. A milestone shows no word or age beside its name:
its mark says whether it is done, under way or waiting.
_Avoid_: target, objective

**Inferred goal**:
A goal the inbox model set from the session, from the person's words or the
work itself, with no press. It is the default: while work is open and no goal
runs, the model sets its best guess at the outcome that work leads to, and the
person can edit or remove it. The model replaces it with the next goal once it
is met, or once none of the work under its open milestones is open and the work
has moved on.

**Typed goal**:
A goal the person typed in the goal's field, or an inferred goal they edited.
It stays until it is met.

**Removed goal**:
A goal the person cleared with the goal's Remove button. The inbox model does not set it
again, in the same words or in other words, and sets no other goal for the work it
covered. It sets a goal again only once the work clearly changes, as when new work
starts that the removed goal did not cover.

**Goal bar**:
The line under the goal with one segment for each milestone that is not
dropped, and how many are done.

**Milestone**:
An outcome a goal needs, such as "Sync fixed". Subjects link to it with SERVES,
only when finishing the subject is part of the milestone's outcome. A subject
the goal does not need sits under Other work, and so does one not linked to a
milestone yet, while the goal shows milestones. Code closes a milestone
once all its linked subjects are closed and one is done, and the model opens it
again when work is left. Code opens it again while an open ask holds it up,
itself or through a subject that serves it, or while an open PR it is linked to
itself does. An ask linked only through finished work
shows under the first open milestone that work serves. Past 6 subjects, open or done, the model splits it by theme.
A milestone with one subject, named like it, and no ask of its own draws that
subject in its place when both are open or both are done.
_Avoid_: step, phase

**Child**:
Work that runs apart from the session's turn: a subagent, a workflow run or a
Herdr delegate. A background command or Monitor task is not one: it is how the
agent watches work, and the work it watches has its own row. A child shows under
its subject while it runs, and leaves when it ends. A delegate that finished stays, marked ✓, until seen. Code follows it from the
host's events and from Herdr. The inbox model only links it to a subject. While
an open subject's only child has the same name, ignoring case, spaces, hyphens and
underscores, the Status draws no row for the child, and the subject's row shows
its state.
_Avoid_: subitem, job

**Stall words**:
The words after a Status subject's name when its work has stalled. An open
subject with no change for a day or more, and no child of it running, reads
how long it has been idle, as "idle 2d", muted. Other rows show no word. A
row that waits on the person shows no word. A subject held by an open question or
task, or a milestone it holds up, draws its own mark in the needs-you tone, or in the tasks tone when only open
tasks hold it up, with the item on its own line under it. A delegate at a question or an approval shows ◆. The code calls the
words `stall`.
_Avoid_: age

**Last look**:
The last time the person left the Status after it showed for at least five
seconds. A shorter pass through the tab counts nothing. A row counts as seen
when the last look that showed it came after its last change. A seen row leaves
out its merged and Prev lines. A seen done or dropped row leaves the page, and so does
any seen finished delegate. A seen open row may fold into "○ N more". Under Other work, a seen open row the goal does not need folds into the
count of its mark, or leaves the page when it is queued. The code keeps its
time in `lastLookAt`, and the rows it did not show in `missedInLastLook`.
_Avoid_: Seen line, look line

**Parent fold**:
A subject or milestone on the Status folded by a press on its name, which hides
the rows under it and shows › and how many rows it hides after the name. The
same press opens it, and v follows the name while it is open. It counts the rows
one step under it: a subject's delegates, or a milestone's subjects and the
running work linked to it. The fold is saved with the session's collapsed rows.
It opens on its own once something new under it waits on the person, an ask that
holds up its work or a blocked delegate, and stays open after that.
_Avoid_: collapsed subject, folded milestone

**Band**:
In Claude Code, the line above the prompt with the Asks, Finds and PRs
counts and [Open inbox], which reads [Go to inbox] while the inbox pane shows and
moves the keys to it. In the desktop app it also reads [Go to inbox] after the app
hides the pane, since the app does not tell the mod. It shows from the session's start, once the
conversation's saved rows have loaded. With no counts it reads "Nothing
needed", with a running mark while the ledger's sync state is checking, or
"May be out of date" while it is stale or unavailable. While the agent's own
dialog waits and no row does, it reads that the agent is waiting, as "Claude is
waiting for your permission", while the Asks tab lists the dialog as its first
row. The
terminal draws no band while Claude Code's dialog is open, so this shows in
the desktop app and omp. When the session
stops, a second line says why, with [Resume] after an API error. With no
counts, a sign-in stop takes the place of the no-count text instead. Codex has
no band. omp has a band with the same counts and no button, which says
`/inbox` opens the panel.

**Sync state**:
Whether a source the view draws from is current: the ledger, the Status page,
each PR's view and the turn. Each is `fresh`, `checking` (an update is on its
way), `stale` (an update failed or is overdue) or `unavailable` (the host could
not read it). Hosts never save it: `viewSync` derives it on each draw. "Nothing
needed" shows while the ledger is fresh, and with a running mark while it is
checking. "Ready to merge" shows only while the PR's view is fresh.
_Avoid_: freshness, up to date

**Banner**:
A tinted, rounded box in the pane about the inbox's own state or the turn's
stop, such as "Last update failed." or "Could not read the inbox.". Its first
sentence is its lead, drawn in bold. Its tone says what it means: error, the
inbox cannot do its job until something changes; warning, part of it is
missing or out of date; notice, a fact. A row's own result is not a banner.
`core/view/banners.ts:BannerView`.
_Avoid_: alert, error strip, status line

**Help**:
The page a look shows in place of the shown tab's body: the keys the look
takes, then what each mark means, then which inbox build runs. Desktop lists
only the marks. The ? tab at the right end of the tab row opens it, and so does `?` in Codex and omp. Switching tabs or
closing the inbox closes it.

**Person's line**:
The line under the agent's `record`, `close` or `order_prs` call,
written for the person, such as "Question: Which cache should the API use?". A
call that changed nothing shows none. The agent reads its own answer to the
call, which Codex shows in place of the line. `personLine` in
`core/runtime/tool-answer.ts:ToolAnswer`.

**Pane**:
The `/inbox` panel beside the conversation in Claude Code, with its Status,
Asks, Finds and PRs tabs. Codex shows the same tabs in its Inbox tab. omp
shows them in an overlay that `/inbox` opens.

**Tab symbol**:
The emoji a tab shows in place of its words when the words don't fit,
followed by its count, as "🔍 4". `symbol` in `TAB_NAMES` in `core/view/tabs.ts`.

**New row**:
A row a look lists for the first time since it last recorded its rows. A
look showing an empty tab can move to a tab where rows arrived. A row that
arrives above the open row stays closed. Codex animates its entry. Its title
and mark take a tint of the key color, which holds for `NEW_HOLD_MS` once its tab is
shown, then fades back to the title's own color over `NEW_FADE_MS`.

**Last action**:
What an item or PR in the inbox says after the person presses one of its
actions: a ✓ and the action in the past tense, as in "✓ Discussed · 1m ago".
Explain and Discuss read "Explaining…" or "Discussing…" until the agent
replies. Compare reads "Comparing…" until the agent records the question
again, which can be turns later when a background subagent does the work.
After 30 minutes with no report, it reads "No comparison came back". A row
handed to the agent that its reply left open reads "Still open". Each
keeps only its latest. The pressed button reads "… again", as in "Explain
again", once the press is no longer queued, unconfirmed or waiting on the
agent. Until then it keeps its label, so its width holds.

**Press check**:
What must still hold when a host applies a press. A look takes each check
from the view the person pressed in: the row's version, a hash of its
content, and for Merge the PR's head commit. Herdr presses and remote commands
expire within 24 hours. A scoped press expires within two minutes.
A press whose check fails sends nothing and saves nothing, and its row says
why. `core/domain/preconditions.ts:Precondition`.

**PR order**:
The order an agent set for the PRs tab with `order_prs`, first to last, such as
a merge ranking. Its open PRs draw first, in its order and with no number,
under a line that names what the person does with the order, as "Merge in this
order", and the agent that set it. The agent's reason for the order draws under
that line. The other PRs follow in the tab's own order, under a muted "Other
PRs" line. The order does not link the PRs it
ranks, so clearing or replacing it takes the PRs only it ranked off the tab.
The conversation saves it as `Ledger.prOrder`.
_Avoid_: ranking, as the stored thing

**Changed since**:
A ranked open PR whose status changed or that gained a waiting thread or
blocking check. Failed checks count. A cancelled check counts unless another
check in the same run failed. The order records each ranked PR's status
when it is set, or at the PR's first fetch after. The tab then reads "2 PRs
changed since", with Rank again, which asks the agent to rank the PRs again.

**Supervisor**:
A session with a live descendant other than a delegate. In Herdr its page
has a **Group** tab for its subtree, first and open by default. **All
sessions** is the page above it, and includes unrelated sessions.

### Looks and hosts

[GLOSSARY-LOOKS.md](GLOSSARY-LOOKS.md) defines the terms for the looks and the hosts that draw them, such as look, host, shared module and adapter.
