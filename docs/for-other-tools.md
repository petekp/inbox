# What other tools may read

Other programs can read the fields and labels on this page. Inbox saves more
than this, and anything not listed here can change in any release.

## Session summaries

Claude Code, Codex, omp and Antigravity each keep one JSON file for every
running session with Inbox, in `$XDG_STATE_HOME/inbox/summaries`, else
`~/.local/state/inbox/summaries`.

- Read every file whose name ends in `.json`. The rest of the name can change,
  so take the session from `sessionId` and `client`.
- Inbox replaces a file in one step, so a reader never sees half of one.
- Inbox removes a session's file when the session ends. After a crash, it stays
  until another session of the same app writes its own file. The file of a chat
  closed in the ChatGPT app can stay for as long as the app runs.
- Only read these files. Inbox overwrites them.

| Field | Type | Holds |
|---|---|---|
| `format` | `1` | The number of this list. |
| `sessionId` | string | The id the agent's own app gives the session. |
| `client` | `"claude-code"`, `"codex"`, `"omp"` or `"antigravity"` | The app the session runs in. |
| `repo` | string or null | The repository the session works in, as `owner/name` on GitHub or `host/group/project` on GitLab. Null when Inbox knows of none. |
| `goal` | string or null | The session's goal, cut at 120 characters. |
| `steps[].id` | string | Names the step within its session. |
| `steps[].name` | string | A step of the goal, as Status names it: the work left while the step is open and Status knows it, else the step's outcome. Cut at 80 characters. The list has them in the order Status shows them, without the dropped ones. |
| `steps[].state` | `"done"`, `"under-way"` or `"to-come"` | Where the step is. |
| `steps[].isRunning` | boolean | Whether work on the step runs now. A step under way can wait with nothing running. |
| `counts.needsYou` | number | How many entries `asks` has. |
| `counts.findings` | number | How many entries `findings` has. |
| `asks[].id` | string | Names the entry within its session. |
| `asks[].kind` | `"stop"`, `"permission"`, `"dialog"`, `"question"`, `"task"` or `"pr"` | What waits on the person. `stop` is a session that stopped, such as at a usage limit. `permission` and `dialog` are open in the agent's own app. `pr` is a pull request, or several with a merge order, that the person can hand to the agent or merge. |
| `asks[].title` | string | What waits, in one line, cut at 200 characters. Inbox takes no longer question or task from `record`. |
| `asks[].at` | number | When it was added, in milliseconds since 1970, or 0 when not known. For an entry saved without a time, it is the time of the last reply. |
| `asks[].rowVersion` | string or null | Changes when the entry changes. Compare it only with another `rowVersion` of the same entry. |
| `asks[].pr.refs[]` | string | Only on a `pr` entry: each pull request it covers, as `owner/repo#12`, in the order to merge. |
| `asks[].steps[]` | string | The `id` of each unfinished step that a question or task holds up. |
| `findings[].title` | string | The finding in one line, cut at 140 characters. |
| `findings[].at` | number | When it was added, in milliseconds since 1970. |
| `handedOff[].kind` | `"question"`, `"task"` or `"finding"` | What the entry is. |
| `handedOff[].title` | string | The entry in one line, cut as in `asks` and `findings`. |
| `handedOff[].at` | number | When it was added, as `asks[].at` gives it. |
| `settled[]` | string | The `id` of a question or task that was answered, done, dismissed or closed by the agent. The list has the 12 settled last. It leaves out one that expired or no longer applies, a question sent back for its choices, and one whose message may not have reached the agent. |

`asks` and `findings` hold only what waits on the person. `handedOff` holds the
questions, tasks and findings that wait on the agent instead:

- The person handed it to the agent, such as with Fix or a typed reply. After a
  typed reply it is here until the agent has replied. A finding sent with Fix is
  here until it closes, even when the agent's turn has ended.
