# Herdr navigation stack

Status: building

The Herdr pane shows one page at a time from a stack: All sessions, then a session, then a session it runs. Each page has one bar with the pages above it, the page's name and ?. A press on a page above opens it. On All, the bar also has a button that opens the inbox of the terminal the person is in. On another terminal's session, the name is a button that goes to that terminal. Pressing a session's name opens its inbox in the pane. A coordinator is a session that runs other sessions, and its page also holds what they have. This replaces the footer, the page of a coordinator's group and the "This session" link. Only the Herdr look changes, since the other looks show one session.

## The state

A new file, `nav-stack.ts`, holds the stack and makes no Herdr calls:

```ts
/** The session page a press opened. */
type OpenedSession = {
  key: SessionKey
  /** The sessions above it as it opened, root first, which stay above it once it ended. */
  above: readonly SessionKey[]
}

type Stack = {
  /** `home` is the followed terminal's page. `all` is All, after the person went there. Else it is an opened session. */
  at: 'home' | 'all' | OpenedSession
  isHelpShown: boolean
  /** The session the person came back from, which All or a coordinator's page highlights. */
  leftKey: SessionKey | null
}
```

The pages are worked out from this and the live sessions each time they are read:

- With `home`: All, the live ancestors of the followed terminal's session, then that session.
- With `all`: All.
- With an opened session: All, its live ancestors, then that session.

So the pages above a session are the sessions that run it, wherever it was opened from. A parent whose label arrives late joins the path, and a new session in the followed terminal replaces the old one, with no event of their own. The page of an opened session that ended keeps the sessions that ran it as it opened. A session under the top page is left out while it is ended or its file can't be read, and comes back when that changes. One that no read has reached yet stays, since its label gives its name.

A session is named by its `SessionKey`, which holds its machine. On another machine its page and press queue are also named by its app home, since two terminals there can run one session id under two. The followed session's key comes from its terminal's own labels, since the provider keeps one terminal per session.

### What each event does

| Event | The stack |
| --- | --- |
| The pane opens | `home` |
| A session's name is pressed on All or a coordinator's page | At that session, or `home` when it is the followed terminal's |
| All's button for the terminal in front is pressed | `home`. The way back finds All scrolled where it was, with `leftKey` as any other |
| A page above is pressed in the bar | At that page, and `leftKey` names the session left |
| Back | The same, at the nearest page above |
| ? | Help shows over the page, or closes |
| The person focuses another terminal in the tab, with All shown under `all` | No change. All's button names that terminal's session |
| The person focuses another terminal in the tab, otherwise | `home`, Help closed |
| The person works in another tab for a second or more | The same as focusing another terminal, so the pane shows its own terminal's session when they come back |
| The followed terminal closes, so the look follows another | No change to the stack. Only a page of `home` changes |
| **Go there** is pressed | Herdr focuses that terminal's pane, and the focus does the rest. A terminal with no pane opens over the tab, and the page stays |
| The top session ends, can't be read or leaves Herdr's list | It stays on top with today's message for that, and no button that presses. The followed terminal's session stays until the person focuses another terminal or a new session starts there |
| The followed terminal has had no session since it took focus | `home` is All alone |
| A session starts in the followed terminal while a reply is open on All | `all`, so the person stays there, also once the reply closes |
| The person works in another tab while a reply is open | No change, also once the reply closes. The next visit to another tab counts again |
| The followed terminal's session gives way to a new one, or that terminal closes, while a reply is open on its page | The page gives way, since its session is gone. The rest of the words press no button on the new page |
| No session is live anywhere | Today's message page, such as "No inbox in this terminal" |

All under `home` is not a choice. After a stop at a plain terminal, the next terminal with a session shows that session.

All is not drawn above a page when it would show no session but this one.

### The bar

- A page above draws its name in muted text with a › after it, and the page's own name keeps its weight. The names carry no count.
- In a narrow pane the names between All and the page shorten first, then go into one …, the highest first. The … opens the lowest page it stands for. In the narrowest panes the … goes too, so the page's own name keeps a few letters, and backspace still goes up one level. All always shows.
- All's button draws at the right, before ?, with the name of the followed terminal's session and a ›. It draws only while that session is live and can be read. A long name is cut. In a narrow pane the title "All sessions" shortens to "All", so the button keeps room for a name.
- A page with fewer pages above it than the last slides back, as a press on a page above does, over however many levels. Any other page slides in, as All's button and a session's line bring it.

A press on the bar, a tab or a session's name acts only while the page it was drawn on is on top. So two quick clicks do not go back two pages. Go there is not held to this, since it goes to the terminal of the page it was drawn on.

A move that comes due while a reply is open is dropped, not put off. A page that moved as escape closed the field would take the next key on another session.

When a row closes while the person types on it, or its session ends or its file can't be read, its field goes. The keys then do nothing until the person presses escape or clicks, so the rest of the words press no button. A line under the tabs says so. When the keys were in a terminal, they stay there.

### Keys

