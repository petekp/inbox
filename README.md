# Inbox

I have ADHD. Working with an agent in a chat thread format is very cognitively taxing. The number of things you're having to hold in your head begins to compound the longer the session goes on. The questions, bugs, ideas, and tasks all begin to pile up and intermix making it difficult to keep everything in line.

Inbox provides immediately apparent relief here by giving your agent an organized, stable place to surface everything that needs a decision. Inbox also makes sure your agent always provides a proactive, anticipatory set of quick actions on each item, including a recommended action.

Even better, Inbox provides your agent a place to surface latent issues and opportunities, ones that it might otherwise gloss over in the interest of exclusively addressing the task at hand.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/inbox-in-five-apps-dark.png">
  <img src="docs/images/inbox-in-five-apps-light.png" width="880" alt="Five overlapping inbox panes: Codex in front, then the Claude desktop app, Claude Code, omp and Herdr. Codex's asks how long to keep a guest's cart.">
</picture>

Inbox is available for Claude Code in the terminal and desktop app, Codex in the ChatGPT desktop app, omp in the terminal, and the Antigravity CLI. In the Herdr app, it can also open in a pane beside the terminal. Each variant is uniquely crafted for each platform, but works in same fundamental way in all of them.

## How it works
https://github.com/user-attachments/assets/44672164-e88c-4c9a-97a4-56b87d38ab69


## Install

If you're like me, just paste a link to this Github repo to your agent and ask it to install.

If you want to do things the old way, proceed...

### Claude Code

In a Claude Code session in the terminal, type:

```
/plugin install inbox --marketplace petekp/inbox
```

Answer `y` to add the marketplace, then choose a scope. It starts working in
that session. A user-scope install also covers Code sessions in the Claude
desktop app on this machine.

A desktop Code session over SSH ignores project and local scope plugins on
your computer, so install the inbox on the remote host too. Whether it draws
over SSH is not checked.

To install from the Claude desktop app instead, open a Code session:

1. Click **+** beside the prompt, then **Plugins**, then **Manage plugins**.
2. On the Plugins page, click **Add** at the top right, then **Add
   marketplace**, then **Add from a repository**.
3. Type `petekp/inbox`, pick **inbox / petekp** from the list, and click
   **Sync**.
4. On Inbox, click **Add to this computer**, then **Continue** when the app
   asks about a plugin that runs code.
5. Go back to your session and type `/inbox` to open the pane.

This installs it for your user account, so it works in the terminal too.
`/plugin` does not run in the desktop app, and the inbox does not reach the
app's cloud sessions.

If your organization manages Claude Code, an inbox you install yourself
works with two differences. After `/clear` or a resume, it loads that
conversation's list at your first message. A permission prompt reaches the
inbox about a second and a half after it appears. To get everything, ask
an admin to list the inbox in your organization's managed settings.

If your organization turns on `allowManagedModsOnly`, the inbox never
appears, and nothing says why. Listing it in managed settings does not help.
Ask an admin to ship it as one of your organization's mods.

Managed `allowedMcpServers` keeps the inbox's tools from Claude, even when
the list names the inbox. The desktop app sets it on a third-party deployment
whose admin turns off "Allow local MCP servers". The pane then shows a red
banner.

To update, run these, then `/reload-plugins` in any session that's already
open:

```sh
claude plugin marketplace update inbox
claude plugin update inbox
```

Auto-update is off for this marketplace by default. Turn it on in the
**Marketplaces** tab of `/plugin`, and the desktop app also updates the
inbox in local Code sessions.

- It makes two Sonnet calls after each of Claude's replies, one for the rows and one for the Status tab. See [Cost](docs/cost.md).
- It needs Claude Code 2.1.333 or later, and CI tests it with 2.1.333. `plugin.json` declares it, and Claude Code 2.1.332 refuses to install the inbox below it.

### Codex

```sh
codex plugin marketplace add petekp/inbox
codex plugin add inbox@inbox
```

If your shell says `command not found: codex`, use the copy inside the
ChatGPT app in place of `codex` in both commands:

```sh
/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex
```

Then, in the ChatGPT desktop app, trust the plugin's hooks: open Settings,
then Hooks, then Inbox, then Trust all. A hook icon beside the prompt's approval
setting may also offer Allow all. Codex runs a plugin's
hooks only after you trust them. On Codex 0.164.0 and later, an update stops
the hooks, so trust them again after each update. To open the inbox, open the
side panel. On its New tab page, click the Inbox tile, or if there is none,
open the page's ⋯ menu and choose Inbox. This was checked on
2026-11-21 in the ChatGPT app with Codex 0.171.

