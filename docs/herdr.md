# The inbox in the Herdr app

## Opening the pane

In Claude Code and omp, type `/inbox`. In agy, type `/inbox:open`. In the
Codex CLI, send `$inbox:open` alone. Each opens the pane to the right of its
terminal, or focuses the pane it opened before. agy and the Codex CLI make
no model call for it. A Codex CLI must run with `codex --no-daemon`, since
in Codex's shared daemon it cannot tell which terminal it runs in.

agy and the Codex CLI draw no counts of their own. So each opens the pane on
its own the first time a session has a question or task for you, and leaves
the keys where they were. It skips that when a pane already shows the
session, or when another terminal in the tab has one, since a pane shows the
tab's focused terminal. Only that first question or task can open it, so a
pane you close stays closed until you start or resume a session. A session
already running when the inbox updates counts as new.

Herdr's command palette has **Open inbox**, which opens the pane to the
right of the focused pane. Press Cmd-Shift-P and type `inbox`. It needs
Herdr 0.1.18 or later. Once open, the pane names itself on the terminal it
shows, so the agent's own open finds it instead of splitting another. A
second palette press still opens a second pane, since the palette runs one
Herdr command. With a layout's terminal block focused, it opens nothing.

To open the pane from a script, run
`herdr-app do pane.split '{"direction":"right","pane":"<pane id>","mod":"inbox","props":{"beside":"<terminal id>"}}'`,
taking the pane and terminal ids from the terminal's row in `herdr-app ls`.

## Herdr's sidebar

Inside a Herdr pane, Claude Code, omp and the Codex CLI report to Herdr's
sidebar, as pane tokens:

| Token | Holds |
|---|---|
| `inbox` | What waits on you, in one line |
| `inbox-needs-you`, `inbox-findings`, `inbox-prs` | The tab's count alone, such as `2`. `inbox-needs-you` is the Asks tab's, and `inbox-findings` the Finds tab's. Empty when the tab has nothing waiting. |
| `inbox-stop` | Why the agent stopped. The count tokens stay empty until the stop clears, so the sidebar has room for it. |
| `inbox-focus` | What the session is focused on, from its Status. A session that started this one as a Herdr delegate shows it as the delegate's row. No sidebar row needs it. |

To tell the counts apart by each tab's color, add this row to `rows` under
`[ui.sidebar.agents]` in Herdr's config:

```toml
[
  { token = "$inbox-stop", fg = "#ffa3b0" },
  { token = "$inbox-needs-you", fg = "#ffae42" },
  { token = "$inbox-findings", fg = "#cab0ff" },
  { token = "$inbox-prs", fg = "#8cc8c0" },
],
```

Herdr puts ` · ` between the tokens that have a value, and leaves the line out
when none has one.
