# The all-sessions list

Status: proposed. Set aside before a placement was picked. Building starts once one is.

The all-sessions list shows what waits on the person in every running session at once, on this computer and on the other machines the Herdr app reaches. Each item sits under its session's name, and every press works there as it does in the session's own inbox. Issue [#1259](https://github.com/petekp/inbox/issues/1259) asks for it.

This page says what the list shows, where it lives and how each look gets it. Two pages hold the rest:

- [Reads and discovery](all-sessions-list/reads.md): how the Herdr look finds sessions, what it reads each round, the render budget, version skew and stale files.
- [The other looks](all-sessions-list/other-looks.md): the Claude Code terminal, the Claude app, the Codex tab and omp.

## Terms

- A session is one agent conversation that runs the inbox, in Claude Code, Codex or omp.
- A session's own inbox is the pane, tab or panel that shows that one session: its Status, Asks, Finds and PRs.
- A machine is this computer or another computer the Herdr app reaches through herdr-core, as `m2` or `devvm-3`. Herdr names a terminal there `m2/t7`.
- A published session is the file a host writes for the Herdr look, `<app home>/inbox/sessions/<session id>.json`, on the machine the host runs on.

## Where the list lives in the Herdr look

Three placements were mocked. The mock pages are in [all-sessions-list/mocks](all-sessions-list/mocks/), and each opens in a browser as it is.

- A, an All tab in the pane beside a terminal. The tab sits first, before Status. The pane keeps following the focused terminal, so its other tabs still show that one session.
- B, a pane of its own. An "All sessions" pane that follows no terminal. It can sit in any tab or layout, and it stays put while the person moves between terminals. The session's own pane is unchanged.
- C, a pane of its own grouped by kind. One section of questions and tasks from every session, then findings, then PRs. Each row names its session under its title.

The recommendation is B. The person's job in this view is "what needs me anywhere", and a pane that follows the focused terminal changes under them as they move. In A, one tab bar would mix two scopes: four tabs about one session and one tab about all of them. A also shows the followed session's rows twice in one pane, once in All and once in Asks. C answers fastest for a run of quick questions. But a question is hard to answer without its session's goal next to it, and C repeats the session's name on every row. B keeps each item under its session, as the issue asks.

B is opened from Herdr's command list and from `/inbox all` in a host that has slash commands. Its pane runs the same mod with the prop `{ "scope": "all" }`, so one build serves both panes.

## What the list shows

Sessions are grouped in four parts, top to bottom:

1. Sessions that need the person, each with an open question, task, stop, or a PR row that waits on them.
2. Sessions with something to look at: open findings or a failing check, and nothing that waits.
3. A fold, "N sessions need nothing", which opens to one line per session with its state.
4. A fold, "N ended sessions".

A session's part comes from its last good read. Before its first read, it comes from its labels: a stop or a needs-you count puts it in part 1, a findings count in part 2. A session with neither a read nor labels, such as one that is starting, goes in part 3. A session that can't be reached or read keeps the part of its last good read, so a waiting question on an unreachable machine stays at the top, muted.

Within a part, sessions keep the order `terminals()` lists them in. Herdr's sidebar order, from `agents()`, would match what the person sees, but it leaves out ended sessions. A session moves between parts when what it holds changes, and never moves within a part. A list that reorders by age would move rows under the pointer.

### A session's heading

- Its name: the Herdr tab's name when the person named it, else the project folder's last part, else the terminal's title.
- The agent and the machine, as "Codex · m2". This computer reads "This Mac" or the host name Herdr gives it.
- Its state at the right: "Needs you", "Working…" with the running mark, "Nothing needed", or one of the states below.
- "Go to ›", which focuses the session's terminal in Herdr. The whole heading takes the click.
- The Status goal, one muted line, when the Status has one. Reading the goal does not count as looking at the Status, so the session's Status stays unseen.

### Its rows

Under the heading, in the order of the session's own tabs: questions and tasks, then findings, then PR rows that wait. Each is the same row the session's own inbox draws, from the same `RowView` and `rowKeyPlan`, with the same words, buttons and order. Rows start closed. Selecting one opens it as in the session's own inbox.

A PR row names its PR, as "PR #212 · CI / test failed". Only PR rows that wait or fail show. A PR that two sessions track, matched by repository and number, shows once. It shows the copy read most recently, under the session whose branch is the PR's branch, else under the session with that copy. Its presses go to that session.

A host polls its PRs only every 10 minutes while no look shows its PRs tab (`PRS_HIDDEN_REFRESH_MS`). The Claude Code mod does not poll at all while the person is away from that session (`hooks/mod/mod-prs.ts:pollPrs`). So while a session's PR rows are on screen in the list, the list sends that session the same "PRs tab is shown" report the session's own pane sends (`herdr/src/look-reports.ts`). That report only speeds up PR reads. It does not count as looking at the Status.

A delegate session records its questions and tasks in the session that started it (`withoutNewAsks` in `core/domain/ledger-update.ts`). So its asks show under that parent, as they do today. The list finds the parent from the delegate terminal's `parent` in `terminals()`. The delegate's own heading nests under its parent's heading with a connector, and shows only its findings.

### States a session can be in

Each state says what is true and what the person can do. No state shows old rows as current.

| State | When | What shows |
| --- | --- | --- |
| Starting | The terminal carries `inbox.session`, its program is an agent, and its file has never been read. | "Starting…". "The agent shows its inbox here after its first reply." |
| Machine loading | herdr-core says the machine is loading, as for every machine when the app starts. | The sessions the list last saw on that machine, muted, with "Connecting to m2…". They never count as "Nothing needed". |
| Can't reach the machine | herdr-core says the machine is unavailable, or its reads fail for 30 seconds. | "Can't reach nuc" in the error tone. "Not read since 3:42 PM. This is what it showed then." Its rows draw muted, with no buttons. |
| Can't read | The file's format is newer than this look's, or the file is refused. | "Can't read", with the text the session's own pane shows, such as "The inbox on devvm-2 is newer than this panel. Update the inbox here to read it." |
| Ended | The terminal still carries `inbox.session` but is back at its shell, as after a host that did not exit cleanly. | It moves to the "ended sessions" fold. Its open rows draw muted, with no buttons, until the terminal closes. |

A session the list has read whose file then goes missing, as while its host exits, leaves the list. It never reads "Starting…" again.

A read must tell Can't reach apart from Can't read. Today `readSessionFile` and PR #1324's `Place.read` turn both a failed remote read and a bad file into `refused`. The list needs `Place.read` to return a separate `unreachable` result.

The list keeps each machine's last-known sessions while herdr-core says it is loading or unavailable. Whether `terminals()` keeps an offline machine's terminals is not yet checked. Check it with m2's core stopped before building.

The header line counts what is true now, as "3 sessions need you · 8 waiting", and adds "· 1 can't be read now" when any session is unreachable, unreadable or loading. It never says "Nothing needed" while a session cannot be read. When the window shows again after it was hidden, the list reads every session at once and shows how old each read is until the new one lands.

## Presses

A press on a row acts in that row's session, through the press path the session's own pane uses:

- A session on this computer: the press file in `<app home>/inbox/presses/<session id>/` and the `inbox.press` wake label, as today.
- A session on another machine: the same file and label on that machine, through the `Place` type that PR [#1324](https://github.com/petekp/inbox/pull/1324) adds to the Herdr look. The list calls `Place.io` and `Place.read` only, so it does not depend on how #1324 lands.

Each session in the list has its own press queue and controller state, keyed by session, as `herdr/src/controller.ts` already keeps them for sessions the pane left. Press feedback follows the rules in AGENTS.md "Presses". A press's row reads "Sending…" at once. While it is out, the list checks the pressed session's file every 2 seconds and reads it only when it changed.

Each row offers the actions its host takes, from the session's `remoteActions`, as the session's own pane does. The list and the pane gate the same row the same way.

The list and the session's own pane keep separate press queues, since each is its own copy of the mod. A press shows its feedback at once in the view it was pressed in. The other view shows the result after the host's next publish.

A press to another machine must never look failed and then apply later. PR #1324's remote press calls read a failed check as "the host took it" (`isGone`, `claim`), and a host applies a press file for up to 24 hours (`PRESS_LIFETIME_MS`). The list needs three things before it sends remote presses:

- Each remote call returns taken, not taken or unknown, and a failed call is unknown.
- A press file to another machine carries its own expiry of 2 minutes, which a host reads before applying it.
- A press whose outcome is unknown says so on its row: "m2 didn't answer. This answer may still reach the agent when m2 is back." A host too old to read the expiry gets the same line.

Opens and copies run on this computer, as in PR #1324. A web address whose host is the other machine, such as `localhost:3000`, is copied, not opened, since it names that machine.

Rows need keys unique across sessions. A row's key in the list is the machine, the session id and the row id, as `m2/7f3c…/q-12`. The session's own pane keeps its keys.

## The principle change

`docs/principles.md` says "One session at a time … Views across sessions come later." This feature is that later view. Proposed wording for that tradeoff:

> **Each session keeps its own inbox, and one list shows them all.** Each session has its own inbox and Status. A coordinator shows its children's asks as its own and rolls up their work. The all-sessions list shows what waits on the person in every session at once, each item under its session's name. It is a second view of the same rows, with the same words, actions and states, so a press in either view acts on the one row. The Status stays with its session: the list shows the goal, and reading it does not count as looking at the Status. A question's earlier answer can come from any session, project or host, and shows only on the person's own row.

Principle 4 says "a row in one list never shows up in another", and "What we reject" lists "the same thing shown in two places". Proposed addition to principle 4: "The all-sessions list is a view across sessions, not another list. It shows each session's rows again, under the session's name, and a press there acts on the same row." Proposed change to the rejected item: "The same thing shown in two places within one view."

## Parity record

The feature gets the `FeatureId` `all-sessions-list` in `core/domain/client-features.ts`, with an entry in each `core/domain/clients-<id>.ts`. [The other looks](all-sessions-list/other-looks.md) gives each entry and its row for "Differences on purpose".

## Build order

1. A shared view in `core/view/` that takes several read sessions and gives the list: parts, headings, rows with list keys, the PR dedupe and the delegate nesting. Every look calls it.
2. The Herdr look's reads and the B pane, with the press path above.
3. Publishing outside Herdr and the All tab in the other looks, as their page says.

All three ship in one release. The order only says what depends on what.

## Checks before it ships

- Measure draws with `herdr-app check` probes on m2, and reads in a live run on m2, as [Reads and discovery](all-sessions-list/reads.md) says.
- Each look draws the list from the shared view, in the plan's order. The look contract tests cover the new view.
- Live: two sessions on this computer and two on a remote machine, one of them unreachable, one ended, one from an older host. Press an answer in each reachable session and see it land.