- `backspace` goes back, and `enter` opens the session of the selected row on All, or of another session's row on a coordinator's page. Today `enter` does nothing on a selected row there: the look handles no such key, and no row button has it as its hotkey. In an open reply field both keys go to the field, as today. The keys Herdr binds by default all use cmd, ctrl, alt or a function key, so both reach the look.
- `.` presses All's button for the terminal in front. Every letter can be a row's key and the digits are tabs, and in a shell `.` names the folder you are in. It does nothing where the button does not draw.
- 1 to 4 open Status to PRs on every session page. No number opens All, which `backspace` reaches.
- ← and → move between the tabs of one page. They do nothing under Help, which is a page with no tabs. Escape closes Help, and elsewhere returns to the terminal, as today.
- A session with no ask or finding has no row to select, so only a click opens it from All.

## One path for a session page

Today the look can hold one session twice: in `main.ts` for the followed terminal, and in `HerdrProvider` for the lists of several sessions. Each copy has its own read and press queue. A new `SessionPage` replaces the copy in `main.ts`. It holds a session's controller state, view cache, field and tab, and takes the read, place and queue from the provider's entry. `main.ts` draws the page on top, whichever session it is. The provider keeps the entry of a session that left Herdr's list while a page or a press still needs it.

### Reads

One `readOne(key)` in the provider replaces both readers. The folder watch, the 2 s and 10 s rereads and the 3 s refresh all call it, behind one gate, so an older read cannot replace a newer one. When a file changed, it keeps the read, restarts the waits of presses whose machine came back, settles the queue, and tells the session's page. The page then gives its controller the `read` event and builds its view, all in that task.

A page's first draw uses the view the provider already built, so a page move waits on no build. A page under the top builds no view until it shows again. Reads after a press on All leave an unchanged session's read as it is. Today they read every session in full.

### Presses

A press must reach the session it was drawn for:

- A draw gives its handlers the `SessionPage` it drew. A press keeps that page through its task, so a page move between the draw and the click changes nothing.
- The file's folder, session and machine come from that page's entry, and the terminal to wake from its file, as today.
- Both paths number their presses from 1 today, and `takeEnded` hands every end to one caller. With one queue, a session page would take the end of a reply sent from All. So each press names its owner, the page that sent it, and an owner takes, refuses and forgets only its own.
- A press is refused, with the reason on its row, when its session ended, left Herdr's list or can't be read now. `HerdrProvider.apply` sends to an ended session today.
- A press compares its row with the session as its host published it, with no held rows, when it is sent and when it settles. The two paths differ in this today.
- What each path sends stays the same: a press on another session's row adds the two-minute limit for another machine, and only a session page sends holds and runs opens.
- A Status look and a shown-tab report carry the page they were made on. Today they go to the machine and folder of the session shown at the next check.

### The lists of several sessions

`ScopeController` holds one selection, field, set of drafts and set of folds. All's list, and the list of the sessions under each coordinator, get their own, made with their page. A draft belongs to the page it was typed on, as today, so one typed on a coordinator's page for another session does not show on that session's own Asks. A list drops a draft once its session id is listed under another app home.

## The pages

- All draws a card for each coordinator with up to three rows that wait, the other sessions, PRs, Finds and Quiet. A card's header, and the line that says how many more rows wait, open the coordinator's page. A heading that names a session is pressed whole and opens it, and so is any other session.
- A session with a live session under it, or with the coordinator label, has a coordinator's page. It opens on Asks while something there waits, else on Status, which ends with the sessions it runs. They follow under one heading, Sessions, the ones that wait on the person first. A session the Status shows under a piece of work opens from its row there and is not listed again. Asks, Finds and PRs add what every session under it has, after its own rows, and each such row names its session. Stopped turns, open dialogs and blocked helpers lead Asks.
- When a session starts running others, their rows join its tabs and the tab shown does not change. When the last one ends, its rows leave. A row with an open reply stays until the reply is sent or closed.
- Another terminal's session has a ↗ after its name in the bar, and the two are one button that goes to that terminal.

A page's list keeps its scroll through a scroll handle. gpui-kit gives no way to set an offset and asks for handles to be made in `init`. So the look makes a fixed set: All, Help, and four tabs for each of eight sessions. A ninth session on the stack takes the set used longest ago, and that page opens at its top.

## What is deleted

- `footerEl`, `zoomedHeaderEl` and their cells. The goal shows on Status.
- The pane's saved scope and the footer's summary of it. Help reads its lines from the stack, and `background.ts` reads which ages to turn from the list shown.
- The `scope` pane prop. No host, layout or script in the repo sends it.
- `preferSingleSession`, `activeSupervisorKey`, `isReadPaused`, both Help flags, and `left` and `queues` in `main.ts`.
- `showSessionTab`, `showGroupTab`, `showAllTab`, and the branches of the two key files for lists of several sessions, which become one.

`core/` keeps its scoped views, which draw All and what a coordinator's page adds.

## The PRs

