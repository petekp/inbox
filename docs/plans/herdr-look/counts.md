# Counts

Part of [the Herdr look plan](../herdr-look.md).

Status: built in every host. Herdr's sidebar does not draw the labels yet.

Each host labels its own Herdr terminal with what waits on the person. Herdr then knows, for every terminal, which inbox session runs there and how much waits in it.

## The labels each host sets

A label is a `key=value` pair that herdr-core keeps on a terminal. `hc label <terminal> key=value …` sets several at once, and an empty value removes one. Each change re-renders every mod once: the probe saw exactly one render per `hc label` call, with no timer in the mod. Herdr's own labels start with `herdr.`, so the inbox's start with `inbox.`:

| Label | Value | Set when |
| --- | --- | --- |
| `inbox.session` | The session id | Always, while the host runs. The look finds the session's file by it. |
| `inbox.home` | The app home the host publishes under, as an absolute path | Always, while the host runs. The look reads a session on another Herdr machine there. |
| `inbox.needs-you` | The Asks count, as "2" | Asks has rows that wait. Removed at 0. |
| `inbox.findings` | The Finds count | Finds has rows. Removed at 0. |
| `inbox.prs` | The PRs count | The PRs tab has rows. Removed at 0. |
| `inbox.status` | One line: a stop, a dialog, the first ask, or the session's focus | Always. The same line the `inbox` token carries today. |
| `inbox.stop` | The stop, as "! Signed out: /login" | A stop is set. A stop also removes the three counts, as the token report does today. |
| `inbox.nothing-needed` | `yes`, or `until <ms>` while an open PR's read is recent | Nothing in the session needs the person and its turn ended. Removed otherwise. |
| `inbox.panel` | The pane id of the Herdr look a host opened beside this terminal | A host's open splits a panel. Removed when `pane.focus` answers `no such pane`. It outlives the session, since Herdr keeps a mod pane with its tab, so every host in the terminal finds the panel. The look finds its own pane, and so its tab, by the label on the terminal its `beside` prop names, since Herdr names a split pane in no prop. |

The values come from `core/remote/herdr.ts:herdrTokens`, the function that builds today's pane tokens, so the TUI and the app say the same thing. The spike set `inbox.session`, `inbox.needs-you` and `inbox.findings` from the Claude Code mod with one `hc label` call per change. Herdr showed them on the terminal at once: `inbox.needs-you=8` and `inbox.findings=4` for the demo rows.

### When a host reports

- After every saved change, in the same step that publishes the session file. A report that would change nothing is skipped, as `herdrReporter` does today.
- At session end, every `inbox.` label is removed. Claude Code reports at `session.end`, and omp when it shuts down. Codex clears them in its SessionEnd hook. The look and the counts treat a terminal whose foreground program is a shell as having no inbox, whatever its labels say. `terminals()` gives the foreground program.
- `hc label` takes no sequence number, unlike `herdr pane report-metadata --seq`. Codex reports from its hooks and from the detached update a hook starts. Each report holds a per-session Herdr lock, `<state file>.herdr`, while it reads the newest saved state, publishes, labels and saves `herdrReport`. So reports from these processes go out in the order they run, and each one sends the newest state. The lock is separate from the session's own lock, so the server's presses never wait on `hc label`. The MCP server reports too, under the same lock, because `.mcp.json` passes it `HC_TERMINAL_ID`, `HC_TERMINAL_SOCKET` and `HERDR_APP_HOME`. It runs each report in the background, so a tool call or press answers without waiting on `hc label`.

## Replacing the `HERDR_PANE_ID` reporting

Today `core/remote/herdr.ts` reports to Herdr's terminal multiplexer with `herdr pane report-metadata`, only when `HERDR_PANE_ID` is set. The app sets no `HERDR_PANE_ID`. Its terminals get `HC_TERMINAL_ID`, `HC_TERMINAL_SOCKET` and `HC_SCOPE`, and the probe found that a Claude Code hook inherits them.

`core/remote/herdr.ts` gains one function that reads the environment and returns where to report:

