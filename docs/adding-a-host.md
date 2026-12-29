# Adding a host

A host is a program that runs the inbox's agent: it reacts to events, keeps state, runs the inbox model and the presses. It supplies a `SessionHost`, calls the shared session functions on its events, and either draws its own look or publishes sessions for another look. For example, omp draws a panel and agy publishes to Herdr.

## What a host supplies

`SessionHost` in `core/runtime/session-host.ts` is everything a host provides to run one session. Each shared function takes only the members it uses.

| Member | What the host does |
| --- | --- |
| `now` | The clock. |
| `read`, `update` | Read the session, and change it under a lock. An external effect, such as a delivery, runs outside the change. |
| `exclusive` | Runs the per-reply update unless another run holds the session. |
| `catchUp` | Optional, on the update host. Has the inbox model read the whole conversation and returns its ledger answer and the Status call to make, the conversation it reads and the `ask` that sends it, which `runUpdates` runs once the catch-up has applied, or says the conversation is unreadable. Without it, a host only runs the pending exchanges. The mod forks the conversation, and Codex, omp and agy pass their conversation text to `askOverConversation`. |
| `ask` | Calls the inbox model with a prompt, the system text for it and the `CallKind` that names the call, and returns null when it fails. It tells its optional `report` the model it asked for, the model that answered when the host knows, and why a call gave no answer: its `error`, its `cause`, and for a call run as a process, the `process`. `core/runtime/call-record.ts:withCall` saves a call with no usable answer in its call's record in `callFailures`, and `withAnswer` saves each call's latest answer text in `lastAnswers`, skipping a Status call that is no longer current. After a Status retry, `askAndWriteStatus` saves the answer it applied, the first answer with the retry's added lines, and no failure for the retry. `runUpdates` calls it twice for a reply, one after the other: the ledger call with `systemText` and `buildPrompt`, whose update applies at once, then the Status call with the system text `hostStatusSystem` picks for the host and `statusPrompt`, whose answer `core/runtime/session-status.ts:appliedStatus` writes to the ledger. |
| `inOrder` | Required on the update host. Runs a Status call after the earlier ones for the session have finished, so each reads the Status the one before wrote. The mod and omp chain them in process. Codex and agy chain calls in process, then take a `.results` file lock, which waits up to 8 minutes. The lock does not queue across processes, so Status calls waiting in two update processes can run in either order. That needs a second update process to start while the first still waits on its Status calls. `isStatusCallCurrent` in `core/runtime/session-status.ts` keeps the newer one: a Status call made for fewer applied turns than the call that last wrote, or failed, writes nothing. No ledger call and no lock waits on it. |
| `background` | Optional, on the update host. Keeps Status calls running after `runUpdates` returns, so the next ledger update starts at once. The mod and omp pass it. Codex and agy omit it, so their detached update processes stay until the calls end. |
| `records` | Optional, on the update host. Where a next build keeps its Status call records: the host, the folder, the session, and the file calls that write, list and remove them. A release build passes none. |
| `deliver` | Sends a message to the agent as if the person typed it. |
| `isDeliveryHeldUntilRun` | Optional. True when `deliver` returns only once the message runs, which can be a whole turn later. Until then the press reads Queued. The mod and agy set it. |
| `prepare` | Throws when `deliver` could not start, before a sent record is saved. |
| `perform` | Opens a link or path, copies text or scrolls the conversation. Returns why it could not, or null. |
| `refreshPrs` | Fetches the session's PRs, and resolves once that fetch ends. `startPress` calls it for a press's `refresh-prs` effect, and before a fix press sends. |
| `fetchPrsInBackground` | Starts a fetch of the session's PRs and returns at once. It runs once any fetch running for the session ends, and fetches as a poll does, so a GitHub limit error stops it. `startPress` calls it after a press opens a page of a PR the session tracks. |
| `gh`, `glab` | Find and forget the GitHub and GitLab CLIs. `gh.run` runs either one for the session. |
| `settleWindowMs`, `newId` | The settle window before Done tells the agent, and delivery ids. |
| `answerMessage` | Optional. Builds the message an answer press sends when the agent reads answers in its own form. Codex sets it for a question linked to an open dialog. |
| `comparePage` | The absolute path of the host's copy of the comparison page template, which the Compare message names. |

A host reports a running turn by calling `core/runtime/session-turns.ts:turnStarted` and `turnEnded`, which set `presence.isTurnRunning`. A running turn holds a Done message back and moves a working subject's mark on the Status.

The host's state type extends `Session` from `types/index.d.ts`. It adds its own fields, and upgrades a state saved by an earlier build, as `omp/src/state.ts:upgraded` does.

## What a host calls on each event

