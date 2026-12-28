# Owners: a page of several sessions

Part of [the look map](../looks.md#who-owns-each-rule).

| Rule | Owner | Read by |
| --- | --- | --- |
| All by project: which project a session is in, the goals and their bars, which rows show under each and which step each holds up, which steps an opened goal lists, how many lines a title and a step take, and the order that holds while it is on screen | `core/view/projects-page.ts:projectsPage` | The Herdr look's All. Exact still draws `scopedStatusRows` ([plan](../plans/all-sessions-goals-first.md)). No other look draws a page of several sessions. |
| Which sessions are coordinators, which agents wait in their own terminal, how a page of several sessions keeps its order, and the sentence about a session | `core/view/scoped-cards.ts` | The Herdr look's All and a coordinator's page. |
| Which rows a press settled a page of several sessions keeps in place, with Undo or Cancel | `core/view/scoped-settled.ts:settledRowsOf`, from the view of the row's own session | The Herdr look's All and a coordinator's page, through `herdr/src/settled-views.ts:SettledViews`. Exact's page of several sessions passes none, so a settled row there leaves at the press. |
| The notices on a page of several sessions for what it cannot read: one for each cause, with the sessions it names and what to do | `core/view/degraded.ts:degradedNotices` | The Herdr look's All and a coordinator's page. Exact draws only the notice for an unreachable machine, since its bridge gives every source that cause, so a damaged or newer file there reads as a machine it can't reach. A session whose agent has its own inbox gets `/inbox here`; a Codex CLI or Antigravity session, which has none in its terminal, says to read the terminal. Herdr draws the notices as the first blocks of the list (`herdr/src/draw-scoped-tree.ts:bannerBlocks`), so a tall stack scrolls with the rows and the bar stays in view. |
