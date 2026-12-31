# The inbox in the Herdr app

In a Herdr app terminal, the inbox can open in a pane beside the terminal.

## The first time

1. Start Claude Code or omp in a Herdr app terminal, and type `/inbox`. The
   first time, the inbox opens in the terminal and asks "Install the inbox's
   Herdr mod?". Press Install. The ChatGPT app asks the same question on its
   Inbox tab. For agy, the [Antigravity install](../antigravity/README.md#install)
   adds the mod.
2. Type `/inbox` again. The inbox opens in a pane to the right of the
   terminal.
3. The pane follows the last terminal you focused in its tab. **All** adds
   other sessions. Use ← and → to switch tabs, `j` and `k` to move between
   rows, and esc to return to the terminal.

Don't install saves your answer. Run `/inbox herdr` in Claude Code or omp to be
asked again.

## Opening the pane

In Claude Code and omp, type `/inbox`. In agy, type `/inbox` and
press Enter twice, since agy first completes it to `/inbox:inbox`. In the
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

In Claude Code and omp, `/inbox here` opens the inbox in the agent's own
terminal instead. Use it when Herdr cannot read a session, as when its file
is too large. The notice for that session says to type it.

Herdr's command palette has **Open inbox**, which opens the pane to the
right of the focused pane. Press Cmd-Shift-P and type `inbox`. It needs
Herdr 0.1.18 or later. Once open, the pane names itself on the terminal it
shows, so the agent's own open finds it instead of splitting another. A
second palette press still opens a second pane, since the palette runs one
Herdr command. With a layout's terminal block focused, it opens nothing.

To open the pane from a script, run
`herdr-app do pane.split '{"direction":"right","pane":"<pane id>","mod":"inbox","props":{"beside":"<terminal id>"}}'`,
taking the pane and terminal ids from the terminal's row in `herdr-app ls`.

## Several agents at once

A coordinator is a session that starts other sessions, its delegates, to do
parts of its work. Each session must run in a Herdr app terminal on the same
machine. Run a Codex CLI session with `codex --no-daemon`.

- When a delegate has a parent label or a `fleet.domain`, its questions and
  tasks go to the session that label names, or to the coordinator of its
  domain, while that session runs. When none runs, they show in its own inbox.
- A coordinator keeps its own questions and tasks, even when another session
  started it. Its Status lists its running delegates.
- A coordinator's page opens on **Asks** while something there waits for you,
  else on **Status**, which ends with the sessions it runs. Press one to open
  its page. **Asks**, **Finds** and **PRs** include what every session under it
  has, and each such row names its session. A page you come back to within a
  minute stays on the tab you left.

The pane shows one page at a time: **All sessions**, then a session, then a
session it runs. All sessions lists what holds a session up first, then the
questions and tasks under the name of the coordinator or session they belong
to, then the active sessions. Answer a question where it stands. Press a
session's name to open its inbox in the pane. Your terminal stays where it is.

The bar at the top names every page above this one, such as **All ›**. Press a
name to open that page, or press backspace to go up one. On All sessions, the
button at the right of the bar names the session in the terminal you are in.
Press it, or `.`, to open that session's inbox. On a page from another
terminal, press the session's name, which has a ↗ after it, to go to that
terminal. A session a coordinator started in the background has no pane, so its
terminal opens over the tab you are in.

These pages show only in the Herdr app pane. Claude Code, the ChatGPT app and
omp list a coordinator's Herdr delegates in its Status, but not its child
coordinators.

The inbox reads each session's place from its Herdr terminal's labels:

| Label | Means |
|---|---|
| `inbox.parent` or `fleet.parent` | The terminal of the session that started this one |
| `inbox.role` or `fleet.role` | `coordinator` makes the session a coordinator |
| `fleet.domain` | The area of work, such as a repo. A session with no parent label belongs to the coordinator of its domain. |
| `fleet.brief` | The path of the file that tells a delegate what to do |

Herdr also records which terminal started each terminal. The inbox reads
that as the parent when no parent label names one. A session with a parent
or a `fleet.domain`, and no `coordinator` role, is a delegate. A parent
counts only while its terminal is live and runs an agent with the inbox.
So an agent you start from the terminal of an agent that runs the inbox
shows under it as its delegate.

Only a parent label or a `fleet.domain` sends a delegate's questions and tasks
to another session: the one the label names, or the coordinator of the domain.
The inbox tells that agent to record only findings, and to put its questions
where its `fleet.brief` says. With no such label, it tells the agent to send
them to that session. A delegate with neither a parent label nor a domain
records its own questions in your inbox.

The inbox does not set these labels. [What other tools may read](for-other-tools.md)
lists the ones it sets, for a program that reads them.
[petekp/coordinator](https://github.com/petekp/coordinator) sets them. Its
`/coordinator` skill starts delegates, and `/meta-coordinator` starts
coordinators under a supervisor. To set them by hand, run
`hc label <terminal> inbox.parent=<parent terminal>`, and add
`inbox.role=coordinator` for a child coordinator.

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