[codex/README.md](codex/README.md) covers updating and running the `codex`
command from inside the app.

### omp

```sh
omp plugin marketplace add petekp/inbox
omp plugin install inbox@inbox-omp
```

The inbox works with omp 18.12.3 through 19.4.10. `/clear` resets the inbox from
omp 18.20.1. Older omp sends no event at `/clear`, so the cleared
conversation's rows stay.

The inbox starts working in the next omp session. `omp plugin list` shows it
as `inbox@inbox-omp`. It reads `.omp-plugin/marketplace.json`, which omp looks
for before the `.claude-plugin/` folder that Claude Code reads.

To update, run these, then restart omp:

```sh
omp plugin marketplace update inbox-omp
omp plugin upgrade inbox@inbox-omp
```

After each reply, the inbox makes two model calls, one to update the rows and one to write the Status tab. It uses
the first of these that your omp can run:

1. The model your `@inbox` role names.
2. The newest Sonnet from your providers, `anthropic` first.
3. Your `@smol` role.

To set `@inbox`, add it under `modelRoles` in omp's `config.yml`, then restart
omp:

```yaml
modelRoles:
  inbox: anthropic/claude-sonnet-5-5
```

Only Sonnet is tested. Another model may work, but nobody has checked how well.

Your provider bills each call at that model's rate.