- The person answered it, or marked a task from the latest reply as done, and the
  agent may not have that message yet. Inbox may still hold the message so the
  person can cancel it, or it may be queued, being sent or unconfirmed. Inbox
  stops waiting for a message once it has read a later turn.

Every question, task and finding that has not closed is in exactly one of the
three lists. One whose message could not be sent is back in `asks` or
`findings`. A `pr` entry is only ever in `asks`: it leaves once the agent has it,
and comes back when the pull request needs the person again.

An older Inbox writes no `handedOff`, `settled`, `repo` or `steps`. Take a summary without
one of them as not known, never as empty.

## Labels on Herdr terminals

In a Herdr app terminal, Inbox sets these labels. A label with
nothing to say is not set.

| Label | Type | Holds |
|---|---|---|
| `inbox.session` | text | The `sessionId` of the terminal's session. |
| `inbox.status` | text | What waits on the person, or else what the session works on, in one line. |
| `inbox.needs-you` | whole number | How many questions, tasks and pull requests with an entry in `asks` wait. It leaves out an open permission or dialog, which `inbox.status` shows. Not set while `inbox.stop` is. |
| `inbox.findings` | whole number | How many findings are open. Not set while `inbox.stop` is. |
| `inbox.prs` | whole number | How many pull requests wait on the person and have no entry in `asks`. Not set while `inbox.stop` is. |
| `inbox.stop` | text | Why the session stopped, such as at a usage limit. A session whose process ended has a `stop` entry in `asks` and no label. |
| `inbox.panel` | text | The id of the Herdr pane that showed Inbox beside this terminal. The pane may have closed since. |

A terminal can keep its labels after its agent has crashed. Check that an agent
still runs there.

[The inbox in the Herdr app](herdr.md#several-agents-at-once) lists the labels
Inbox reads.

## When this list changes

- Skip a summary whose `format` you do not know, and say that you skipped it.
  Its fields may mean something else.
- Ignore a field, a `kind` or a `client` you do not know. Inbox can add one
  without a new `format`.
- A listed field or label that is renamed, removed or given another type comes
  with a new `format`. The labels share the number of the summaries.
  `links.json` has its own.

Two checks in `./scripts/check.sh` hold Inbox to this.
`codex/tests/for-other-tools.spec.ts` compares the tables with a summary and
labels that Inbox writes. `scripts/check-listed-fields.mjs` fails when a branch
changes or drops a row without a higher `format`.

## Which links work

While an Inbox pane is open in Herdr, it writes what it could read of other
tools to `$XDG_STATE_HOME/inbox/links.json`, else
`~/.local/state/inbox/links.json`. It writes the file once after Herdr starts,
when a result changes, and at least once an hour. Without the pane, the file is
missing or old. Take a link whose `at` is over two hours old as not known.

| Field | Type | Holds |
|---|---|---|
| `format` | `1` | The number of this list of fields. |
| `tool` | `"inbox"` | The program that wrote the file. |
| `version` | string | Inbox's version. |
| `links[].with` | `"herdr"` or `"coordinator"` | The other tool. |
| `links[].what` | string | What Inbox reads there, in the words of the next table. |
| `links[].state` | `"read"` or `"failed"` | Whether Inbox could read it. |
| `links[].found` | number | How many entries held it. |
| `links[].of` | number | How many entries could. |
| `links[].why` | string or null | Why the read failed. |
| `links[].at` | string | When Inbox wrote the file, such as `2026-01-31T09:30:00.000Z`. |

| `with` | `what` | `of` counts | `found` counts |
|---|---|---|---|
| `herdr` | `terminals` | The terminals Herdr lists | Those whose labels Inbox could read |
| `coordinator` | `which session a sub-session reports to` | The running sessions that [Coordinator](https://github.com/petekp/coordinator) put under another session with a `fleet.parent` label | Those whose parent Inbox found running |

The `coordinator` link is there only while a terminal has one of Coordinator's
labels. The file holds counts, and never a goal, a question, a name or a path.
