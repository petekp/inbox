# Inbox

I have ADHD. Working with an agent in a chat thread format is very cognitively taxing. The number of things you're having to hold in your head begins to compound the longer the session goes on. The questions, bugs, ideas, and tasks all begin to pile up and intermix making it difficult to keep everything in line.

Inbox provides immediately apparent relief here by giving your agent an organized, stable place to surface everything that needs a decision. Inbox also makes sure your agent always provides a proactive, anticipatory set of quick actions on each item, including a recommended action.

Even better, Inbox provides your agent a place to surface latent issues and opportunities, ones that it might otherwise gloss over in the interest of exclusively addressing the task at hand.

Inbox is available for Claude Code in the terminal and desktop app, Codex in the ChatGPT desktop app, and omp in the terminal. In the Herdr app, it can also open in a pane beside the terminal. Each variant is uniquely crafted for each platform, but works in same fundamental way in all of them.

## How it works
https://github.com/user-attachments/assets/a493119c-4d8b-46e0-a18a-bd0ecf041b6b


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

To update, run these, then `/reload-plugins` in any session that's already
open:

```sh
claude plugin marketplace update inbox
claude plugin update inbox
```

Auto-update is off for this marketplace by default. Turn it on in the
**Marketplaces** tab of `/plugin`, and the desktop app also updates the
inbox in local Code sessions.

- It makes two Sonnet calls after each of Claude's replies, one for the rows and one for the Status tab. See [Cost](#cost).
- It needs Claude Code 2.1.326 or later, and was built and tested with 2.1.300. `plugin.json` declares it, and Claude Code 2.1.332 refuses to install the inbox below it.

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

The inbox works with omp 18.12.3 through 19.4.5. `/clear` resets the inbox from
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

If `@inbox` is unset, or names a model omp cannot use, such as an unknown model
or one you are not signed in to, the inbox uses the next choice. The panel's
footer shows the model it uses. A model that omp can use but that fails when
called does not fall through: that update fails, and the next reply retries it.
Without a usable model, the footer says "no inbox model: set @inbox" and the
inbox cannot update.

### For all

The PRs tab needs the GitHub CLI, `gh`, signed in.

## Using it

Type `/inbox` in Claude Code or omp, or open the Inbox tab in the ChatGPT app. The
inbox has four tabs: Status, Asks, Finds and PRs.

The inbox starts empty. Give your agent a task, and the first rows come after
its reply: a question it asked you, with its answers as buttons, and the Status
of the work. In Claude Code, the line above the prompt reads "Nothing needed"
until then.

To see every part with sample items, run `/inbox demo` in Claude Code or omp.
Presses on them change only the samples. In Claude Code, press Hide demo or run
the command again to go back. `/inbox demo recording` leaves out the notices
that mark the samples, for a video. In omp, they last until the panel closes.

### Status

Where the session's work stands, for someone coming back to it cold. The page
names what the session is focused on now, then each part of the work with
where it stands. A part idle for a day says how long. Subagents and other work
running under a part show beneath it. A part that waits on a question or task
of yours says so, and View opens it. A line marks where you last looked, so
what changed since then sits above it. Finished work folds into a count you can
open.

You can set a goal with a finish line, such as "2.5 in the store". The page
then groups the work under the goal's milestones, and the inbox keeps the goal
and its milestones current. You can edit or remove the goal at any time. One
you typed stays until it is met. One the inbox inferred moves on when the work
does.

The page is a guide to the work, not a log. The second model call after each
reply writes it. When that call fails, the page says so.

### Asks

Questions the agent asked you, and tasks only you can do.

The agent doesn't have to do anything special to put a question here. After
each reply, a model reads what the agent wrote and records each question in
it, with its possible answers. The agent's recommended answer comes first.
Press an answer and it goes to the agent as your message, a few seconds later,
so Undo can take back a wrong press. You can also type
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

Pull requests from this session and your current branch. Each one is marked
Blocked, Ready or Waiting, and lists what blocks it: review comments waiting
on you, failing checks and merge conflicts. Buttons hand the work to the
agent: address one review comment or all of them, draft a reply, fix a
failing check, resolve conflicts, or merge. Fix and Resolve conflicts show only
while GitHub still shows the problem. A PR that merges or closes leaves the tab
on its own, with Undo to keep it there. Clear merged and closed, at the top of
the tab, clears any that stay, except your current branch's own.

Your agent can also put the PRs in an order, such as which to merge first. The
tab then lists them first, numbered, under what the order is for and why. When
a ranked PR changes, the tab says so and offers Rank again.

### It keeps itself up to date

When you answer a question in your own message, a task gets done, or the
agent fixes a finding, the inbox closes the item. Closed items fold away under
the open ones, each with how it ended. One you dismissed keeps Reopen there for
the rest of the session.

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
  the pane are checked on the Claude Code engine 2.1.309 and later. On 2.1.295,
  a click after a press could only give the pane its focus back.
- **ChatGPT app:** you click, or press the same keys as in the terminal. The
  tab shows no letters.
