# Files: the Herdr look's Group and All pages

Part of [the look map](../looks.md#files), beside [the Herdr look's files](files-herdr.md).

A Group page draws a supervisor, a root session with a live session under it other than a delegate, together with the sessions under it. The All page also draws sessions unrelated to it. These files find those sessions, draw their pages, and send and settle the presses made there.

| File | Role |
| --- | --- |
| `herdr/src/fold-all.ts` | Herdr adapter. `isScopedFold` and `scopedFoldsIn` name the sections a Group or All page folds behind a heading, and `scopedFoldAll` applies a fold-all, by key or by an Option-click on a section, to the ones the page draws. `foldClickOpens` says whether an Option-click on a fold opens every fold or folds them all. |
| `herdr/src/scope.ts` | Herdr adapter. `scopeView` follows the focused session unless the pane pins a scope. Supervisors open on Group. `footerSummaryOf` supplies ask counts and links to ancestors. |
| `herdr/src/scope-keys.ts` | Herdr adapter. Handles section folds, selection, replies and navigation between scopes. |
| `herdr/src/herdr-provider.ts` | Herdr adapter. `HerdrProvider` discovers labeled Inbox terminals, keeps a terminal per session, picks its parent with `sessionParent` from terminals running an agent, like routing, reuses `Place.read` (`REMOTE_SUM` skip) with bounded concurrency, keeps last-known offline state, and holds the one read and press queue of each session, which its own page and the Group and All pages share. `send` sends a press to its session, and refuses one whose session ended, left the list or can't be read. `apply` sends a press from the Group or All page with a 2-minute expiry. Its queue keeps how it ended only when the caller takes it, as a sent reply's tracker does. |
| `herdr/src/entry-reads.ts` | Herdr adapter. `keepRead`: keeps what a read of a session gave, builds its view, ends the presses it answers, and says what changed. |
| `herdr/src/provider-summary.ts` | Herdr adapter. `summarize` sets a session's Group and All summary from its last usable read, with Mark presses still out drawn applied. A file it cannot use, such as a torn one, keeps the last asks on screen. |
| `herdr/src/draw-scoped.ts` | Herdr adapter. `drawScopedScreen` draws a scoped tab or page section and records each action and reply target. |
| `herdr/src/draw-all.ts` | Herdr adapter. `drawAllScreen` puts grouped asks above active sessions, with folds for PRs, findings and quiet sessions. |
| `herdr/src/draw-scoped-ask.ts` | Herdr adapter. `askRowBlock` draws one scoped ask as a `RowBlock` for both the Status tree and the Asks tab: closed on one line, open with its context, recommendation, option buttons and reply field, plus press feedback. |
| `herdr/src/draw-scoped-buttons.ts` | Herdr adapter. `plannedButtons` draws a scoped row's buttons from the shared scoped plan for asks, findings and PRs, and registers what each press does. A button dims only while its own press is out. `rowPreconditions` gives the row-version check a press carries. |
| `herdr/src/draw-scoped-tree.ts` | Herdr adapter. `drawScopedStatus` draws the rows from `scopedStatusRows` with ancestor `'past'` strokes, `'mid'`/`'last'` branch connectors, `'down'` trunks, delegates, and ask rows from `askRowBlock`. `bannerBlocks` puts a page's notices at the top of its list. |
| `herdr/src/resume-all.ts` | Herdr adapter. `ResumeAll` holds the scope's Resume all press and sends each session its own Resume through `HerdrProvider.apply` at once. Each refused Resume goes in the press errors under its row, and it stamps when the result first drew so the result shows for `SETTLED_MS`. |
| `herdr/src/scope-controller.ts` | Herdr adapter. Coordinates scope, provider refreshes, section links, selection and replies. `viewFor` changes nothing, and a draw or `track` in `main.ts` keeps the scope it settled on. When a row disappears, selection moves to the next row, or the preceding row at the end. A change of the Group or All page shown counts as a move. |
| `herdr/src/scope-context.ts` | Herdr adapter. The context the scope controller runs with, and what the look's host does for its buttons. |
| `herdr/src/sent-replies.ts` | Herdr adapter. A reply sent from a Group or All page keeps its draft until its session shows how it went, by the single-session looks' rule, `replyFate` in `core/view/ui-controller-reply.ts`. A reply that arrived lets the draft go. A refusal, a stale press or a press taken back keeps the draft and opens its field again, with why, unless the person moved, used the list or left the page. |
| `herdr/src/scoped-open-here.ts` | Herdr adapter. Runs a Group or All row's opens on this computer, and keeps how they went for the row. |
