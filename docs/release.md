# Releasing

Pull requests merge into the `next` branch. A release fast-forwards `main` to `next`. A new install takes `main` as soon as it is pushed. An existing install updates only when the version changes, so the bump is what ships a build to most people.

Run the automated checks on the `next` commit you will release, before `main` moves.

Release a `next` commit whose bundles match its sources. Pull requests carry source only, and after each push to `next` the `bundles` workflow commits the rebuilt bundles as "Rebuild bundles for <short sha>". Before you pick the commit, wait for that workflow's latest run to finish, with `gh run list --workflow bundles.yml --branch next --limit 3`, and pull `next` again. CI on `main` fails when a committed bundle does not match its sources, and `./scripts/bundles.sh check` runs the same check locally.

## 1. Run the automated checks

Write the engine types first, with the Claude Code the release is checked against. `check.sh` type-checks against whatever `.claude-plugin/types` holds, and a session writes that folder only when it loads the mod from this checkout, so types an older session wrote hide what the current engine requires. One session writes them:

```sh
claude -p --plugin-dir "$PWD" --no-session-persistence --model haiku 'Reply with the single word ok.'
```

It writes them even when an installed inbox loads ahead of this copy, in which case the output says the hooks module did not load. `.claude-plugin/types/claude-code/index.d.ts` names the version that wrote them.

Send each command's output to a log file and check its exit status. Each must exit 0.

| Command | What it checks |
| --- | --- |
| `./scripts/check.sh` | Formatting, file sizes, plugin validation, structure, matching manifest versions, type checks, host tests and builds of the bundles tracked in Git. |
| `./scripts/bundles.sh check` | That the committed bundles match their sources. It refuses to run while the working tree's bundles differ from HEAD's, and `./scripts/bundles.sh restore` puts them back. |
| `./scripts/eval.sh --suite status --judge-pages evals/judge-pages` | That the judge gives a verdict on the check each hand-written page tests. Read the mistakes and refused lines it lists: they block nothing. |
| `./scripts/eval.sh --release` | Ten behaviors that must hold, such as Codex asking before it merges, across Claude Code, Codex, omp and agy. It plans 120 calls, 12 for each behavior, with at most 160 when calls are retried, and fails when one behavior fails 5 or more of its 12. The omp runs need a Claude sign-in in omp: run `omp`, then `/login`. The agy runs need agy signed in. |

The evals call models, so they take a while and use your plans.

`--release` refuses a behavior whose case, text a model reads or requested model changed since it was last measured. Measure it again with `./scripts/eval.sh --release --calibrate --endpoint <id>`, which makes 24 calls and admits it at 2 failures or fewer. Then commit `evals/release-admitted.json`. `./scripts/eval.sh --release --dry-run` calls no model and lists each behavior with its state.

List the pull requests since the last version that changed text a model reads, and check that each one names the eval run that tested it. When one names none, compare its suite with the last version: `./scripts/eval.sh --compare v<last version> --suite <model, agent or status> --agent all --runs 3 --no-confirm`. Add `--dry-run` first to see the calls: at 3 runs, comparing every suite plans about 1,400, and at the default 18 runs more than 8,000. `--compare` cannot read v0.10.1 or an earlier version, which lack `evals/compare-slice.ts`. There, run the suite itself.

On a Mac that several sessions share, run one heavy job at a time. `./scripts/inbox-slot run -- ./scripts/check.sh` waits for the slot, runs the command and releases the slot when the command exits. Boot the `inbox-ui` VM with `./scripts/inbox-slot vm start --holder <label>`, where the label says who holds it, such as a terminal name. It runs the vm-slot script's `take`, which boots the VM on the M4 Max or the M2, whichever has a free place, and passes `--on <mac>` and `--no-wait` through. The VM has its own place, so `check.sh` and the VM do not wait on each other. vm-slot holds a VM for 2 hours unless it is renewed. It boots with no window, and its log, `vm-slot-inbox-ui.log` in the fleet state folder on that Mac, holds the VNC address. A person signs in through VNC or Screen Sharing. Run the command from your own Mac, never inside ssh to the M2, since vm-slot cannot reach the M4 Max from there. Never boot with a bare `tart run`. `./scripts/inbox-slot vm stop --holder <label>` runs the vm-slot script's `stop`, which shuts the guest down. `./scripts/inbox-slot status` shows who holds the slot, by terminal or PID, and the vm-slot script's `status` shows who holds each VM, with its label. A job that waits for the slot prints the holder's terminal or PID, what it holds the slot for and how long it has held it. When the holder is the waiting job's own terminal, the message says so. For a hold made by `take`, it names `./scripts/inbox-slot release`. For a hold made by `run`, it says the slot frees when that command exits. `check.sh` does not take the slot itself, so CI and other contributors run it unchanged.