[docs/cost.md](docs/cost.md#models-in-omp) says what happens when a model fails.

### Antigravity

Runs in `Antigravity.app`'s side pane (`+` -> **Plugins** -> **Inbox**) or, for `agy` CLI,
in a Herdr pane. Needs `agy` 1.5.30+ signed in (checked with 1.6.4 and the app 2.43.1) for
inbox model calls, plus Git and Node.js 22+.

After each reply, Inbox makes about two small model calls through your own `agy` sign-in, and they count toward your plan.

```sh
git clone https://github.com/petekp/inbox
cd inbox
node antigravity/plugin/dist/install.mjs --home "$HOME"
```

This also installs the Herdr mod when Herdr is present. See
[antigravity/README.md](antigravity/README.md#open-the-inbox) for opening,
updating and what keeps it off.

### For all

The PRs tab needs the GitHub CLI, `gh`, signed in. GitLab merge requests need
the GitLab CLI, `glab`, signed in.

## Using it

Type `/inbox` in Claude Code or omp, or open the Inbox tab in the ChatGPT app. The
inbox has four tabs: Status, Asks, Finds and PRs.

A new session starts empty. As your agent works, it can record questions,
tasks and findings. After a reply, the inbox updates the rows and Status.

To see every part with sample items, run `/inbox demo` in Claude Code or omp.
Presses on them change only the samples. In Claude Code, press Hide demo or run
the command again to go back. `/inbox demo recording` leaves out the notices
that mark the samples, for a video. In omp, they last until the panel closes.

### Status

Where the session's work stands, for someone coming back to it cold. The page
names what the session is focused on now, then each part of the work with
where it stands. A part idle for a day says how long. Subagents and other work
running under a part show beneath it. A part that waits on a question or task
of yours says so, and View opens it. Once you've seen finished work,
it leaves the page.

You can set a goal with a finish line, such as "2.5 in the store". The page
then groups the work under the goal's milestones. Finished work and work
outside the goal fold to one line each. The inbox keeps the goal
and its milestones current. You can edit or remove the goal at any time. One
you typed stays until it is met. One the inbox inferred moves on when the work
does.

The inbox updates Status after a reply. During a long turn it can also
refresh Status on a tool call after ten minutes. A failed update shows on
the page.

### Asks

Questions the agent asked you, and tasks only you can do.

The agent can record a question as it works. After a reply, the inbox also
looks for unanswered questions. The recommended answer comes first.
Press an answer and it goes to the agent as your message, a few seconds later,
so Cancel can take back a wrong press. You can also type
your own reply, or press Explain to have the agent say more before you decide.

When a question is a design choice, such as two layouts or two ways to build a
feature, Compare has the agent try each answer against your code and make a
page that shows them side by side, which opens from the question. The page
leads with the agent's pick, and the agent's reply gives the pick, its reason
and the page's path. Where the agent can run a subagent in the background, the
comparison runs there, so you can keep working. The question reads
"Comparing…" until the agent reports back. After 30 minutes with no report, it
reads "No comparison came back", and you can press Compare again.

A task is something like signing in or adding an API key. It comes with
buttons for its steps, such as copying a command or opening a file. In Claude
Code, running the command with `!` closes the task once it succeeds. Dismiss
drops a task you won't do, without a message to the agent.

### Finds

Bugs, risks and ideas the agent noticed outside the task it's working on. The
agent records them and carries on with its task, and you decide later which
ones to act on. Fix on an issue, or Do it on an idea, hands it to the agent.
File issue has the agent file it in your issue tracker, such as Linear or
GitHub, or link the issue that already covers it. Reply sends your own words
about it. Explain has the agent say why it matters and what fixing it would
involve, without acting. Discuss talks it through, and Dismiss drops it.

### PRs

The tab tracks GitHub pull requests and GitLab merge requests from the
session and the current branch. It lists review comments, failed checks and
merge conflicts. You can ask the agent to address comments, draft a reply,
fix a check, resolve conflicts or merge. Failed checks offer Fix. A cancelled
check can offer Re-run if no check in that run failed. When a PR merges or closes, you
can press Undo to keep it on the tab. Clear merged and closed clears any
that stay, except your current branch's own. To bring back a PR you
dismissed, ask your agent for it by its number.

Your agent can also put the PRs in an order, such as which to merge first. The
tab lists them first, in that order, with the reason above them. When
a ranked PR changes, the tab says so and offers Rank again.

### It keeps itself up to date

When you answer a question in your own message, a task gets done, or the
agent fixes a finding, the inbox closes the item. A closed item shows how it
ended for a few seconds, with Undo, then leaves the list. To bring one back
later, ask your agent.

The agent reads the inbox too. Beside each of your prompts, it sees what's
still open and what you answered, even after the conversation is compacted.

Every press shows what it did right away. Discuss reads "Discussing…" until
the agent replies, then "✓ Discussed".

### In each app

Help lists the keys and what each mark means.

- **Terminal:** each action shows the letter that runs it. The number keys
  switch tabs, and `j` and `k` move up and down. On the Status, they move
  between the rows that have a button, and the letter beside a button presses
  it. ctrl+x tab moves focus from the prompt to the line above it, then to the
  panel, then back to the prompt.
- **Claude desktop app:** you click. Type `/inbox` to open the pane. Clicks in
  the pane are checked on the Claude Code engine 2.1.309 and later.
- **ChatGPT app:** you click, or press the same keys as in the terminal. The
  tab shows no letters.
- **Herdr app and agy:** see [Herdr app pane](#herdr-app-pane).
- **omp:** `/inbox` opens the panel over the conversation, and esc closes it.
  Each action shows the letter that runs it, and Reply is `t`. Arrow keys move
  between rows and between a row's buttons, and enter presses the focused
  button. Tab, or the number keys, switch tabs. On the Status, `j` and `k`
  move between the rows that have a button, and the up and down arrows scroll
  the page.

Claude Code and omp show counts above the prompt and explain why a turn
stopped. A sign-in problem replaces the empty count line. Claude Code has
an Open inbox button. The ChatGPT app has no band.

### Herdr app pane

In a Herdr app terminal, the inbox can open in a pane beside the terminal.

1. Start Claude Code or omp in a Herdr app terminal, and type `/inbox`. The
   first time, the inbox opens in the terminal and asks "Install the inbox's
   Herdr mod?". Press Install. The ChatGPT app asks the same question on its
   Inbox tab.
2. Type `/inbox` again. The inbox opens in a pane to the right of the
   terminal.
3. The pane follows the last terminal you focused in its tab. **All** adds
   other sessions. Use ← and → to switch tabs, `j` and `k` to move between
   rows, and esc to return to the terminal.

Don't install saves your answer. Run `/inbox herdr` in Claude Code or omp to be
asked again.

In agy, type `/inbox` and press Enter twice, and in the Codex CLI send `$inbox:open`.
[docs/herdr.md](docs/herdr.md) also says how to show what waits on you in
Herdr's sidebar.

### Several agents at once

A coordinator is a session that starts others to do parts of its work. Their
questions and tasks show in its inbox. In Herdr, its page
also has the questions, tasks, finds and PRs of every session under it.
[petekp/coordinator](https://github.com/petekp/coordinator) sets this up, and
[docs/herdr.md](docs/herdr.md#several-agents-at-once) says how.

## Cost

The inbox makes two model calls after each reply, one for the rows and one
for the Status tab. In Claude Code the two cost about 1¢ on a short
exchange.
[docs/cost.md](docs/cost.md) gives the token counts.

## What it runs, sends and changes

This covers the Claude Code mod. [codex/README.md](codex/README.md) covers
the Codex plugin. The omp extension runs the same `gh` and `glab` queries. Its
update request goes through omp's own connection to the provider of the model
it uses, and holds the same things as the Claude Code request.

**What leaves your machine.**

- The inbox uses Claude Code's connection to Anthropic. After a reply,
  both Sonnet calls include your prompt, the reply and a summary of tool
  activity such as `ran: npm test`. Long inputs are shortened. The first
  call reads the ledger and which tab is open. The second reads Status,
  open questions and tasks, and any task list the agent supplied.
  During a long turn, Status can update from the prompt and activity so
  far. [Cost](docs/cost.md) gives examples of request sizes.
- When the inbox may have missed a turn, it asks the same model, with the same two calls, to update it
  from the whole conversation. It forks the conversation for this, or reads
  the transcript after a resume.
- To fill the PRs tab, it runs read-only `gh` queries: `gh pr view`,
  `gh api graphql` for review threads, and `gh api rate_limit` for when a rate
  limit resets. They reach GitHub under your own `gh` sign-in. The inbox never
  reads your GitHub token.
- For GitLab merge requests, it runs read-only queries: `glab api graphql` to
  read them, and `glab api` to find your branch's. They reach your GitLab host
  under your own `glab` sign-in. Only the host names in glab's config file reach
  the inbox, never its tokens.
- When you press Re-run on an eligible cancelled check, the inbox calls
  `gh run rerun --failed` on GitHub or retries the GitLab pipeline with
  `glab api -X POST projects/<project>/pipelines/<id>/retry`.

**Programs it starts.**

| Program | When |
|---|---|
| `git` | To read the current branch and the remotes (`git branch --show-current`, `git remote -v`), which say whose PRs the PRs tab shows |
| `gh` | To fill the PRs tab, and to retry a cancelled check's workflow when you press Re-run |
| `glab` | To fill the PRs tab with GitLab merge requests, and to retry a pipeline when you press Re-run |
| `sh -c` | In a repository with no GitHub remote and a remote on a host other than gitlab.com, to list the GitLab hosts in glab's config file |
| `ssh -G` | For such a remote on an SSH alias glab does not know, to find the host the alias points to. It connects to nothing. |
| `open` | When you press a button that opens a link, file or folder |
| `test -x` | Before opening a file. An executable file is shown in Finder, not run. |
| `herdr pane report-metadata` | Only inside a Herdr pane, to show what waits on you and each tab's count in Herdr's sidebar |

**Messages it sends as you.** When you press an answer or action button, the
inbox sends Claude a message in your name. The message is the answer you
chose, or a request about the item, such as asking Claude to fix a finding.
Resume, on a stopped turn, sends `Continue`. Every message it sends starts
from a press. When you mark a task Done that Claude is waiting on, the inbox
tells Claude a few seconds later, or once Claude's running turn ends.

**What it adds to Claude's context.**

- Its instructions, about 1,350 tokens, in every request.
- A note beside your prompt when you answer one of Claude's numbered
  questions, or when the inbox changed since Claude last saw it.
- Its open items after the conversation is compacted, so Claude keeps them.

**What its hooks see.**

- Tool calls. The inbox reads each call to write the tool lines above, to
  show a question while Claude's question dialog is open, and to find a PR
  this session opens with `gh pr create`. It passes other tools' calls on
  unchanged. The inbox answers its own tools without a permission prompt.
  `record` saves a question, task or finding, `close` closes an item, and
  `order_prs` sets the PR order.
- Permission prompts. While Claude Code asks you to approve a tool call, the
  inbox shows a row for it, then passes the request on unchanged. It never
  approves or denies a permission prompt.
- Tool descriptions. It lists its own tools to Claude up front, instead
  of behind tool search. It leaves other tools' descriptions alone.
- Shell commands you run with `!`, and their output. A command that runs
  with nothing on stderr closes a task that asked you to run it.
- Session starts. After `/clear`, a resume or a fork, the inbox loads that
  conversation's items. It passes the event on unchanged.
- Your theme setting, to match its colors.

**What it keeps.** Claude Code saves session items and tracked PRs in plugin
storage. It prunes older saves beyond 40 ended sessions and can remove
ended sessions sooner if the store fills. It saves question history to find earlier
answers from the last 180 days across sessions. Items can name people in
the conversation. Nothing goes to the plugin's author
unless you approve a [fault report](docs/fault-reports.md).

It also adds the `/inbox` command.

## Developing

[docs/developing.md](docs/developing.md) says how to run and build the inbox from a clone.
