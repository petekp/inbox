# Files: omp

Part of [the look map](../looks.md#files).

| File | Role |
| --- | --- |
| `omp/src/host.ts` | omp host. The only file that imports omp's packages. It binds the calls that need omp's types into a `HostContext`, and wires omp's events to the handlers in the `host-*.ts` files. It also registers the `record` and `close` tools and the `/inbox` command, and shows the band and the panel. |
| `omp/src/host-tools.ts` | omp host. Answers a call of one of the inbox tools in the session omp shows, as `core/runtime/session-presses.ts:recorded` says, with the delegate check, the earlier answers and the asks below that a `record` call reads. |
| `omp/src/host-context.ts` | omp host. `HostContext`, what `createInbox` holds for the handler files, including each live session's controller state, and `OmpContext`, the part of omp's context they read. |
| `omp/src/host-sessions.ts` | omp host. The session calls the handler files share: saving a change, omp's `SessionHost` and update host, catching up over the branch, and the PR and Herdr checks when due. Also writes the shown session's summary and removes it when omp shows another or shuts down. |
| `omp/src/host-presses.ts` | omp host. `ompPresses`: watches the shown session's local press folder and applies each press a scoped inbox writes, and in a Herdr app terminal also its Herdr press folder, for each press the Herdr look writes. |
| `omp/src/command-log.ts` | omp host. `ompCommandStore`: binds `node-host/command-log.ts` with in-process serialization. |
| `omp/src/host-herdr-ask.ts` | omp host. `ompHerdrAsk` keeps the question before omp installs the inbox's Herdr mod: it asks after a start that found no answer, checks every `PRESS_POLL_MS` whether another session answered, runs an Install or Don't install press, and shows the question again for `/inbox herdr`. A press's result goes by `messageEndsAt`, with the person's use of the panel opened last. |
| `omp/src/host-turns.ts` | omp host. The handlers for omp's session and turn events: a session's start and shutdown, a prompt's arrival, the reply, and the turn's end. |
| `omp/src/session-folders.ts` | omp host. The folder each session runs in, and the new place a session gets after omp's `/move` or `/wt`. |
| `omp/src/own-process.ts` | omp host. This omp process: its pid, when it started and its machine, which a turn it runs is saved with. |
| `omp/src/turn-recovery.ts` | omp host. What a session's start changes in a session another omp process left: a lost queue, a lost turn and its subagents. |
| `omp/src/host-away.ts` | omp host. `followAway`: checks the shown session for a due call for the note's sentences, after each change and once a minute. |
| `omp/src/omp-commands.ts` | omp host. Says which lines the person submits omp runs itself: a command, a shell line, a Python line or `.`. It holds the names of omp's built-in commands, which omp's `getCommands` leaves out. |
| `omp/src/typed-messages.ts` | omp host. Keeps the messages each session's person typed until the agent reads them, and gives the presses made before each one, or the note that names those still queued, beside it. |
| `omp/src/withdrawn-sends.ts` | omp host. Finds the queued presses that a stopped run put back in omp's editor, marks each Not sent, and takes its text out of the editor. |
| `omp/src/host-activity.ts` | omp host. The handlers for the main agent's activity: subagent frames, tool calls, the ask dialogs and tool approvals that wait on the person, and bash calls that wait on Herdr delegates. |
| `omp/src/host-send.ts` | omp host. `agentSender`: sends a message to the agent through omp's `sendUserMessage`, returns why omp refused it, and clears the editor of the text omp hands back. It imports no omp package. |
| `omp/src/host-panel.ts` | omp host. The `Inbox` calls the panel makes on the host, and the live source the panel draws from. |
| `omp/src/omp-messages.ts` | omp host. Reads omp's messages and session branch: a message's text, why a turn stopped, the conversation as turns, and the line under a `record` or `close` call. |
| `omp/src/tool-words.ts` | omp host. What a tool approval asks, in plain words for each omp tool, and the server a connected tool belongs to. |
| `omp/src/tool-calls.ts` | omp host. What an omp tool call and its result say: the call's activity line, an `ask` call's questions from either input shape, and how an `ask` dialog ended. It imports no omp package. |
| `omp/src/ask-form.ts` | omp host. Reads the questions and options of the HTML form omp's `ask` tool takes from 18.18.3 on, following omp's own form parser, which `omp/tests/ask-form.spec.ts` compares it with. It imports no omp package. |
| `omp/src/ask-form-dom.ts` | omp host. Reads form HTML into elements, closing tags as omp's HTML reader does. It imports no omp package. |
| `omp/src/ask-form-entities.ts` | omp host. Decodes the named entities and numeric references omp's HTML reader decodes. It imports no omp package. |
| `omp/src/state.ts` | omp host. One JSON file per session under omp's agent folder, with a lock held in the process. `OmpState` extends the shared `Session` with the panel's kept controller state. `upgraded` converts older files. |
| `omp/src/theme.ts` | omp host. Maps the panel's styles onto omp's theme. |
| `omp/src/panel-view.ts` | omp host. Hands omp the panel as a pi-tui `canvas` node on omp 19.2 and as a rows object on omp 18, as the installed pi-tui's exports show. |
| `omp/src/inbox-model.ts` | omp host. Picks the model for the inbox's calls from the person's providers, and the effort to ask it for. |
| `omp/src/texts.ts` | omp host. The `OMP` host names and parts of the shared guidance, such as its ask rules. |
| `omp/src/panel.ts` | omp adapter. The panel's ui state, which is the shared controller's `UiState` plus the panel's focus, scroll and open row, its `LookConfig`, the screen it draws, and `drawPanel` and the band. It and the `panel-*.ts` files import no omp package. |
| `omp/src/panel-lines.ts` | omp adapter. The `Line` and `Entry` types, the lines for rows, buttons and Closed groups, and which button of a line or a Status target has focus. `withUnshownPress` draws a press from its key until the view shows it. |
| `omp/src/panel-entries.ts` | omp adapter. Each tab's entries: the Asks and Finds groups, the stop line, the PRs tab, the Status page and Help. |
| `omp/src/panel-keys.ts` | omp adapter. `handleKey`, which maps each key to controller events and the panel's own focus and scroll, `applyEvents`, which runs them through `reduceUi`, `selectedLine`, the line the cursor draws on, and `herdrAnswerOf`, which answers the Herdr install question from y and q on any tab. |
| `omp/src/panel-text.ts` | omp adapter. Measures, cuts and wraps text that holds ANSI styles, and draws inline Markdown as those styles (`inlineIndented`). |
| `omp/src/panel-row-parts.ts` | omp adapter. `partsAt`, the column each part of a row starts at: the title's, or one step in on a row with a connector, as `isSteppedIn` says. |
| `omp/src/panel-ask-tree.ts` | omp adapter. An open row's Holds up line and context, then its answers or results on ├─, └─ and │ lines. |
| `omp/src/panel-draw.ts` | omp adapter. Draws a line with its marks and buttons. |
| `omp/src/panel-banner.ts` | omp adapter. Draws a banner in its box, and the Herdr install question's answers under its banner. |
| `omp/src/panel-page.ts` | omp adapter. Draws the Status page's rows: the columns they sit at, the tree, stall words, rules and buttons. |
| `omp/src/panel-goal.ts` | omp adapter. Draws the Status page's goal section: its heading and buttons, the goal's text or its text field, the bar and the Prev line. |
| `omp/src/panel-suggested.ts` | omp adapter. Draws the Status page's suggested goals, and says which line is selected while a goal is typed there. |
| `omp/src/panel-status-field.ts` | omp adapter. Draws the Status page's text field, for the goal and for a reply to a choice. |
| `omp/src/panel-pr-line.ts` | omp adapter. A PR's number at the right end of a Status line, and the lines and buttons under a name. |
| `omp/src/panel-steps.ts` | omp adapter. The Status page's summary, continue button, note, steps, folds and other parts, in the shared order. |
| `omp/src/panel-decided.ts` | omp adapter. Draws the line that counts the choices the agent made alone, and while it is open each choice with its reason and its reply. |
| `omp/src/panel-tabs.ts` | omp adapter. The tab bar, the footer, which names y and q while the Herdr install question asks, and scrolling. |
| `omp/src/controller.ts` | omp adapter. The open panel: the cached screen, the controller state, the commands it runs, and the one wake timer `nextWakeAt` sets. |
| `omp/src/demo.ts` | omp host. Turns the shared demo data into a panel source for `/inbox demo`. |
| `omp/build.ts` | omp host. Bundles `omp/src/host.ts` and the shared modules into `omp/dist/host.js`. `--check` fails when the bundle is stale. |
| `omp/dist/host.js` | omp host. The committed bundle, which `omp/package.json` lists under `omp.extensions`. |
| `omp/package.json` | omp host. The plugin's version, `omp.extensions`, and the build, check, test and type scripts. |
| `.omp-plugin/marketplace.json` | omp host. The omp marketplace, which points at `omp/`. omp reads it before `.claude-plugin/marketplace.json`, which Claude Code reads. |
