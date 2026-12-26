# Owners: a page of several sessions

Part of [the look map](../looks.md#who-owns-each-rule).

| Rule | Owner | Read by |
| --- | --- | --- |
| All as a list: the groups of asks and what leads them, which sessions are active, and the order that holds while it is on screen | `core/view/sessions-list.ts:sessionsList` | The Herdr look's All. |
| All as cards: which sessions are coordinators, the order, which rows each card shows and how many more it has, and the sentence about a session | `core/view/scoped-cards.ts:sessionsPage` | The Herdr look's All while `herdr/src/all-form.ts:ALL_FORM` says cards, which it does not yet. Exact still draws `scopedStatusRows` ([plan](../plans/exact-inbox-cards.md)). No other look draws a page of several sessions. |
| Which rows a press settled a page of several sessions keeps in place, with Undo or Cancel | `core/view/scoped-settled.ts:settledRowsOf`, from the view of the row's own session | The Herdr look's All and a coordinator's page, through `herdr/src/settled-views.ts:SettledViews`. Exact's page of several sessions passes none, so a settled row there leaves at the press. |
| The notices on a page of several sessions for what it cannot read: one for each cause, with the sessions it names and what to do | `core/view/degraded.ts:degradedNotices` | The Herdr look's All and a coordinator's page. Exact draws only the notice for an unreachable machine, since its bridge gives every source that cause, so a damaged or newer file there reads as a machine it can't reach. A session whose agent has its own inbox gets `/inbox here`; a Codex CLI or Antigravity session, which has none in its terminal, says to read the terminal. Herdr draws the notices as the first blocks of the list (`herdr/src/draw-scoped-tree.ts:bannerBlocks`), so a tall stack scrolls with the rows and the bar stays in view. |
