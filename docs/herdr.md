# The inbox in the Herdr app

## A pane for the Codex CLI or agy

The Codex CLI and agy have no `/inbox`. Open the pane for either with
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
