# All sessions, by project

Status: building. Pete picked this design, "Goals first", on 2026-12-28 for [#2070](https://github.com/petekp/inbox/issues/2070).

## What the person gets

All sessions shows each project once. A project that needs them shows its goal, how many of its steps are done, and each decision with the step it holds up. They answer there. A project that needs nothing takes one line.

From top to bottom, a project that needs the person has:

1. Its name, with a › only when it has one session or coordinator to open.
2. For each coordinator, and each session with no coordinator, the goal, with the goal bar at the end of the line. Pressing the goal opens a list in place, "Left:" with the steps left. When rows on the page already name some of them, it reads "Also left:" and names only the others, so no step shows twice. In a project with several goals, the session's name follows with a ›, which opens its page. A goal with nothing to list takes no press.
3. The rows that wait on the person. A row that holds up a known step has "Holds up:" and the step under its title. A title shows whole while its row is closed, since the person decides here without opening it. A question is 200 characters at most. The step's name takes up to two lines. A stopped turn names its session when the project has several.
4. A line for each step under way that no row holds up.

A block of rows shows at most three, then "2 more open", which opens the rest in place. These rows show past that limit too: one they just settled, one with an open reply, one whose press failed or may be lost, and one that Undo brought back. A row that has shown above the line stays there until the person comes to the page again, so none goes out of sight as they read. A row stays under the line while the line is open, also when one above it goes, so a press never moves the row it is on. When all the rows under the line are settled, it reads "2 more".

A › at the right edge of a line in the list opens a page. A › after a line's words opens a fold in place and turns down when open, as every fold in Herdr does.

## Data

The page needs these things, which a session's summary does not say today. All are additions, so `format` stays 1. `docs/for-other-tools.md` lists them.

| Field | Type | Holds |
| --- | --- | --- |
| `repo` | string or null | The repository, as `owner/name` on GitHub and `host/group/project` on GitLab. Null with no such remote. |
| `steps[]` | `id`, `name`, `state` | The steps of the goal in the order Status draws them, without dropped ones. `state` is `done`, `under-way` or `to-come`, as the goal bar has it. Empty while the goal has no steps yet. |
| `asks[].steps` | list of step ids | The steps left that a question or task holds up, itself or through work that serves them. |
| `delegates[].step` | step id or null | The unfinished step a helper's work serves. Null when the Status links it to none. |
| `delegates[].since`, `delegates[].endedAt` | number, number or null | When the helper began that work, and when it ended. |

`core/remote/summary.ts` writes them, from `s.place.repo` and from `goalPage` in `core/view/status-goal-page.ts`, so the page and a session's own Status never disagree. `asks[].holdsUp` keeps its meaning: the names of the work a row holds up.

Herdr builds each summary itself from the session's saved file, so it has the steps of a session whose host runs an older Inbox. `repo` is absent there when that host never saved it. Exact builds the summaries of Herdr and Codex desktop sessions itself and reads the rest from the files that hosts write. In those files every new field can be absent.

## Rules

A new shared module in `core/view`, `projects-page.ts`, owns the rules below. It takes a `ScopedView` and the order last shown, and returns projects, their goals and their rows. A look only draws them.

**Which project a session is in.** `isCoordinator` in `core/view/scoped-cards.ts` says which sessions are coordinators. A coordinator is always in the project of its own repository, also when another one runs it. So is a session no coordinator runs, or whose coordinator ended. A session a coordinator runs is in the project of the nearest coordinator above it, also when it works in another repository, since its work serves that goal. A coordinator that another one runs gets its own project only when its repository is known and differs. In the same repository it stays under the goal of the one above it. Sessions that ended or are not read yet are skipped, and the sessions under them pass to the next one above.

**A session with no known repository.** It takes the repository another session gives for the same folder on the same machine. Otherwise it is in a project of its own, under the session's name. This covers an older summary, a folder with no such remote and the home folder. Two worktrees of a repository with no remote are two projects.

**Sessions not read yet.** A session joins a project once its first read lands, so none moves between projects. The first time the page opens, it shows only that it reads the sessions until all are read, or for three seconds. After that it says how many are left. `degradedBanners` still names an unreachable machine, and `canSayNothingNeeded` still decides whether an empty page may say that nothing waits.

**Names.** A project is named by its repository without the owner. A GitLab project is named by its last part. The rest follows in muted text only when two projects on the page share a name.

**Goals.** Each coordinator, and each session with no coordinator, shows its own goal. The page never writes one for the project. With no steps, there is no bar, and one line says what the session does now, from `sessionSentence`. With no goal either, that line stands alone. It is left out when it only repeats the goal. A session a coordinator runs has no line of its own while nothing in it waits. The coordinator's page lists it.

**Rows.** They are the questions, tasks, stopped turns and open dialogs, and each helper or coordinator that waits in its own terminal, from `blockedAgentsOf`. A helper with no session of its own is a row under the coordinator that started it.

**What a row holds up.** A row of the session that has the goal names the steps in `asks[].steps`. A row of a session under it, at any depth, names the step of the helper that leads to it. `teamOf` in `core/view/steps-team.ts` has that rule for a coordinator's Status: it matches by terminal and leaves out a row from before the helper's work or after it. The two pages share it. A stopped turn, an open dialog and a waiting helper hold up a step this way too, so the row says why the bar marks that step. With no match the row has no such line.

When the session that has the goal stops, or waits at a permission or another dialog, it holds up its own steps under way. A step that a helper still works on is not held up. A summary lists at most 12 helpers, finished ones dropped first, so a row under a 13th can lack the line.

**The bar.** It uses `GoalBar` and its colors from `core/view/goal-bar.ts`. A step is held while any row on the page holds it up, by the rules above. When the last such row closes, the segment goes back to its own color and the step's line appears.

**Steps under way.** Each has a line, unless a row holds it up. The dot is filled while the session or one it runs works, and hollow otherwise.

**Quiet sessions.** In a project that needs the person, sessions with no open work are behind one line, "Quiet", which opens in place. A session that finishes while the person is on the page keeps its place until they come again. A project that needs nothing is one line: a dot, its name, and what its busiest or latest session does now. A session that does not answer has "unreachable" or "can't be read" after its name, and is never called idle. When a session that a coordinator runs does not answer, the goal's line names it, as in "unreachable: Tides". It opens that session's page, or lists its sessions in place when it has several.

**Order.** Projects with a stopped turn, a permission, an open dialog or a waiting helper come first, then those with questions, then tasks, then PRs, then those that work, then the rest. The newest row breaks a tie. The page sorts only as the person comes to it. Until they come again, `keepsShownOrder` holds the order, and a project that needed them stays open after its last row closes, so Undo stays in reach. In between, only the person's own presses change which rows show. A new row, or one whose words changed, waits behind a button that names its project, and a row that closed elsewhere stays, marked done. `core/view/still-page.ts` owns that.

**Apps.** The app's name follows a goal only when the page's sessions run more than one app and the project has several goals.

**Resume all** stays as a line above the projects while an API error stopped two or more turns.

### What leaves the page

- Finds. Each session's own page and each coordinator's page have them.
- PRs that wait on nobody, which those pages have too. A PR with a conflict, a failed check or open review comments stays, as one row under its project after the questions and tasks, with what today's row on All says and does. [#1950](https://github.com/petekp/inbox/issues/1950) replaces that row. A PR ready to merge becomes a row by the rule in [#1950](https://github.com/petekp/inbox/issues/1950): the agent asked, or a day has passed. That rule needs the time a PR became ready, which nothing saves yet, and it applies to every page with Asks. So it belongs to that issue. Its rows then show here with no change to this page.
- The groups of asks, Active, and the Quiet fold for the whole page.

A permission row still says where to answer. Allow and Deny are not part of this work.

### Where it differs from the picture Pete picked

- Idle sessions of a project that needs the person are behind one "Quiet" line. The picture gave each its goal, but it had few. In a set of 45 they would push the decisions off the screen.
- The picture had a PR ready to merge as a row. That waits for #1950.

## Looks

| Look | Has the page | Change |
| --- | --- | --- |
| Herdr | Yes | Draws `projectsPage`. It lists the sessions in Herdr's terminals, of any app. |
| Exact, web and iPhone | Yes, as a scope with four tabs | The scope All sessions draws one page with no tabs. It lists the sessions of Herdr and Codex desktop, and those whose hosts write summaries. A single coordinator's scope keeps its tabs. |
| Terminal, desktop, Codex, omp, Antigravity's own pane | No. Each draws one session | None beyond writing the new fields. |

### Herdr

The page replaces the list and the cards All had, and their code is deleted. What `core/view/scoped-cards.ts` shares with a coordinator's page stays, and so does `sessionSentence`, which the new page uses. A coordinator's page takes its groups of asks from `ScopedAskGroup` in `core/view/scoped-groups.ts`.

Lines under one goal are 30 pt apart, two goals 40 pt and two projects more, from `ITEM_GAP_PT`, `GOAL_GAP_PT` and `SECTION_GAP_PT` in `core/view/layout.ts`.

Rows use the drawing of today's rows, `askRowBlock`, so answers, replies, Undo and errors behave as they do now. They leave out the goal that `askRowBlock` adds as context, since it stands above them. The goal bar uses `paint-goal-bar.ts`. In a narrow pane the bar goes under the goal.

A draw has 50 ms. `near-view.ts` already draws only the blocks near the view, so each new kind of block needs a known height there.

### Exact

The helper runs `projectsPage` and sends its result as lines, as it does for Status today. The wire gains the goal, the bar and the project of a line, so `VIEW_SCHEMA` changes. The helper must pass `terminals` to `buildScopedView`. Without them it cannot match a helper's row to a step. It keeps the shown order for each viewer.

[A coordinator's page in Exact](exact-inbox-cards.md) plans the page of a single coordinator.

## Pull requests, in order

1. The summary fields, with `docs/for-other-tools.md` and its test. Merged as [#2239](https://github.com/petekp/inbox/pull/2239).
2. `projects-page.ts` and the Herdr page, with the two old forms deleted. It builds on the slides of [#2234](https://github.com/petekp/inbox/pull/2234), which is merged.
3. Herdr's button "New from Harbor ↓", with All held still while the person looks at it ([#2286](https://github.com/petekp/inbox/issues/2286)).
4. The Exact page, on the web and the iPhone. Waits for the `web-row-moves` branch, which changes `inbox-rows.contract` and `app.contract`.

[#2173](https://github.com/petekp/inbox/pull/2173) changes how Status draws steps. No part waits for it. Whichever merges second checks that `steps[].state` still matches the bar.

## Checks

- Rules: tests of `projectsPage` for each rule above, a summary without the new fields, and the order while the person reads.
- Pictures from the real Herdr app: 45 made-up sessions, dark and light, narrow and wide, with frames of answering a row, opening a goal and opening "2 more".
- Frames: the measure from `all-page-frames`, with its set of 45 sessions and its pass bar. The page must miss no more frames than `next` does on the same machine, for opening it, leaving it and scrolling it.
- Exact: the same states on the web and in the iPhone simulator, with no installed app touched.

## Risks

- A wrong goal or step misleads more here than on a session's own page. The page shows only what each Status says, so a fix belongs in the Status.
- The sessions of a coordinator that works across repositories all show under the coordinator's project. A person who looks for the other repository finds no heading for it.