Each PR also updates the docs its change makes untrue: `docs/looks/`, `docs/herdr.md`, `docs/principles.md` and `GLOSSARY.md`.

1. One `SessionPage` on the provider's read and queue, with everything under "One path for a session page". Nothing looks different.
2. The stack, the bar, back, Go there on another terminal's page and the keys. The footer and the page of a coordinator's group go.
3. All and a coordinator's page draw only the blocks near the view.
4. Page moves slide.

### Drawing only the blocks in view

gpui-kit's lazy lists throw when a row holds a click handler, and these rows hold several. So the look leaves blocks out itself, in `herdr/src/near-view.ts`, and draws a space as tall as they were. It draws the blocks within one screen of the view, an open row, and any block that moves.

- The first draw of a page, or at a new width, shows only the blocks in view, so it is short. The next draws add the blocks around them and measure the rest a few at a time.
- A block above the view that is new or reads differently is drawn at once, so the rows on screen do not shift later. At a new width the blocks above the view are measured a few at a time too, so those rows can shift for a few draws.
- While blocks open or close, the blocks under them are drawn when any place they pass through is near the view, so no blank space shows as they rise.
- A block's age does not count as a change, so a minute that passes draws no more blocks.
- Heights are kept for each page, so going back opens the list where it was.
- A wheel move and a drag of the scroll bar both reach the look, which draws again before the view gets to a space. A drag comes through `on_window_mouse_move`.

With 40 sessions and 139 blocks on All, in the `inbox-ui` VM on an M2 Pro, before and after:

| Draw | Before | After |
| --- | --- | --- |
| First draw of All | 50 ms | 21 to 24 ms |
| First draw on going back to All | 45 ms | 21 to 35 ms |
| Later draws, at rest or scrolling | 39 to 45 ms | 26 to 38 ms |
| Draws around a change of the pane's width | 41 to 52 ms | 30 to 44 ms |

These times do not cover a minute that passes, or a section that folds or closes. Herdr stops a draw at 50 ms. In one run of scrolling and width changes it stopped 5 of 39 draws before. In three such runs after, it stopped none of 344. About 15 ms of each draw goes to work on every block of the list, mostly in `moveRows`, which leaving blocks out does not shorten.

### The slides

The new page comes in from the right over 260 ms while the old one moves a quarter of the width left. Back is the reverse. A 1 px line runs down the leading edge of a page over another. Herdr runs the `left` transition itself, so a slide needs three draws of the pane: at its start, at its end, and without the old page. The new page is worked out before the slide starts. It is worked out again during the slide when something it shows changes, as when the session's file has been read. `herdr/src/slide.ts` holds the rules.

A page keeps its box for as long as it shows, so a slide turned back partway starts from where the pages are. A page opened again before it has left keeps its place in its list. One opened after it left starts at its top. A page opened while another still slides out comes in over it, and the other goes on leaving.

The old page keeps the row views it had on screen, so Herdr draws none of its rows again. A cover over it takes its presses and scrolls. A reply field open on it shows its text until the page is gone. The draft stays, and Reply shows it again.

Each draw of the pane holds up a frame or two of the slide. So a page that slides in begins with only the rows in view, and filling in the rest by itself waits for the slide to end. Each page keeps its own row sizes and list height until then, so a slide turned back measures nothing again. A terminal change does not slide, and neither does a page worked out in the short form after Herdr stopped a step. A pane that comes back into view drops the old page before it draws, so no slide plays then.

Herdr tells a mod no reduced-motion setting. On a Mac, `defaults read com.apple.universalaccess reduceMotion` gives it. The look runs that when it opens and each time Herdr's window gets focus back, since the setting changes in another app. With reduced motion on, pages swap at once. A setting that was never set reads as off. A read that fails keeps the last answer.

## Checks

- Presses from a session page, a row on All and another session's row on a coordinator's page, to a session on this machine, one on another machine with the same id, one that ended, and one whose file can't be read. Each test compares every press file written and every terminal woken. One clicks a button drawn before the page changed, and one sends from a page and from All at once. The test with one id on two machines also runs against the code before PR 1. A reviewer that did not write PR 1 tries to send a press to the wrong session.
- Each row of the event table, as a test of `nav-stack.ts`.
- `kept-views.spec.ts` and `view-builds.spec.ts` for a page under another and for the first draw after a move.
- The real app in the `inbox-ui` VM: each page and move, light and dark, at the usual width and at 220 pt, with two-digit counts and long names.
- Draw times on the M2 with 40 sessions: each page, each move, and a fold on All.
- `./scripts/check.sh` on the last commit of each PR.

## Choices the mock did not settle

These three are settled:

1. All has no links that jump to Asks, Active, PRs and Finds. The bar replaces the header that held them, and the sections stay on the page.
2. The Go to session button on a row reads Go there, since the session's name now opens in the pane. This is the Herdr look only, since other looks share the label.
3. A terminal with no session shows All, so "No inbox in this terminal" no longer shows there. All keeps a line at its top only for Codex on its shared background server, since that line says how to fix it.
