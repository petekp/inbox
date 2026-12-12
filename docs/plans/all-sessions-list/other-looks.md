# The all-sessions list: the other looks

Status: proposed.

Part of [the all-sessions list](../all-sessions-list.md). This page says how the Claude Code terminal, the Claude app, the Codex tab and omp each show the list, and what each leaves out and why.

## What stops them today

Outside a Herdr terminal, a host neither publishes its session nor reads presses. It writes only its session registry entry (`core/runtime/session-registry.ts`), which holds the session's counts and no rows. So no look outside Herdr can read another session's rows or send it a press.

Neither gap is a host limit. Each host already publishes and reads presses in Herdr through shared code in `core/remote/herdr-app.ts`. The fix is to run that code outside Herdr too.

## The change to every host

- Every host publishes its session file whether or not it runs in Herdr. In Herdr it keeps writing to `<app home>/inbox/sessions/`, which the Herdr look reads. Outside Herdr it writes the same file to `sessions/` under the inbox state folder, beside `registry/`. One publish path, two folders.
- Every host reads its press folder, beside its published file, whether or not it runs in Herdr. In Herdr the `inbox.press` label wakes it, as today. Outside Herdr nothing sets a label. The Codex server and omp watch the folder with Node's `fs.watch`. The Claude Code mod has no folder watch, so it lists the folder every second. A listing of a folder that is nearly always empty costs little. Measure it before shipping.
- The registry is how a look finds the sessions on its own computer. An entry with `herdr` set publishes under that app home. An entry without it publishes under the state folder. An entry whose `pid` no longer runs is an ended session. The registry needs no new field.

## Each look

Every look draws the list from the same shared view as the Herdr look, with the same parts, headings, states and row plans.

- Claude Code terminal. An All tab, first in the pane's tabs, since the pane shows one session and Claude Code gives the mod one pane. It lists the sessions on this computer. Go to focuses the session's terminal when that session runs in a Herdr terminal, through `herdr-app do pane.focus`. Otherwise Go to is left out.
- Claude app. The same All tab, drawn with native Buttons. The heading is a Button, so a click anywhere on it is Go to. Go to for a session in the Claude app itself needs a way to switch conversations from the mod. `docs/reference/claude-desktop-app/drawing-limits.md` does not list one, so probe it before building. Until the probe finds one, Go to there is left out.
- Codex tab. An All tab in the tab page. The Codex server already serves every Codex chat. It would read the other sessions through the registry, which no code reads today. Go to for another Codex chat needs the Codex app to open a chat by id. Probe it the same way.
- omp panel. An All tab, reached with the tab keys. Rows take the same keys as in Asks. Go to is left out outside Herdr, as in the terminal.

## Sessions on other machines

Only the Herdr look shows them. Outside Herdr, no host has a connection to another machine. In a Herdr terminal, the person already has the Herdr look, which shows them. Copying Herdr's reach to other machines into each host would add a second path to the same sessions.

## Parity record entries

| Client | Entry | Row for "Differences on purpose" |
| --- | --- | --- |
| `herdr` | `full` | None. |
| `claude-code` | `different` | Lists sessions on this computer only. Outside Herdr, no host has a connection to another machine, and in Herdr the Herdr look shows them. The list is a tab, since the mod has one pane per session. Go to works only for a session in a Herdr terminal. |
| `codex` | `different` | The same, with Go to waiting on the probe of opening a chat by id. |
| `omp` | `different` | The same as the terminal. The panel is key-driven, so Go to is a key. |
| `exact-web`, `exact-ios` | `unsupported` | Their session directory lists sessions with counts, and shows one session's rows at a time. Adopting the shared list view is the Exact roadmap's call, since those looks are private and unreleased. |

The Herdr look's placement, a pane of its own, differs from the tab the other looks use. That gets a row in the Herdr table: Herdr can give the list a pane that follows no terminal, and the other hosts draw one pane per session.
