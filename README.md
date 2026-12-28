# Inbox

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/inbox-in-six-apps-dark.png">
  <img src="docs/images/inbox-in-six-apps-light.png" width="880" alt="Inbox in six apps. Codex asks how long to keep a guest’s cart and recommends 30 days.">
</picture>

I have ADHD. Working with an agent in a chat thread format is very cognitively taxing. The number of things you're having to hold in your head begins to compound the longer the session goes on. The questions, bugs, ideas, and tasks all begin to pile up and intermix making it difficult to keep everything in line.

Inbox provides immediately apparent relief here by giving your agent an organized, stable place to surface everything that needs a decision.

Go back through one of your longer sessions and read just *your* half of the conversation. How much of it do you think the agent could've written for you?

Say my agent asks me whether I'd prefer tabs or a sidebar. I have no idea. I haven't seen either. But I can tell you with a fairly high degree of certainty what my next prompt is going to be.

"Can you show me both?"

Today I can hit **Compare** in Inbox and ask my agent to try both approaches in my project. It puts together a page comparing the two and tells me which it recommends and why.

But why should I even have to hit Compare? I'd love to get to the point where I come back to two working versions of the app I can play with.

Inbox is a plugin for Claude Code, Codex, Antigravity and omp. In [Herdr](#several-agents-at-once), I can answer all of them from the same pane.

[Install Inbox](#install) · [Watch the demo](#how-it-works) · [Try it](#using-it) · [Cost](#cost) · [What Inbox can access](#what-it-runs-sends-and-changes)

Even better, Inbox provides your agent a place to surface latent issues and opportunities, ones that it might otherwise gloss over in the interest of exclusively addressing the task at hand.

Say I've asked my agent to add guest checkout. In the process it discovers a way to use the same coupon twice. I'd very much like to know about that. I'd also like it to finish guest checkout.

The agent puts the bug in **Finds** and keeps going. Tomorrow morning, when I may well have forgotten all about the coupon, I can hit **Fix** and the agent gets the details.

## How it works

https://github.com/user-attachments/assets/44672164-e88c-4c9a-97a4-56b87d38ab69

Each conversation has its own inbox. Your agent keeps it up to date as
it works. Inbox also checks each reply for questions you might have missed.

Answer in Inbox and your agent gets the message just as if you’d typed
it in chat. You can keep answering in chat, too. Once you’ve answered a
question or finished a task, it comes off the list.

| Tab | What you’ll find |
| --- | --- |
| **Status** | What’s done, what’s next and where the agent needs your help. |
| **Asks** | Questions and steps only you can take, like signing in. For design choices, **Compare** asks your agent to show the options side by side. |
| **Finds** | Bugs and ideas your agent noticed outside its current task. You decide whether to follow up. |
| **PRs** | Review comments, failed checks and merge conflicts. Ask your agent to fix a check or draft a reply. |

## Install

Inbox normally makes [two extra model calls](#cost) after each reply. They
count toward your plan or your provider’s bill. [See what gets sent](#what-it-runs-sends-and-changes).

If you're like me, just paste a link to this GitHub repo to your agent and ask it to install.

> Install https://github.com/petekp/inbox for me and show me how to open it.

If you want to do things the old way, proceed...

<details id="claude-code">
<summary><strong>Claude Code in the terminal</strong></summary>

Install Inbox at the Claude Code prompt in your terminal. It needs Claude Code 2.1.333 or later.

```text
/plugin install inbox --marketplace petekp/inbox
```

Answer `y` to add the marketplace. Choose the user scope to install Inbox
for both your terminal and local Code sessions in the Claude desktop app.

Type `/inbox` to open the pane or [`/inbox demo`](#using-it) to try a sample inbox.

</details>

<details id="claude-desktop-app">
<summary><strong>Claude desktop app</strong></summary>

Open a local Code session. If you installed Inbox for your user account in
the terminal, just type `/inbox`. Otherwise, follow these steps.

1. Click **+** beside the prompt, then **Plugins**, then **Manage plugins**.
2. On the Plugins page, click **Add** at the top right, then **Add
   marketplace**, then **Add from a repository**.
3. Type `petekp/inbox`, pick **inbox / petekp** from the list, and click
   **Sync**.
4. On Inbox, click **Add to this computer**, then **Continue** when the app
   asks about a plugin that runs code.
5. Go back to your session and type `/inbox` to open the pane.

This also installs Inbox for your terminal sessions. Cloud sessions in the
Claude app don’t support Inbox.

</details>

<details id="codex">
<summary><strong>Codex in the ChatGPT desktop app (macOS)</strong></summary>

Run these in a terminal on your Mac.

```sh
codex plugin marketplace add petekp/inbox
codex plugin add inbox@inbox
```

1. In ChatGPT, go to **Settings → Hooks → Inbox** and select **Trust all**.
   The hooks let Inbox follow the conversation and update after each reply.
2. Start a new Codex chat. Open the side panel at the top right, then
   choose **Inbox** on the new tab page. If the tile is missing, open
   the **⋯** menu and choose **Inbox**.

If your terminal can’t find `codex`, [use the copy inside ChatGPT](codex/README.md#install).
To use Inbox with the Codex CLI, you’ll need [Herdr](#several-agents-at-once).

</details>

<details id="antigravity">
<summary><strong>Antigravity desktop app and agy CLI</strong></summary>

You need Git, Node.js 22 or later and `agy` 1.5.30 or later. Run `agy login`
even if you only use the desktop app. The desktop app works on its own. To
use Inbox in the `agy` CLI too, open [Herdr](#several-agents-at-once)
once before installing.

```sh
git clone https://github.com/petekp/inbox
cd inbox
node antigravity/plugin/dist/install.mjs --home "$HOME"
```

Restart Antigravity and any running `agy` sessions. In the desktop app,
choose **+ → Plugins → Inbox** in the side pane. In `agy`, start a new session
in Herdr and send your first message, then type `/inbox` and press Enter twice.

[Antigravity setup and updates](antigravity/README.md)

</details>

<details id="omp">
<summary><strong>omp</strong></summary>

```sh
omp plugin marketplace add petekp/inbox
omp plugin install inbox@inbox-omp
```

Start a new omp session. Type `/inbox` to open the panel and press Esc to
close it. [Choose which model updates Inbox](#omp-model).

</details>

<details id="several-agents-at-once">
<summary><strong>Herdr · several agents at once</strong></summary>

The [Herdr app](docs/herdr.md) can show Inbox beside your terminal. Install
Inbox for each agent you use, then open it in a Herdr terminal.

- In Claude Code or omp, type `/inbox`. Choose **Install** when prompted,
  then type `/inbox` again.
- For Codex, accept the offer to install the Herdr panel in the Inbox tab
  in ChatGPT. Start `codex --no-daemon` in Herdr and send `$inbox:open` on its own.
- For `agy`, use the [Antigravity installer](#antigravity). Send your first
  message in a new session, then type `/inbox` and press Enter twice.

The panel follows the terminal you’re using. Choose **All** to see the
other sessions. Each answer goes to the agent that asked the question.
[How to use Herdr with several agents](docs/herdr.md#several-agents-at-once)

</details>

<details id="web-and-iphone">
<summary><strong>Web and iPhone (early alpha)</strong></summary>

The [web and iPhone apps](exact/README.md) are early versions you build
yourself. Connect the helper on your Mac to the sessions you want to see,
then pair each device.

</details>

## Using it

A new conversation starts with an empty inbox. In Claude Code or omp,
`/inbox demo` lets you try the controls on sample items. Your answers stay in
the demo. Run the command again in Claude Code or close the panel in omp to exit.

To try Inbox in a real conversation, send your agent this message.

> I want people to be able to check out without creating an account.
> Ask me about the product decisions we need to make, one at a time.
> Don’t change any files yet.

Open **Asks** to see which decision your agent brings you first. Choose
an answer, write your own or press **Explain** for more detail. You have a
few seconds to press **Cancel** before Inbox sends your answer.

If you quit while typing, open **Reply** on the same item to continue.

If you dismiss something by mistake, press **Undo** within a few seconds.
After that, ask your agent to bring it back. Open **Help** to see the keys for your app.

### PRs

To track pull requests, sign in to the GitHub CLI (`gh`). For GitLab merge
requests, sign in to `glab`. Inbox tracks requests from your conversation
and current branch. You can use the other tabs without either tool.

### Status

Inbox suggests a goal based on the conversation. You can edit or remove it,
or set your own, like “Version 2.5 is in the store.” Status lists the steps
left and shows which ones need your input. You can open the question or
task that’s holding up a step.

After four hours away, you can see what changed while you were gone.
If the agent stopped unexpectedly, Status says so. You can
ask it to continue once it can take a message.

## Cost

Inbox normally makes two extra model calls after each reply. One updates
questions, tasks and findings. The other updates **Status**. On a long task,
Status can also update while the agent works.

Claude Code uses Sonnet. Codex and Antigravity use your Codex and `agy`
sign-ins. In omp, your provider bills the calls at the selected model’s rate.
[See token counts and cost estimates](docs/cost.md).

## What it runs, sends and changes

Inbox saves your list and unfinished replies locally.

When a similar question comes up, Inbox can show you and your agent the
earlier question, your answer and the project name. These can come from
another project or app on the same computer.

Your agent may use an earlier answer without asking again. Inbox tells it
that a one-time approval covers only the original request.

To update the list, Inbox sends your prompt, the agent’s reply and a summary
of tool activity to a model through your account. If Inbox misses a reply in
Claude Code, it can send the model the whole conversation to catch up.

**Explain** asks your agent for more information. **Fix** asks it to do the
work. **File issue** can create an issue in your tracker. These requests
go to the agent as messages from you.

Inbox reads pull requests using your `gh` or `glab` sign-in. Pressing
**Re-run** on an eligible cancelled check asks GitHub or GitLab to run it again.

Inbox doesn’t send your conversations to the plugin’s author. If you
[report a problem with Inbox](docs/fault-reports.md), your agent asks
you to approve the text before posting an issue on GitHub.

<details>
<summary>Model requests and local storage</summary>

- Claude Code uses its connection to Anthropic. [Codex](codex/README.md)
  runs `codex exec`. [Antigravity](antigravity/README.md) runs `agy acp`.
  In omp, the calls go to your configured model provider.
- In Claude Code, the first call reads the list and which tab you’re on.
  The second reads Status, open questions and tasks, and any task list the
  agent supplied. Long inputs are shortened.
- Claude Code stores your items, tracked pull requests and unfinished replies
  in plugin storage. It keeps up to 40 ended sessions, or fewer if storage fills.
  Items can name people.
- Inbox looks for previous answers in the last 180 days of local question
  history.

</details>

<details>
<summary>Claude Code hooks and permissions</summary>

Inbox adds the `/inbox` command and gives Claude instructions and tools.
It tells Claude when you answer a question or the list changes. After
Claude shortens a long conversation, Inbox reminds it which items are open.

- Inbox reads tool calls to summarize activity, show questions and find
  pull requests opened with `gh pr create`. Its own tools run without a
  permission prompt. They record and close items and order pull requests.
- When Claude asks for permission to use a tool, Inbox can show the prompt.
  It leaves the decision to you.
- Inbox sees shell commands you run with `!` and their output. It uses them
  to check whether you completed a task.
- Inbox loads the conversation’s items after `/clear`, a resume or a fork.
  It reads your theme setting to match your colors.
- Pressing **Resume** after a stopped turn sends `Continue`. Marking a task
  **Done** tells Claude after a few seconds or when its current turn ends.

</details>

<details>
<summary>Programs and commands Inbox runs in Claude Code</summary>

| Program | What Inbox uses it for |
| --- | --- |
| `git` | Read your current branch and remotes. |
| `gh` | Read GitHub pull requests, review threads and rate limits. **Re-run** uses `gh run rerun --failed`. |
| `glab` | Read GitLab merge requests. **Re-run** can retry a pipeline. |
| `sh -c` | Check a file’s path and type before opening it, or list the GitLab hosts configured in `glab`. |
| `ssh -G` | Resolve an SSH alias to a host name without connecting. |
| `open` | Open links and files you select. Folders, executables and unknown file types appear in Finder. |
| `herdr pane report-metadata` | Show counts in the Herdr sidebar when running in a Herdr pane. |

The `gh` and `glab` tools handle authentication. Inbox doesn’t read their
tokens. The other agents use the same queries to fill the PRs tab.

</details>

## Setup help

<details id="update">
<summary><strong>Update Inbox</strong></summary>

For **Claude Code** and the **Claude desktop app**, run these in a terminal.

```sh
claude plugin marketplace update inbox
claude plugin update inbox
```

Run `/reload-plugins` in open sessions and restart the Claude app. To turn on
automatic updates, open `/plugin` in the terminal and select **Marketplaces**.

For **Codex**, run these in a terminal.

```sh
codex plugin marketplace upgrade
codex plugin add inbox@inbox
```

Restart ChatGPT, trust the Inbox hooks again and start a new chat.

For **Antigravity** and **agy**, [run the installer again](antigravity/README.md#update).

For **omp**, run these commands and restart omp.

```sh
omp plugin marketplace update inbox-omp
omp plugin upgrade inbox@inbox-omp
```

The **Herdr** panel updates when you start an agent with the new plugin.

</details>

<details id="managed-claude-code">
<summary><strong>Claude Code over SSH or on a managed computer</strong></summary>

For SSH sessions, install Inbox on the remote host too. The pane hasn’t
been verified over SSH.

If your organization manages Claude Code, a personal install may wait for
your first message after `/clear` or resume before loading the list.
Permission prompts can take longer to appear. Ask your admin to include
Inbox in managed settings.

- If `allowManagedModsOnly` is on, an admin must distribute Inbox as a
  managed mod. Listing it in settings alone won’t work.
- Managed `allowedMcpServers` can block Inbox’s tools even if the list
  includes Inbox. In the desktop app this can happen when the admin turns
  off **Allow local MCP servers**.

</details>

<details id="omp-model">
<summary><strong>Choose a model for omp</strong></summary>

Inbox picks the first model omp can use in this order.

1. Your `@inbox` model.
2. The newest Sonnet from the `anthropic` provider.
3. The newest Sonnet from your other providers.
4. Your `@smol` model.

If a call fails, Inbox doesn’t retry it with another provider.

To set `@inbox`, add it under `modelRoles` in omp's `config.yml`, then restart
omp:

```yaml
modelRoles:
  inbox: anthropic/claude-sonnet-5-5
```

Only Sonnet is tested. [Model selection and costs](docs/cost.md#models-in-omp)

</details>

## Developing

[Build Inbox from source](docs/developing.md) · [Design principles](docs/principles.md) · [Report a problem](docs/fault-reports.md)