| Event | Shared function |
| --- | --- |
| Session start or resume | `core/runtime/session-turns.ts:startContext` gives the guidance and carried items. `core/runtime/session-turns.ts:cleared` empties a session after a clear. A session with turns the inbox never recorded (`core/runtime/session-status.ts:isUnseen`) is marked `behind`, and its first update catches up. |
| A prompt reaches the agent | `core/runtime/session-turns.ts:notePrompt` records it, matches a press's message, and returns the notes to add beside the prompt. |
| The person sends a message they typed | `core/runtime/session-turns.ts:messageTyped` saves its time, and the rows that settled before it fold. A host never calls it for a message a press sent. |
| The agent uses a tool | `core/domain/catch-up-text.ts:toolActivity` and `core/runtime/session-turns.ts:noteActivity` add a line of turn activity. |
| The agent calls `record`, `close`, `order_prs` or `set_milestones` | `core/runtime/session-presses.ts:recorded`, with the answer from `core/runtime/tools.ts`: the text the agent reads and the person's line for hosts that can show it. |
| A turn ends | `core/runtime/session-turns.ts:endTurn` queues the exchange. Then `core/runtime/session-host.ts:runUpdates` runs the inbox model on it, or catches up when `needsCatchUp` says the ledger may have missed a turn, and `core/runtime/host-press.ts:wakeAfterSettle` sends the answers and Fixes held for Undo and tells the agent about rows closed with Done. |
| The person presses a button | `core/runtime/host-press.ts:press` applies it, saves a sent record before delivery, delivers, and runs local effects. |
| The PRs tab opens | `core/runtime/host-prs.ts:fetchPrs` fetches through gh or glab. |
| A look draws | `core/view/session-view.ts:sessionView` builds the view. |

## The Host names

`Host` in `core/domain/model-text.ts` names the agent, the surface the person sees, the band if there is one, where findings show, and the tools the agent calls, `recordTool` and `closeTool`. Its `intro` is the first paragraph of `guidanceText`. omp's is `omp/src/texts.ts:OMP`, and its tools are `record`, `close`, `order_prs` and `set_milestones`. The Claude Code mod's are the same names after `mcp__inbox__`, as `mcp__inbox__record`, since an MCP server's name prefixes its tools. Its `askRules` holds sentences the guidance adds after its held-act line, for an ask rule the agent's own system prompt leaves out, such as not asking about a commit nobody asked for. Set it to null when the agent passes `uncommitted-change-not-asked`, `unknown-fact-gets-real-options`, `earlier-answer-covered` and `merge-asked-before-taken` without it.

## Files to add

| Add | In omp |
| --- | --- |
| The host, the only file that imports the agent's packages | `omp/src/host.ts` |
| State storage | `omp/src/state.ts` |
| The `Host` names | `omp/src/texts.ts` |
| The look's drawing, which imports only shared modules | `omp/src/panel.ts`, `omp/src/controller.ts` |
| A demo source | `omp/src/demo.ts` |
| Tests: the shared session script, the panel, the state and the host's events | `omp/tests/` |
| A bundle, when the agent installs a plugin by copying only its folder | `omp/build.ts`, `omp/dist/host.js` |
| The plugin's manifest and marketplace entry | `omp/package.json`, `.omp-plugin/marketplace.json` |

## Where else to register a host

1. Add a value to `Look` in `core/view/rows.ts` only if the host draws a new look. Name the places that branch on it, as `isTerminalLike` does for the terminal's handles.
2. `scripts/check-structure.mjs` checks the host's imports. omp uses shared code from `core/` and `node-host/`. Only `omp/src/host.ts` imports the agent's packages.
3. `scripts/check.sh` runs the host's type check and tests. It builds bundles tracked in Git.
4. `evals/agent.ts` gains the agent, with a stand-in for the inbox that uses the real tool descriptions, as `evals/omp-probe.ts` does for omp. `scripts/eval.sh` passes it through.
5. The tests run `tests/session-script.ts` against the host's `SessionHost`, as `omp/tests/session.spec.ts` does. The script drives a prompt, a `record` call, a turn end, the inbox model's answer, a press that sends, its arrival, Done and Undo. It calls the shared functions directly, so the host's event wiring needs its own tests. They also run `runSummaryScript` in the same file against the summary the host writes, as `antigravity/tests/session.spec.ts` does. It checks that each unfinished question, task and finding is in one of the summary's lists after every step of a press.
6. `ClientId` in `core/domain/client-features.ts` gains the host, and `CLIENTS` in `core/domain/clients.ts` gains its table, `core/domain/clients-<host>.ts`. Classify every `FeatureId` for it as `full`, `different` or `unsupported`, check each against the host's code, and give each `different` or `unsupported` entry a reason that is a real host limit or a product decision. Add the host to `DIFFERENCE_TABLES` in `scripts/structure/clients.mjs`, with a table in "Differences on purpose" in [the look map](looks.md) that has a row for each of those features. A look that draws a session a host publishes, and runs no host of its own, goes in `PUBLISHED_LOOKS` instead, as the Herdr look does. See "Differences on purpose" in the look map.
7. The docs rows: the look map's Files table, owners table, Differences on purpose and "After you change X"; `GLOSSARY.md`; `AGENTS.md`; the README's install steps; and `docs/release.md` for the version field and the build.