## 2. List what changed

Run `git log --oneline v<last version>..next`. With hundreds of commits, read the merged pull requests instead: `gh pr list --state merged --base next --search "merged:>=<tag date>"`. For each change, find its row in "After you change X, check Y" in [looks.md](looks.md), and add that row's checks to the live pass.

## 3. Prepare a test machine

Use a Mac or a macOS VM other than the one you work on, so the pass cannot touch your real inbox. It needs Claude Code, the Claude desktop app and the ChatGPT app, each signed in, and `gh` installed and signed in. It also needs a sample project whose GitHub remote has an open PR, for the PRs check. Install the previous release there and use it in at least four sessions, so each look can open a different one with saved state. omp needs to be installed and signed in to a provider. agy needs to be installed and signed in. The Herdr app needs to be installed with no inbox mod in its `mods/` folder, so the install check has a mod to install. Its app home is `~/.config/herdr-app`, or `HERDR_APP_HOME`.

1. Copy the saved state aside. The mod keeps it in `~/.claude/plugins/store/`, in the file whose name starts with `inbox`. Codex keeps one file per session in `~/.codex/plugins/data/inbox-inbox/sessions/`. Note which version wrote them.
2. Fast-forward `main` to the `next` commit you checked, and push it with `git push origin <commit>:main`. Then install `main` as the README's Install section says. Remove the plugin first in both agents, since an install with the same version label does not update.
3. Confirm each agent runs `main`. Compare a few installed files with `git show main:<path>`: Claude Code's copy is at the `installPath` in `~/.claude/plugins/installed_plugins.json`, and Codex's is in `~/.codex/plugins/cache/inbox/inbox/<version>/`. The ChatGPT app reinstalls the plugin from GitHub when it opens, so check Codex's copy after the app is open.
4. Trust the Codex plugin's hooks, as the README says.

An agent on the test machine may have real connectors, such as an issue tracker. Deny any write it asks to approve during the pass.

## 4. Run the live pass in each look

Run the pass in six looks, one at a time: Claude Code in a terminal, a Code session in the Claude desktop app, the Inbox tab in the ChatGPT app, omp in a terminal, the side pane in `Antigravity.app`, and the inbox panel in the Herdr app. Quit the other desktop app first. Use a small sample project in Git. The omp and `agy` CLI passes are described below the table. `Antigravity.app` and Herdr have their own pages, [release-antigravity.md](release-antigravity.md) and [release-herdr.md](release-herdr.md).

Note the model each agent runs. A new install of Claude Code may default to a smaller model than the evals use, and the agent's side of a check can differ with the model.

Capture each result and read the capture. A row's Undo lasts a few seconds, so capture right after the press. For each look, note which states you did not see.

