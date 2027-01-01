# Files: All sessions in the Herdr look

Part of [the look map](../looks.md#files), beside [the look's pages](files-herdr-scope.md).

These files draw All and hold it still while the person looks at it. `core/view/still-page.ts` has the rules. The last file picks the tab a session's page opens on.

| File | Role |
| --- | --- |
| `herdr/src/fold-all.ts` | Herdr adapter. `scopedFoldsIn` names the folds among the blocks All draws: the rows past three, the steps left, the Quiet line and a project's sessions. `scopedFoldAll` applies a fold-all to them, by key or by an Option-click on one. `foldClickOpens` says whether an Option-click on a fold opens every fold or folds them all. |
| `herdr/src/draw-all.ts` | Herdr adapter. `drawAllScreen` draws All: the notices, the Resume all line while two or more turns stopped on an API error, the projects, then how many sessions are not read yet. Before the page has shown once, while sessions are not read, it draws one line that says so, for three seconds at most. |
| `herdr/src/draw-projects.ts` | Herdr adapter. `projectsItems` turns the projects of `projectsPage` into blocks, each with whether the cursor stops on it: a name, its goals, their rows, the steps under way and the folds, or one line for a project that needs nothing. |
| `herdr/src/draw-unsent.ts` | Herdr adapter. `unsentBlocks` draws a line for each session that holds a message for the person's next one. A press on it, or enter, opens that session's page. `withUnsentLines` puts those lines on a coordinator's empty Asks, in place of its text. |
| `herdr/src/project-block.ts` | Herdr adapter. The blocks only All has: `ProjectBlock`, a project's name, `GoalBlock`, a goal with its bar, and `WorkBlock`, one line about work. |
| `herdr/src/paint-project.ts` | Herdr adapter. `projectEl` paints a project's name, `goalEl` a goal with its bar at the line's end, or under the goal in a narrow pane, and `workEl` a step under way, a project that needs nothing or a session of one. Each is one press over its whole line. |
| `herdr/src/still-all.ts` | Herdr adapter. `arrangedPage`: All as a draw shows it, arranged anew or held still, with the button for the rows that wait. A row that holds still reads its session as it was when it was drawn. `closedElsewhere` draws a row or PR that closed elsewhere as done, with nothing to send. `newNoticeOf` gives the button for a notice that came since. |
| `herdr/src/notice-banner.ts` | Herdr adapter. `NoticeBanner`, a notice as All draws it, and `withEnded`, which marks the ones on show that are over since. A marked notice keeps its height, turns muted and, in place of what to do, says "Working again". It says that it is over when a session it names closed or has no inbox that the look has read, and "There is still a problem.", with no check mark, when one still has a fault. |
| `herdr/src/still-list.ts` | Herdr adapter. `StillList`: what holds All still between two visits, which are the page it was arranged from, the rows the person pressed and whether each press has brought its change, the new row or notice they asked for, and until when All, and the list of projects, wait for the first reads. |
| `herdr/src/paint-new-rows.ts` | Herdr adapter. `newRowsEls` paints the button for the rows that wait, over the end of the list, with an arrow to where the first of them goes. It keeps one line and cuts a long project name. |
| `herdr/src/read-wait.ts` | Herdr adapter. How long a page waits for the reads that start as the pane comes back into sight, and whether a time has passed. |
| `herdr/src/opening-tab.ts` | Herdr adapter. `OpeningTab` picks the tab a session's page opens on, before the page draws one: Asks while a row waits there or in a session it runs, else Status for a session that runs others, else the tab the person left. It picks again while the pane is hidden for over a minute. `readRunsUnseen` reads a session the hidden page's session runs when its file changes, so the pick knows what waits there. |
