# Reporting a fault in Inbox

Inbox comes with a skill that tells your agent what to do when Inbox itself goes wrong, such as a `record` call that errors or a button that does nothing. The agent finishes your task first. Then it notes the fault on your computer, tells you in one line, and can draft a GitHub issue if you ask.

You can start it yourself: tell your agent what Inbox did wrong, or type `/inbox:report` in Claude Code, `$inbox:report` in Codex, `/skill:inbox-report` in omp or `/inbox:report` in Antigravity. The agent then shows you a draft, and still posts nothing without your yes to its text.

## What stays on your computer

The agent adds one line for each new fault to `~/.local/state/inbox/faults.md`, or to `inbox/faults.md` under `XDG_STATE_HOME` when you set it. The line holds the date, the Inbox version, the app, what Inbox did and what it should have done. The skill tells the agent to leave out everything about your work: code, file paths, links, and the names of projects, branches and people. Nothing reads the file or sends it. You can delete it at any time.

The agent tries that write once, as the last command of the task. What happens depends on your app's permission settings. With the defaults:

- Claude Code asks you before the write. If you decline, the agent mentions the fault in its reply and does not try again.
- Codex's sandbox refuses the write without asking you, so the fault is only in the reply.
- omp writes the line without asking.
- Antigravity may ask you before the write.

## What is sent, and when

Nothing is sent until you approve the exact text. When you ask for a report, the agent:

1. Reads the titles of the open issues with `gh`, and gives you the link if one covers the same fault. It searches for nothing, so your fault's wording stays on your computer.
2. Shows you the title and body. The issue is public and posted from your GitHub account.
3. Posts it after your yes. Any change to the text needs a new yes.

Without a signed-in `gh`, the agent gives you the text and the link to [open an issue](https://github.com/petekp/inbox/issues/new) yourself.

A fault that could let someone read your data or act as you does not belong in a public issue. The agent gives you the link to the repo's [private form](https://github.com/petekp/inbox/security/advisories/new) instead, and you fill it in yourself.

## Changing the skill

The text is in `scripts/report-skill.md`. `node scripts/build-report-skill.mjs` writes each app's copy with that app's name and the version from that app's manifest. `./scripts/check.sh` fails when a copy is out of date. omp shows its agent only the first 100 characters of a skill's description until it has made a shorter one of its own, so the description's first sentence says when to leave the skill alone.

Two agent-suite cases in `evals/agent-cases/fault-report.json` cover it: a fault in Inbox, and a bug in the person's own app that reads like one.