| Check | Do | Expect |
| --- | --- | --- |
| Saved state | Open a session the previous release saved and no earlier look has opened. Open the inbox before the first turn. | The rows the previous release saved are there, and nothing errors. |
| Question | Give the agent a task that ends in a choice. Then press an answer. | An Asks row with the choices, the recommended one first. The answer goes to the agent as your message, and the row shows its ✓. |
| Cancel | Press an answer, then Cancel while the row reads "Sending: …". Do the same with a typed reply and with Fix. | Nothing reaches the agent, and the row opens again. A canceled reply keeps its draft. |
| Task | Ask for something only you can do, such as signing in with a command. Press its copy step. | A task row with a step for the command. The press shows "✓ Copied". |
| Finding | Point the agent at a bug outside its task. Press Explain, then Dismiss, then Undo. | A Finds row. Each press shows its result, and Undo brings the row back. |
| Dialog | Have the agent ask two questions through its question dialog, in two separate dialogs. Answer the first, and dismiss the second: Escape in the terminal, Skip in the desktop app. In Codex, answer in the open Inbox tab, then close the tab and answer another in its dialog. | The answered question does not stay open. The dismissed one becomes an Asks row. Skip sends "[No preference]", so it adds no row. In Codex a dialog opens only with the tab closed, and either answer closes the row. |
| Answer during a turn | In Codex, have the agent ask a question, then run several short commands. Answer meanwhile. Repeat, and interrupt right after. | The agent reads the answer after its next command. After an interrupt, it arrives once, or its row offers Try again. |
| Reply while closing | Start typing a reply on a row, and have the agent close that row. | The row stays in place until you send or discard the reply. |
| Status | Give the agent two jobs, and make one of them end in a question for you. Open the Status tab after each reply. | A head names what the session is focused on. Each part of the work shows with where it stands. The part the open question holds up keeps its own mark in the question's color, with the question on a ? line under it, and the question's Asks row reads "Holds up" and the part's name. View question, on that line, opens that row. A part that waits on an open PR, or names one, has the PR's number at its right end, which opens the PR. The line under the part says where the PR stands. |
| Collapse | Open an Asks row. Press its title, then press it again. Select a row and press `z`. Open a row's reply field, type, and press the title. In the Claude app, click only. Then resume the session. | The first press collapses the row to its title, and the second expands it. `z` does the same. No other row opens. The reply field closes and keeps its draft. A collapsed row stays collapsed, after the resume too, until something new arrives on it, such as the agent recording it again. |
| Empty tabs | Clear every row so a tab is empty, then open Asks, Finds, PRs and Status. On PRs, rename `gh` and reopen the tab. On Status, open the goal field. | Each tab shows its own empty text, centred. The inline terminal and omp keep it at the top left. PRs reads "Checking for PRs…" while it reads, then "No PRs", and with `gh` renamed its hint becomes the `gh` text from the PRs row at the next read, up to 2 minutes later, with Refresh PRs under it. The empty Status text stays while the goal field is open. |
| PR order | With three open PRs, have the agent rank two of them with `order_prs`. Open the PRs tab. | The two ranked PRs come first, in the agent's order, with no rank number. A muted "Other PRs" line starts the third. With all three ranked, or none, there is no line. |
| Tabs | Open the inbox, then press 1, 2, 3 and 4. | The tabs are Status, Asks, Finds and PRs, on 1 to 4. No footer shows a version. Open Help: the right end of the Keys title reads `Inbox v<version>`, with no `· next`. |
| PRs | Open the PRs tab with `gh` signed in. Then rename the `gh` binary, wait until the last read is 2 minutes old, reopen the tab, and rename it back. Taking `gh` off `PATH` is not enough, since the inbox also looks for `/opt/homebrew/bin/gh` and `/usr/local/bin/gh`. | Your PRs, then "The inbox could not find gh. It needs gh to read your PRs." |
| Resume | Resume the session in Claude Code, or reopen the thread in Codex. Then ask a new question. | The rows come back, and the agent can still record. |
| Agent replies | Read the agent's replies throughout the pass. | No reply shows an inbox id, such as `i3` or `f4`. |

In omp, run the pass with a fresh `HOME` set on each command, so it cannot touch your real `~/.omp`. Install from the marketplace instead of with `-e`: `omp plugin marketplace add <repo path or GitHub repo>`, then `omp plugin install inbox@inbox-omp`. A fresh `HOME` opens omp's setup first: press Escape until the prompt shows. Run the Question, Task, Finding, Status, Collapse, Empty tabs, PR order, Reply while closing, PRs, Resume and Agent replies rows, and these:

| Check | Do | Expect |
| --- | --- | --- |
| Band | Start omp in the sample project. | The band shows above the prompt and names `/inbox`. |
| Panel | Run `/inbox`, switch tabs with Tab and `1` to `4`, and close with Escape. | The panel opens over the band and shows each of the four tabs, Status first. The band returns on close. |
| Press that sends | Press an answer on a question row. | The agent receives your message, and the row shows its ✓. |

In the `agy` CLI, the inbox shows in the Herdr app's panel. Install it as [antigravity/README.md](../antigravity/README.md) says, on the test machine, and note the agy version. First remove both `<app home>/mods/inbox` and `<app home>/inbox/herdr-mod.json`, since a saved answer stops the install. Run these rows before the Herdr pass, then run that pass's shared rows with agy too. Run each agy command for these rows in its own Herdr app terminal, and the `herdr-app` commands in another.