```ts
type HerdrTarget =
  | { kind: 'pane'; pane: string }
  | { kind: 'terminal'; terminal: string; appHome: string | null; hc: readonly string[] }
```

`herdrTarget` returns `null` when neither variable is set.

- `HERDR_PANE_ID` set: `pane`, reported with `herdr pane report-metadata` as today.
- `HC_TERMINAL_ID` set: `terminal`, reported with `hc label`, and the session file is published.
- Neither: `null`, and nothing is reported.

The three callers switch from reading `HERDR_PANE_ID` to this function: `hooks/mod/mod-publish.ts:publishStatus`, `codex/src/host.ts:herdrOnWrite` and `omp/src/host-sessions.ts:reportCounts`. The mod and omp keep a reporter queue, so one report runs at a time and the last one reads the newest state. Each report's turn publishes the file before it sets the labels. `inbox.session` names the session only when that publish succeeded, so it never names a file that was not written. A Codex start drops the saved `herdrReport`, so each start labels the terminal even when the counts match the last report, since another session may have labelled the terminal in between.

`hc` is found on `PATH`, then at `~/.local/bin/hc`, where Herdr's installer puts it. The reporter tries each in turn and keeps the first one that starts. A host where neither starts reports nothing. The mod logs each failed publish to its debug log. Codex and omp log nothing. The spike called `~/.local/bin/hc` by its full path.

Delegate tracking, `core/remote/herdr.ts:delegatesInHerdr`, asks `herdr agent list`, which only the multiplexer answers. Tracking agents a session starts with `hc run` is separate work and is not in this plan.

## What Herdr's sidebar and tabs show

Nothing yet. Herdr 0.1.10's shipped `agents` sidebar and `tabs` bar draw each agent's status from its OSC 7501 report: a spinner while it works, "Needs you" while it is blocked, a dot when it is done. Neither reads any other label. So the labels reach Herdr, but the person sees them only in the inbox look.

Three ways were weighed:

1. **Herdr draws them.** Herdr's shipped `agents` and `tabs` mods show a count from a label. That could be a convention for any program, such as `badge.count` and `badge.tone`, or the `inbox.` labels themselves. Every Herdr user gets it with Herdr's updates, and no layout is cloned. This needs a change in Herdr.
2. **The inbox ships clones.** The inbox ships copies of `agents` and `tabs` that also draw the counts. A shipped layout is read-only, so the person must switch to a cloned layout, and the clones stop getting Herdr's fixes.
3. **Only the look shows them.** The look draws the counts of the session it follows. The sidebar shows no more than it does today.

Pete chose 1. The counts exist so the person can see which sessions need them without opening each one, and only the sidebar shows every session at once. The OSC 7501 status is the wrong channel: the app reads only its root `state` and `app`, so an inbox report there would overwrite the agent's own. Until Herdr draws the counts, they show only in the look.

### Draft request to Herdr's maintainers

Not filed. Pete approves each upstream report before it is filed.

> **Show a count from a terminal label in the agents sidebar and the tabs bar**
>
> A program in a Herdr app terminal can set labels on its terminal with `hc label`. The shipped `agents` sidebar and `tabs` bar draw each agent's status from its OSC 7501 report, and read no other label. So a program cannot show a count, such as how many items wait on the person, in the place the person looks across sessions.
>
> **Use case.** The inbox runs inside Claude Code, Codex and omp sessions. It lists what waits on the person in each session: questions, tasks and findings. Each session will label its Herdr terminal with those counts. Drawn in the sidebar, they would show which sessions need the person without opening each one.
>
> **Proposal.** The `agents` and `tabs` mods draw a small count beside an agent when its terminal has these labels:
>
> - `badge.count`: a positive whole number. An empty value or 0 removes the count.
> - `badge.tone`: `blocked`, `done` or `working`, drawn in the theme's color of the same name. Without it, the count uses `muted`.
>
> A label change already re-renders every mod, so the mods need no new event.
>
> **Questions.** Are `badge.count` and `badge.tone` good names? Should a program be able to set more than one count? Should the count show beside the agent's status, or replace it while it is set?
>
> _Written by Claude_
