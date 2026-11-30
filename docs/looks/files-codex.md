# Files: Codex

Part of [the look map](../looks.md#files).

| File | Role |
| --- | --- |
| `codex/src/tab.tsx` | Codex adapter. The tab's entry: `App`, `draw`, the key and pointer listeners, and the start that connects to Codex. |
| `codex/src/tab-state.ts` | Codex adapter. The page's state. `tabState` holds each value that more than one tab file sets, and the file also holds the shared maps and sets and the row types. |
| `codex/src/tab-host.ts` | Codex adapter. The bridge to Codex: timers, `request` and `callTool`, the message listener, the host's theme, and `dispose`. |
| `codex/src/tab-motion.ts` | Codex adapter. Motion: measured heights, the animation each row state starts, tab widths and folds. |
| `codex/src/tab-end-lines.ts` | Codex adapter. Fades in an Asks group's new empty note or Closed fold once the group's end has nearly grown to hold it, and grows in a Closed list a draw brings in under an open fold. |
| `codex/src/tab-count-motion.ts` | Codex adapter. A tab's count that comes or goes fades while its box's width springs, so the tabs after it glide. |
| `codex/src/tab-collapse.ts` | Codex adapter. A closing or settling row's collapse: the height it comes to rest at and the fades of what it drew open. A closing row whose closed form changes during the close moves to its new rest height. |
| `codex/src/tab-panel-fade.ts` | Codex adapter. A row's panel fades: through a list of steps, the parts of a closing panel that fade, and a faint turned-back panel's close. |
| `codex/src/tab-form-swap.ts` | Codex adapter. The fades of a row's change between its settled form and another: the form it leaves, drawn over the form it takes, fades out while the height holds, and the new form's lines fade in once the height moves. |
| `codex/src/tab-wake.ts` | Codex adapter. The timed work after a draw: scrolling the open row into view, and the draw when the next move ends. |
| `codex/src/tab-places.ts` | Codex adapter. Where the page was scrolled on each tab when the tab last showed, so a tab the person goes back to opens there, and a tab the look moved to or Help opens at its top. |
| `codex/src/tab-scroll.ts` | Codex adapter. Scrolls a row into view with the least move, on two of the row glides' springs in a row, so a scroll eases in and a new target keeps its speed. |
| `codex/src/tab-glide.ts` | Codex adapter. The Web Animations each move plays: the spring glide of a height or offset, and fades. |
| `codex/src/tab-new-keys.ts` | Codex adapter. Fades in the buttons a draw brings into a block it drew before, such as a row's buttons that come back as its reply field closes, once the block's box has nearly grown to hold them. |
| `codex/src/tab-title-motion.ts` | Codex adapter. When a row's title fades between its full and clamped forms while its line grows or shrinks, so the fade runs while the line rests and the line never cuts a line of the title that shows. |
| `codex/src/tab-page-variables.ts` | Codex adapter. The shared spacing scale and motion lengths, set as the CSS variables the tab's styles read. |
| `codex/src/tab-fold-all.ts` | Codex adapter. `toggleStatusFold` opens or shuts a Status fold, with `foldMotion`, its list's motion key. `foldAllHere` applies a fold-all to the tab's folds through each fold's own toggle, so each animates and saves as a single click would, and `clickFold` turns an Option-click on a fold into a fold-all. |
| `codex/src/tab-title-cut.tsx` | Codex adapter. A row's title part, whose clamped form cuts the title at a word (`cutLine`), measured in a hidden copy at the part's width, and a settled row's title part, cut at a word to one line. |
| `codex/src/tab-title-tint.tsx` | Codex adapter. A row's title in a span whose tint a Web Animation fades from the clock's point, so a row drawn again mid-fade does not start over. |
| `codex/src/tab-motion-keys.ts` | Codex adapter. The motion keys of the Status page's rows, and which row draws the same line in the other list. |
| `codex/src/tab-line-move.ts` | Codex adapter. Moves a Status row that enters while the row for the same line in the other list leaves, as a subject does when Remove or Undo on the goal moves it, from the leaving row's box to its place, with its tree lines. Holds the rows in its way, and rows that enter far from their place, out of sight until the move ends. |
| `codex/src/tab-leave-in-place.ts` | Codex adapter. Keeps a shown Status row that fades out, such as one that leaves or one faded out of a glide's way, where it is drawn until its fade ends. So the layout moving under it, as when Undo on the goal opens the goal's space, does not slide it down the page. |
| `codex/src/tab-goal-text.ts` | Codex adapter. Fades in the goal's text, such as the line that says no goal is set, after the lines it replaces have left. |
| `codex/src/tab-line-steps.ts` | Codex adapter. Steps lines that come and go, such as banners and a press's status, through the row states, so a line enters and leaves from its place. Says how a Status connector moves with the rows it joins. |
| `codex/src/tab-connectors.ts` | Codex adapter. Fades a Status connector in on the fade of the first row it joins, so the line waits with that row for its space to open. |
| `codex/src/tab-status-steps.ts` | Codex adapter. Steps the Status page's lines, the goal's milestones and the lines under the goal's text with `stepLines`. |
| `codex/src/tab-swap.ts` | Codex adapter. The swap to the server's newer page, and the state the old page hands to it. |
| `codex/src/tab-ui.ts` | Codex adapter. Runs the tab on the shared controller: `dispatch` sends each event to `reduceUi` and runs the commands it returns, `read` and `poll` read the view, `pressRow` sends a press, and one timer wakes the tab at the controller's `nextWakeAt`. A press on a row waits behind a press drawn applied on it. |
| `codex/src/tab-press.ts` | Codex adapter. Reads of the presses out in the controller's state that need no rows: the press out on a row, the Undos under way, and when the oldest press began. |
| `codex/src/tab-shown-press.ts` | Codex adapter. The tab view with the presses the tab draws applied before the server answers them, kept for as long as the view and those presses stay the same. |
| `codex/src/tab-rows.tsx` | Codex adapter. Each tab's rows, built from the view, with the actions each row's buttons press. |
| `codex/src/tab-part-gap.ts` | Codex adapter. `partAttrs` names a part of an open row and sets its top padding, and `--above` for the tree's strokes, from `partGap`. |
| `codex/src/tab-ask-tree.tsx` | Codex adapter. An open row's Holds up line, context and option lines as the `.tree` its ? or □ starts. |
| `codex/src/tab-parts.tsx` | Codex adapter. Parts several views draw: marks, group titles, banners, key buttons, the Undo place, inline text, and a row's feedback. |
| `codex/src/tab-parted.tsx` | Codex adapter. `Sep`, the ` · ` that leads each part of a `.parted` line, so a part that starts a line hides its dot. Its layout is in `tab-css/parted.css`. |
| `codex/src/tab-list.tsx` | Codex adapter. A list's rows: the motion state of each, the row line, its open panel, and settled rows with Undo. |
| `codex/src/tab-panel-lines.ts` | Codex adapter. A row's press as its line draws it, and the motion state of the press status under an open row's buttons and its status lines above them, on every tab. |
| `codex/src/tab-held-after.ts` | Codex adapter. The status an open row's line keeps after its title while the row's status goes under its buttons, by `core/view/held-line.ts:stepHeldLine`. A status that lets go fades out, and the tab draws again when its fade ends. |
| `codex/src/tab-groups.tsx` | Codex adapter. The Asks and Finds tabs: their groups, empty lines and Closed folds. |
| `codex/src/tab-prs.tsx` | Codex adapter. The PRs tab: PR blocks, their keys, the order lines, and settled PRs. |
| `codex/src/tab-pr-steps.ts` | Codex adapter. The motion state of each PR block, PR row, PR group, press line and the tab's own buttons on the PRs tab, through the row states. |
| `codex/src/tab-pr-lines.ts` | Codex adapter. The press status under a PR block's buttons and under the order's changed line. |
| `codex/src/tab-status.tsx` | Codex adapter. The Status tab: the goal and its milestones, a met goal's folded milestones, and the goal's text field. |
| `codex/src/tab-status-milestone.tsx` | Codex adapter. A milestone's line on the Status tab, with what a subject's row draws when one stands in its place. |
| `codex/src/tab-status-line.tsx` | Codex adapter. A Status row with its keys and presses, and the fitting of merged lines to the width. |
| `codex/src/tab-shown.ts` | Codex adapter. The Status subject rows the tab had on screen since its last view request, which the request sends. |
| `codex/src/tab-status-fold.tsx` | Codex adapter. A Status parent's name line as its fold: the chevron after it, the click and keyboard press, and the collapse it sends. |
| `codex/src/tab-status-part.tsx` | Codex adapter. The block above an open row's buttons: its fold's note, its press note and its press error, as a line `stepLines` steps. |
| `codex/src/tab-status-name.tsx` | Codex adapter. A Status row's name line, cut so that it and its stall word fit the lines it may take. |
| `codex/src/tab-chrome.tsx` | Codex adapter. The tab bar, the footer's status, Help, and the demo toggle. |
| `codex/src/tab-herdr-ask.tsx` | Codex adapter. The question before the tab installs the inbox's Herdr mod, drawn as a banner under the tab bar with Install filled. Each press goes to the server through `inbox_press`, and the press's result stays for `SETTLED_MS`. |
| `codex/src/row-actions.tsx` | Codex adapter. Maps shared actions to buttons and draws reply fields. Its production components have mounted tests. |
| `codex/src/tab.html` | Codex adapter. The tab's page shell. `codex/build.mjs` replaces each `/*TAB_CSS:name*/` line with `tab-css/name.css`, so the shell sets the order the styles apply in. |
| `codex/src/tab-css/` | Codex adapter. The tab's styles, one file per concern. |
| `codex/src/arrivals.ts` | Codex adapter. The group types the Asks and Finds tabs draw, and the tab each group belongs to. |
| `codex/src/settle.ts` | Codex adapter. The poll's interval, which settled rows the tab draws, and how long the tab offers Undo. |
| `codex/src/list-input.ts` | Codex adapter. Sends the controller the person's presses, keys, scrolls and pointer moves on the list, which hold a due fold, an arrival and an agent's close. |
| `codex/src/texts.ts` | Codex adapter. Texts only Codex reads, and the `CODEX` host. |
| `codex/src/core.ts` | Codex host. Codex bindings over `core/runtime/session-turns.ts`, `core/runtime/session-status.ts` and `core/view/session-view.ts`, the tab view and tab helpers. `viewWithPresses` builds the tab view again from the session the server sent with it, with presses applied. |
| `codex/src/data-dir.ts` | Codex host. The data folder and the dev build, which the loader reads. It imports no shared module, so a shared-module change leaves the loader's bundle unchanged. |
| `codex/src/state.ts` | Codex host. One JSON state file per session, under a lock. `SessionState` extends the shared `Session` from `types/index.d.ts`. |
| `codex/src/lock.ts` | Codex host. `withLock` and `tryWithLock`: a lock on a file path that the hook, update and MCP server processes share, which a lock of a process that ended gives up. |
| `codex/src/registry.ts` | Codex host. `registryOnWrite`: writes the session registry entry after each state written, from the hook, update and server processes. A SessionStart hook gives the Codex process above it as the entry's pid, and the server gives its parent. `eachOnWrite` runs it beside the Herdr report. |
| `codex/src/preview-pages.ts` | Codex host. `codexPreviewPages`: the previews pages through `core/runtime/preview-pages.ts` with Node's file calls, which the server writes after each inbox tool call. |
| `codex/src/pid.ts` | Codex host. `isPidRunning`, which the command log and the session registry use to tell whether a process runs. |
| `codex/src/command-log.ts` | Codex host. `codexCommandStore`: a session's command log, in `<id>.commands.json` beside its state, under the file's lock, since the hook, update and server processes can all change it. |
| `codex/src/herdr-terminal.ts` | Codex host. The Codex session that runs in each Herdr app terminal, in `herdr-terminals/` under the data folder. A SessionStart hook saves the session and its Codex process there and removes the files of the Codex sessions that ran in the terminal before. A SessionEnd hook marks the terminal as running no session, removes the session's file and clears the terminal's labels. `herdrOnWrite` publishes and reports only the session the terminal runs, and `followCodexPresses` applies presses only for it while its Codex process runs. |
| `codex/src/herdr-log.ts` | Codex host. `herdrLog`, the log in `herdr.log` of why a Herdr report, press or command log change failed. |
| `codex/src/viewers.ts` | Codex host. A session's viewer leases, in `<id>.viewers.json` beside its state, so a heartbeat leaves the state file alone. |
| `codex/src/question-history.ts` | Codex host. The question history's file calls through `node:fs`, and the sessions Codex keeps, which seed its first history files. Each entry point turns the history on with `useQuestionHistory`. |
| `codex/src/host.ts` | Codex host. `codexStore`, the Codex store that `core/runtime/session-host.ts` runs on. |
| `codex/src/server.ts` | Codex host. The MCP server: `makeServer`, which takes `ServerDeps` and answers each JSON-RPC call. Its `settled` resolves once the PR fetches, their state updates, the prune and the delegate check it started have ended. |
| `codex/src/background.ts` | Codex host. `makeBackground`, which tracks the work the server starts and does not wait for, such as a PR fetch's state update, so `settled` can wait for it. |
| `codex/src/server-tools.ts` | Codex host. The tools and tab page the server lists, the tool fields of the last list it gave, and the readers of a call's session, turn and arguments. |
| `codex/src/server-herdr.ts` | Codex host. `followCodexPresses`: in a Herdr app terminal, the MCP server watches the presses folder and applies the presses for the Codex session this terminal publishes and runs. `followCodexSaves`: there it also watches the saved sessions this terminal publishes. |
| `codex/src/server-pr-links.ts` | Codex host. `linkedPrReads`: reads the PRs when a saved state shows a PR on the tab that no fetch has tried, as after a hook linked one. |
| `codex/src/clipboard.ts` | Codex host. Puts a copy press's text on the clipboard of the machine the server runs on, through `core/runtime/clipboard-commands.ts`, since the tab's frame gets no clipboard permission. |
| `codex/src/server-host.ts` | Codex host. The bindings `core/runtime/session-host.ts` runs on for presses, opening, sending a press's message and the session's background PR fetch. Also the tab view each answer carries, with the session it was built from. |
| `codex/src/app-steer.ts` | Codex host. Puts a press's message into a turn the ChatGPT app runs, through the app's IPC socket. The only code that speaks that socket. |
| `codex/src/server-trust.ts` | Codex host. Whether Codex runs the inbox's hooks in a chat's folder. The server asks Codex in the background and caches the answer. |
| `codex/src/server-catch-up.ts` | Codex host. When the inbox has not seen a chat, the chat's first view copies a fork's ledger and starts a catch-up. |
| `codex/src/server-demo.ts` | Codex host. The demo session and its presses. |
| `codex/src/server-main.ts` | Codex host. The loader that Codex starts. It passes each request to the handler it reloads. |
| `codex/src/server-handler.ts` | Codex host. The request handler the loader reloads. When Codex closes the server's input, it stops the Herdr press watcher and the watch on the saved sessions, so the process can end. |
| `codex/src/update.ts` | Codex host. Binds `core/runtime/session-host.ts` update flows to `codex exec`. Reports a failed call with its process, which the shared flow saves in `callFailures`. |
| `codex/src/diagnostics.ts` | Codex host. Keeps only the diagnostic lines of a `codex exec` call's stderr, its errors and warnings. |
| `codex/src/update-main.ts` | Codex host. Entry point for the update process. |
| `codex/src/hook.ts` | Codex host. The hook logic that changes session state. |
| `codex/src/hook-main.ts` | Codex host. Entry point for the hooks. |
| `codex/src/demo.ts` | Codex host. Turns the shared demo data into a session. |
| `codex/src/transcript.ts` | Codex host. Reads the Codex session transcript, which Codex calls the rollout. Finds a chat's rollout and reads its tail and history. |
| `codex/src/rollout-file.ts` | Codex host. Reads a rollout file's bytes: its start, or its end before an offset. Streams a rollout Codex compressed with zstd, and keeps the end of a few once read. |
| `codex/src/rollout-rows.ts` | Codex host. The rollout's row types and the readers of a row's payload and text. Also reads the first row, `session_meta`. |
| `codex/src/rollout-turns.ts` | Codex host. Finds the turns in the rollout's lines: a turn's dialogs, commands and plan, the conversation, and where each turn starts and ends. |
| `codex/src/rollout-commands.ts` | Codex host. Reads the shell commands, patches and tool calls in rollout rows, and words them as activity lines. |
| `codex/src/rollout-unran.ts` | Codex host. Finds the tool calls of a turn that did not run, because the person declined them or a hook blocked them, and gives their activity lines and the delegates their herdr commands name. |
| `codex/src/rollout-arrivals.ts` | Codex host. Marks a press arrived when the rollout holds its message as a user message and no prompt hook matched it. A message `codex queue` puts into a running turn can arrive that way. |
| `codex/src/delegate-calls.ts` | Codex host. Keeps each `herdr agent` command's delegate rows as they were before the command, and puts them back when the command did not run. |
| `codex/src/run.ts` | Codex host. Runs a command with Node. |
| `codex/src/shared-daemon.ts` | Codex host. `withoutSharedTerminal` removes `HC_TERMINAL_ID` from a hook's or server's environment when it runs under the Codex app server that no terminal owns, which every Codex CLI started without `--no-daemon` shares, as `core/remote/codex-daemon.ts:isSharedDaemon` tells it. The terminal the environment names is then the one that started the daemon, so the process reports to no terminal and logs why. |
| `codex/src/cli.ts` | Codex host. Finds the codex binary the app runs, and `ancestorCodex`, the Codex process above a hook. The hooks, the server and the update process share it. |
| `codex/src/dialogs.ts` | Codex host. Notes the dialogs a Codex turn opened, and words each as a line of the turn's activity. |
| `codex/src/dialog-reply.ts` | Codex host and adapter. The name of Codex's dialog tool, the dialog's reply form, the answers a reply in that form gives, and an inbox answer worded in it. It imports nothing from Node, so the tab bundles it to word an answer it draws applied. |
| `codex/src/history.ts` | Codex host. On the first sight of a session, takes a forked chat's ledger from its parent, or marks a session with earlier turns `behind`. At each later hook, marks it `behind` when the rollout holds turns that ended after `coveredTurn`, the newest turn the inbox covered. |
| `codex/src/hook-trust.ts` | Codex host. Whether Codex trusts the inbox's hooks, from the hooks Codex lists. |
| `codex/src/detached-update.ts` | Codex host. Starts the update in a detached process, so a long model call still finishes. |
| `codex/src/companion-listener.ts` | Codex host. Private socket, explicit chat scope and bounded requests. |
| `codex/src/server-companion.ts` | Codex host. Companion access through the existing state and effects. |
