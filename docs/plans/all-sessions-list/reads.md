# The all-sessions list: reads and discovery

Status: proposed.

Part of [the all-sessions list](../all-sessions-list.md). This page says how the Herdr look finds every session, what it reads, and how it stays inside Herdr's limits.

## What already exists

- Each host in a Herdr terminal labels the terminal through `hc label`. `inbox.session` names its session. `inbox.status` holds the first waiting ask or the session's focus, and `inbox.needs-you`, `inbox.findings` and `inbox.prs` hold the tab counts (`core/remote/herdr.ts:herdrTokens`). A host that exits cleanly clears them.
- Each host publishes its whole session to `<app home>/inbox/sessions/<id>.json` on its own machine, up to `PUBLISH_LIMIT_BYTES` (1 MiB), the most Herdr's `readTextFile` reads.
- A mod's `terminals()` lists every herdr-core terminal on every machine, with its labels, and is live: the mod draws again when it changes. A terminal on another machine has the address `m2/t7`.
- `readTextFile(path, { on: machine })` reads a file on another machine. `exec(…, { on: machine })` runs a command there. `watchFolder` watches this computer only.
- `machines()` says whether each machine's layout is ready, loading or unavailable.

## Discovery

The sessions are the terminals in `terminals()` whose `inbox.session` label is set. The machine is the address's prefix, or this computer when there is none.

Labels are the source because they are live, cover every machine, and need no read. Listing the sessions folders would also find files that outlive their session, as a crashed host's file does until the 24-hour sweep (`SWEEP_AFTER_MS`). The session registry (`core/runtime/session-registry.ts`) covers only this computer.

A labelled terminal whose program is a shell is an ended session, as `herdr/src/follow.ts` already reads it.

## First draw, before any read

The labels already give each session's counts, its stop and its first waiting ask. The list draws its headings and parts from them at once, as the main page's "What the list shows" says. Each session's rows read "Reading…" until its file is read. So opening the pane never waits on a remote read to show what needs the person.

Two label limits matter for that first draw. A stop clears every count (`core/remote/herdr.ts:herdrTokens`), so `inbox.stop` alone puts a session in part 1. `inbox.prs` counts every PR row, not only those that wait, so a session with only PRs goes in part 2 until its read says more.

## Reads per round

A round runs while the pane shows and the window is visible (`window().visible`). It stops while either is false.

- This computer: `watchFolder` on the sessions folder, as today. A change reads only the changed files that a label names. A read every 10 seconds (`REREAD_MS`) catches a missed change.
- Another machine: one listing every 10 seconds, then reads of only the files the listing shows changed, with `readTextFile(…, { on })`.
- Any machine: a change in a session's labels reads that session's file at once, without waiting for the round. Changes to `inbox.press` and `inbox.panel` are left out, since the looks set those themselves.
- A session with a press out has its one listing line checked every 2 seconds, and its file read only when that line changed.

In a steady state, a round costs one small `exec` per remote machine and no file reads. A turn that changes a session costs one read of that session's file. PR #1324 rereads the whole file of the remote session its pane follows every 2 seconds. The list does not, and that pane should move to the same listing check.

### The listing command

The listing prints one line per labelled session file: its name, size, modified time and inode. Each publish moves a new file into place, so the inode changes on every publish, even within one second at the same size.

- It names only the files the labels name, so it never reads a stale file.
- It checks that each file exists before it asks about it, and prints "missing" for one that does not. A missing file is routine while a session starts or ends.
- `stat` takes different options on Linux and macOS. The look asks each machine once which `stat` it has (`stat --version` succeeds only on GNU) and keeps the answer, rather than trying one and falling back. A GNU `stat -f` reads its argument as a file system.

Its output is under 100 bytes a session.

### Keeping remote work bounded

- One listing in flight per machine, with a 5-second timeout. A round that comes due while one runs is skipped.
- One file read in flight per machine. A newer request for a session replaces its queued one.
- A machine whose listing fails three rounds in a row is marked unreachable, and its listing then runs every 30 seconds until it answers.

## The render budget

Herdr kills a draw that takes 50 ms, and an event handler that takes 500 ms.

- Parsing and building happen in the read task, never in a draw. Each session's `SessionView` is built once per read and kept, as `herdr/src/view-cache.ts` does for one session. The list view is rebuilt from the kept views when one of them changes. That merge only orders and nests.
- A round that finds several changed files parses one file per task turn, so no single turn parses more than one 1 MiB file.
- Ages change each minute (`AGE_TICK_MS`). The minute tick rebuilds only the sessions with rows in view, one per task turn, and the rest when they scroll into view.
- A draw reads the built list view and paints only the rows in view, as the session's own pane does.

Measure before building past step 2 of the build order. Two runs on m2, which keeps this Mac's load out of the numbers:

- Draws: `herdr-app check` probes with 30 seeded sessions of 1 MiB each. `herdr-app check` starts no background work, so it covers drawing only. Pass when every draw stays under 20 ms, under half the limit.
- Reads: a live run of the built pane with 30 sessions over 4 machines, one link slowed, and one machine's core stopped. Pass when every event stays under 250 ms, half the limit, and the stopped machine reads "Can't reach" within 30 seconds.

If a cold round fails that, the fallback is a small summary file per session: the open rows only, written beside the full file. It is added only then, since it is a second file every host writes and keeps current.

## Version skew

The look runs on this computer. The hosts on other machines can run older or newer builds.

- A newer file format reads "Can't read", with the update text the session's own pane shows (`read.is === 'newer'`).
- An older session shape is upgraded on read by `upgradeSession`, as today.
- Each row offers only the actions its host lists in `remoteActions`, as the session's own pane does.
- A host too old to read a press file's own expiry applies it for up to 24 hours. The row says so, as the main page's "Presses" describes.
- A host that sets no `inbox.session` label cannot be found, and its terminal shows only in Herdr's sidebar.

## Stale and missing files

- A file no label names is never read, so a crashed host's file never shows as a live session.
- A labelled terminal whose file was never read reads "Starting…". A session whose file goes missing after a read leaves the list, since its host is exiting: Codex removes its file before it clears its labels.
- A torn read (`read.is === 'torn'`) keeps the last good read and tries again at the next round.
- A remote read that fails keeps the last good read for 30 seconds, then marks the session "Can't reach". `machines()` reporting the machine unavailable marks it at once. Its rows draw muted, with no buttons, and its time of last read shows. A failed read is `unreachable`, never `refused`, as the main page says.
- A host started in a terminal where the last host crashed keeps the old `inbox.session` label until it publishes and labels the terminal itself. Until then the list shows the old session as live, as the session's own pane does today. A press to it goes untaken, and the row reads as not applied after 15 seconds.

## Keys

A row's key in the list is `<machine>/<session id>/<row id>`, with `here` for this computer. Row ids are unique within a session only, and two sessions on two machines can share an id. The list's folds, selection and press queues use these keys. A press file still names the row by its own id, since the host reads it inside one session.

## The Status stays per session

The list never writes a look file or a Status viewer report for any session. Those come only from a session's own pane while its Status shows (`herdr/src/look-reports.ts`). So browsing the list leaves each session's Status unseen, as `docs/plans/exact-inbox-roadmap.md` requires of a session directory.