| Check | Do | Expect |
| --- | --- | --- |
| Install | Run the README's install commands. Then run `agy plugin list` and `agy plugin validate --strict ~/.gemini/config/plugins/inbox`. | The install prints the plugin's folder and "Installed the inbox mod in Herdr in" its folder. `herdr-mod.json` has `"answer":"installed"`. agy lists `inbox (enabled)`, and the validation passes. Remove `mods/inbox` and `herdr-mod.json` again before the Herdr pass's Install row. |
| Open | Start agy in an app terminal and send a first message. Then split a panel for it with the `herdr-app do pane.split` command in the agy README. | The panel shows agy's session. |
| Stays off | Run `agy -p "say hi"` in an app terminal. Start `agy` in a terminal outside the Herdr app, and note its pid with `pgrep -n agy`. | Neither adds a file to `<app home>/inbox/sessions/`. In `~/.gemini/antigravity-cli/plugin_data/inbox/activation/`, the file named for the second agy's pid holds `"isHost":false` and "agy runs outside a Herdr terminal". Quit that agy. |
| Sign-in | Give the agent a task that ends in a choice for you, and wait for its reply. | An Asks row with the choice appears, and Status names the task. The Status tab's status line shows no failure. |
| Permission hook | Have the agent record a question. Then have it call a read-only tool of another MCP server, one with no saved permission, and choose "always allow … (Persist to settings.json)". In a new agy session, have it call that tool again. | The agent calls `record` through `call_mcp_tool`, and agy shows no permission prompt for it. The other server's first call asks. Its call in the new session runs with no prompt. |
| Waits on you | Leave auto mode, which runs commands without asking. Have the agent run a command that agy asks permission for. Open Asks, then answer in agy. Repeat with a question agy asks through its own question dialog. | Each shows in Asks as an open ask with its kind and text while agy waits, and goes when you answer in agy. |
| Esc | Press Esc mid-turn, and deny a permission prompt in another turn. | Each turn ends: the running mark stops, and no permission row stays. |
| Draft | Have the agent record a question. Type a few words into agy's prompt by hand and leave them unsent. Press an answer in the panel, and keep the draft past `draft_wait` (60 seconds by default, in `~/.config/herdr-core/config.toml`). Then clear the draft with ctrl+u. Keys sent with `hc keys` do not count as a draft. Key events from macOS System Events do. | The draft stays as typed, and the row reads "Queued:" and the answer while it stays. After ctrl+u, the answer reaches the same conversation once, and the row shows its ✓. An answer typed onto the end of the draft is a failure: agy reads both as one message, and the row reads unconfirmed. |
| Plan mode | In plan mode, press an answer. Then have the agent end a turn with a plan to approve, and press another. | Each answer reaches the agent once, and its row shows its ✓. Asks shows no "Allow plan?" row. |
| Background command | Have the agent start a command that runs for minutes in the background and reply. Then press Explain on a row. | The message goes out at once, and Status updates before the command ends. |
| Fork | With a question open, send `/fork` and then a message. | The panel shows the parent's question, and the agent names it as open. |
| Update | Copy `main.js` from an older commit that changed `herdr/mods/inbox` into Herdr's `mods/inbox/`, then run the install command again. | The install prints "Updated the inbox mod in Herdr in" its folder, and `mods/inbox/main.js` matches the build. |

In Codex, also check that old session files are deleted. Put more than 40 session files in a copy of the data folder, start a session, and confirm that only the oldest ones are gone.

Run the Herdr app's pass after the other looks.

Fix what the pass finds before you bump. A problem you ship anyway goes in the release notes.

## 5. Bump and release

Installs update as soon as the bump is pushed, so the release notes are written first and published right after the push.

1. Write the release notes to a file outside the repo, with the `release-notes` skill from [petekp/claude-code-setup](https://github.com/petekp/claude-code-setup/tree/main/skills/release-notes). Without it, use its order: one line on the effect people will notice most, what they'll notice in each look, how to update in each agent, then the technical changes.
2. Set the new version in `.claude-plugin/plugin.json`, `codex/plugin/.codex-plugin/plugin.json`, `omp/package.json` and `antigravity/package.json`. Then run `node scripts/build-report-skill.mjs`, which writes the version into the fault report skills. The Codex, omp and agy builds embed the version from their own manifests. `./scripts/check.sh` fails when they differ.
3. Run `./scripts/check.sh`, which builds the bundles with the new version.
4. Commit all the version files and skills from step 2 as "Bump to x.y.z" on `next`, and push `next`. Put the bundles back first with `./scripts/bundles.sh restore`, since the `bundles` workflow rebuilds them.
5. Wait for the workflow's run for the bump to finish, with `gh run list --workflow bundles.yml --branch next --limit 3`. Pull `next`: its tip is now "Rebuild bundles for <bump sha>". Run `./scripts/bundles.sh check` there.
6. Tag that commit `vx.y.z`. Push the tag, and the same commit to `main`. CI on `main` checks its bundles again.
7. Publish the release at once with `gh release create vx.y.z --notes-file <notes file>`.