- **Herdr app:** see [Herdr app pane](#herdr-app-pane).
- **omp:** `/inbox` opens the panel over the conversation, and esc closes it.
  Each action shows the letter that runs it, and Reply is `t`. Arrow keys move
  between rows and between a row's buttons, and enter presses the focused
  button. Tab, or the number keys, switch tabs. On the Status, `j` and `k`
  move between the rows that have a button, and the up and down arrows scroll
  the page.

In Claude Code, a line above your prompt counts what needs you and the
findings waiting, with a button that opens the panel. When Claude stops on an
error, a second line says why, with a Resume button after an API error. The
ChatGPT app has no such line. omp has a line with the same counts. It says
`/inbox` opens the panel, and it has no stop line.

### Herdr app pane

In a Herdr app terminal, the inbox can open in a pane beside the terminal.

1. Start Claude Code or omp in a Herdr app terminal, and type `/inbox`. The
   first time, the inbox opens in the terminal and asks "Install the inbox's
   Herdr mod?". Press Install. The ChatGPT app asks the same question on its
   Inbox tab.
2. Type `/inbox` again. The inbox opens in a pane to the right of the
   terminal. Claude Code's Open inbox button does the same.
3. The pane shows the inbox of the terminal you last focused in its tab. It has
   Asks, Finds and PRs, and you can press every button. ← and → switch tabs,
   `j` and `k` move between rows, and esc gives the keys back to the terminal.
   Help lists the rest.

Don't install saves your answer. Run `/inbox herdr` in Claude Code or omp to be
asked again.

The Codex CLI has no `/inbox`. Open the pane for it with
`herdr-app do pane.split '{"direction":"right","pane":"<pane id>","mod":"inbox"}'`,
taking the pane id from `herdr-app ls`.

Inside a Herdr pane, Claude Code, omp and the Codex CLI also report to Herdr's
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

## Cost

In Claude Code, the inbox adds two things:

| What the inbox adds | Tokens | Cost at API prices |
|---|---|---|
| A Sonnet call after each of Claude's replies, to update the inbox | 3–4k in, about 2k of it cached. 100–250 out. | About 0.5¢ per reply, or 1¢ after 5 idle minutes |
| A second Sonnet call, to write the Status tab | About 1.2k in and 14–44 out on a short exchange (three eval runs: 1,175–1,214 in). A catch-up over a conversation reads more: 1,358 in and 100 out in the one run. | Less than the first call, which reads about 3k in |
| Its instructions and tools, sent with every request Claude makes | About 1,350, cached | Under 0.1¢ per request |

On a Claude plan, these count toward your usage limits.

In Codex, the update after each reply runs through the `codex` binary inside
the desktop app, with your Codex sign-in. It makes two calls per reply. Each
carries about 12,000 input tokens of base instructions, which every
`codex exec` call includes, plus its own prompt. The earlier single call came
to about 16,000. It counts toward your plan's usage.

## What it runs, sends and changes

This covers the Claude Code mod. [codex/README.md](codex/README.md) covers
the Codex plugin. The omp extension runs the same `gh` queries. Its update
request goes through omp's own connection to the provider of the model it
uses, and holds the same things as the Claude Code request.

**What leaves your machine.** Three things, and nothing else:

- After each of Claude's replies, the inbox sends two Sonnet requests to
  Anthropic through Claude Code's own model connection. Both hold your last
  prompt, Claude's reply, the inbox's open items, and a line for each tool
  Claude ran. A tool line reads like `ran: npm test` or
  `edited src/app.ts`. [Cost](#cost) gives the request's size.
- When the inbox may have missed a turn, it asks the same model, with the same two calls, to update it
  from the whole conversation. It forks the conversation for this, or reads
  the transcript after a resume.
- To fill the PRs tab, it runs read-only `gh` queries: `gh pr view`, and
  `gh api graphql` for review threads. They reach GitHub under your own `gh`
  sign-in. The inbox never reads your GitHub token.

**Programs it starts.**

| Program | When |
|---|---|
| `gh` | To fill the PRs tab |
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
  this session opens with `gh pr create`. It passes every call on unchanged,
  except calls to its own two tools. `record` saves a question, a task or a
  finding and `close` closes an item. The inbox answers these itself, so they run
  without a permission prompt.
- Permission prompts. While Claude Code asks you to approve a tool call, the
  inbox shows a row for it, then passes the request on unchanged. It never
  approves or denies a permission prompt.
- Tool descriptions. It lists its own two tools to Claude up front, instead
  of behind tool search. It leaves other tools' descriptions alone.
- Shell commands you run with `!`, and their output. A command that runs
  with nothing on stderr closes a task that asked you to run it.
- Session starts. After `/clear`, a resume or a fork, the inbox loads that
  conversation's items. It passes the event on unchanged.
- Your theme setting, to match its colors.

**What it keeps.** The inbox saves each session's items, and the PRs it
tracks, in Claude Code's plugin storage on this machine. It keeps the 40
most recent sessions and deletes older ones. An item can summarize part of
the conversation, so it may name the people in it. Nothing goes to the
plugin's author.

It also adds the `/inbox` command.

## Developing

[docs/developing.md](docs/developing.md) says how to run and build the inbox from a clone.
