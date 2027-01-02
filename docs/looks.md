# Looks

Status: current. Read this before you change the UI or a business rule.

The inbox has five public looks: `terminal`, `desktop`, `codex`, `omp` and `herdr`. A look is one way the inbox is drawn, and `GLOSSARY-LOOKS.md` defines it with host, shared module, adapter and difference on purpose. The rule is that shared modules decide and adapters draw. If a rule decides what a row says, which action leads, when a tab counts as empty or what text appears, it lives in a shared module. An adapter decides only how its look draws that. The plan for finishing this split is `docs/plans/three-looks.md`.

## Files

Shared modules are in `core/`. Every host consumes them, directly or through a build. Each one sits in the folder of its layer. A layer loads code only from its own folder and the layers listed above it:

- `core/domain/`: the ledger, the Status, PRs, presses and their messages, the model's prompts and the parsers of its answers, and the client record. It draws nothing and runs no effects.
- `core/view/`: what the looks draw and the code that decides it: rows, tabs, banners, the Status page, PR blocks, the shared UI controller, timing and motion. The press reducer, the demo session and the saved session's form sit here too, because they read rows and PR blocks.
- `core/runtime/`: what a host runs through its `SessionHost`: turns, presses, PR fetches, the agent's tools, the Status call records, the question history store, a session's command log, and its viewer leases. The command log holds each remote command a host admitted for the session, by id, with its outcome. Each host keeps it in a file outside the saved session: the mod under the question history's state folder, Codex, omp and agy beside the session's state. A viewer lease is a Herdr look's or companion's report of what it shows a session, renewed by each heartbeat. Each host keeps the leases out of the saved session, so a heartbeat never rewrites it: the mod and omp in process memory, Codex and agy in a file beside the session's state. Each running session also has a summary, `<client>-<id>.json` in `summaries/` under the inbox's state folder, so a scoped inbox can find and draw it without asking its host. The host applies the presses a scoped inbox writes to `presses/<id>/` there.
- `core/remote/`: publishing a session to the Herdr look, the remote commands it delivers, and starting and finding Herdr terminals.

A type-only import may name a type from any layer, since it loads no code. Code in `core/` imports only `core/` and `types/`, type imports included. The Claude Code mod is in `hooks/`: `hooks/register.tsx` wires the engine's events, `hooks/mod/` holds the mod's runtime, and `hooks/pane/` draws the terminal and desktop looks. Codex, omp, agy and the Herdr look never import `hooks/`, and the mod never imports their code. `scripts/structure/imports.mjs` checks these rules. Codex and omp type checking need no generated Claude engine types.

List each source file in a `docs/looks/files-*.md` table. Put a file split out of another next to that file's row.

The structure check requires entries for TypeScript and HTML in `core/`, `hooks/`, `hooks/mod/`, `hooks/pane/`, `node-host/`, `codex/src/`, `omp/src/`, `herdr/src/`, `antigravity/src/`, `exact/` and `exact/bridge/`. It walks subfolders only under `core/` and skips type declarations.

- [Shared modules](looks/files-shared.md)
- [Shared modules for the ledger](looks/files-shared-ledger.md)
- [Shared modules for the Status](looks/files-shared-status.md)
- [Shared modules for presses](looks/files-shared-presses.md)
- [Shared modules for PRs](looks/files-shared-prs.md)
- [Shared modules for Herdr](looks/files-shared-herdr.md)
- [Shared modules for scoped inboxes](looks/files-shared-scoped.md)
- [Shared Node host adapters](looks/files-node-host.md)
- [Shared modules for a question's body, previews and earlier answers](looks/files-shared-questions.md)
- [Shared modules for the band, sync state and press checks](looks/files-shared-sync.md)
- [Shared modules for MCP App tabs](looks/files-shared-mcp-tab.md)
- [Shared parity record](looks/files-shared-clients.md)
- [The shared UI controller](looks/files-shared-controller.md)
- [The mod](looks/files-mod.md)
- [The mod's Status tab](looks/files-mod-status.md)
- [The mod's saves, logs and sessions](looks/files-mod-storage.md)
- [Codex](looks/files-codex.md)
- [The Codex tab page](looks/files-codex-tab.md)
- [omp](looks/files-omp.md)
- [Antigravity](looks/files-antigravity.md)
- [The Herdr look](looks/files-herdr.md)
- [The Herdr look's pages, with All and a coordinator's page](looks/files-herdr-scope.md)
- [What the Herdr look keeps between draws](looks/files-herdr-kept.md)
- [All sessions in the Herdr look](looks/files-herdr-all.md)
- [How the Herdr look paints](looks/files-herdr-paint.md)
- [How the Herdr look steps a block's lines](looks/files-herdr-lines.md)
- [A question's points in the Herdr look](looks/files-herdr-points.md)
- [Answering one question after another in the Herdr look](looks/files-herdr-answering.md)
- [Exact Web and iOS (early alpha)](looks/files-exact.md)
- [Several sessions in Exact Web and iOS](looks/files-exact-sessions.md)
- [A row's file in Exact Web and iOS](looks/files-exact-previews.md)
- [The Exact build and install tools](looks/files-exact-tools.md)
- [A question's points in Exact Web and iOS](looks/files-exact-points.md)
- [What a met goal made](looks/files-goal-result.md)

## Who owns each rule

Change a rule in its owner. Do not change it in a reader.

- [Tabs, lists and banners](looks/owners-tabs-and-lists.md)
- [A page of several sessions](looks/owners-several-sessions.md)
- [Rows, presses and feedback](looks/owners-rows-and-feedback.md)
- [A question's parts on its row](looks/owners-question-rows.md)
- [A question's points](looks/owners-question-points.md)
- [Rows: folds, keys, marks, and where Cancel and Undo go](looks/owners-rows-folds-and-keys.md)
- [Presses: their messages, status and reducer](looks/owners-presses.md)
- [The states of a sent message](looks/owners-message-states.md)
- [The Status page](looks/owners-status.md)
- [Coming back to the Status](looks/owners-status-return.md)
- [The Status goal and the work outside it](looks/owners-status-goal.md)
- [What a met goal made](looks/owners-goal-result.md)
- [The Status call](looks/owners-status-call.md)
- [The ledger, sessions and model-read texts](looks/owners-ledger-and-sessions.md)
- [Asks in a fleet: a delegate's, and a repeat of one a session below has open](looks/owners-fleet-asks.md)
- [PRs](looks/owners-prs.md)
- [A pull request's row in Asks](looks/owners-pr-asks.md)
- [GitLab merge requests](looks/owners-gitlab.md)
- [The PR order and Rank again](looks/owners-pr-order.md)
- [Which PRs a session links](looks/owners-pr-links.md)
- [Rules still written in two places](looks/owners-written-twice.md)

## Differences on purpose

A difference is on purpose when a look cannot do something or the product decided it. Anything not listed here is drift.

A row that covers a host difference names its feature id in backticks in the first column. `core/domain/clients.ts` is the parity record. `CLIENTS` classifies every feature as `full`, `different` or `unsupported` for each host (`claude-code` for the terminal and desktop looks, `codex`, `omp` and `antigravity`). `PUBLISHED_LOOKS` does the same for each look that draws a session a host publishes (`herdr`, plus the early alpha `exact-web` and `exact-ios` looks). A published look's entry can also be `host`: the publishing host does all of the feature, so the host's own entry says what the person gets. `scripts/check-structure.mjs` fails when a feature that is not `full` or `host` has no row in the table that covers its host or look, and when a row names an id the record lacks. The main table covers `claude-code` and `codex`. omp and Antigravity each have a table. Each published look has its own table, in the parts named `differences-<look id>`.

A published look gets its own list, apart from `CLIENTS`, because a `ClientId` names the host that publishes a session: the Herdr publish code, the Status call's hosts and the press messages all read it that way. Exact's web and iOS clients sit in `PUBLISHED_LOOKS` as `exact-web` and `exact-ios` (both an early alpha), each with its own `core/domain/clients-<id>.ts` and `differences-<id>` parts.

Each public look's contract test also fails when the look leaves out a field of the shared row or Status page. `tests/view-contract.ts` gives every field's rule, and a new `RowView` or `StatusPage` field fails the type check until it has one. A field a look leaves out on purpose goes in `LOOK_GAPS` in `tests/view-contract.ts`, with a feature that is not `full` or `host` for that look.

The parts below hold the main table, split by subject. The omp table is in the parts under omp, whose file names start with `differences-omp`. The Antigravity table is in the parts whose names start with `differences-antigravity`. The structure check tells the tables apart by that name.

- [Keys, clicks and replies](looks/differences-input.md)
- [Keys on the Status](looks/differences-input-status-keys.md)
- [The Status goal's buttons and field](looks/differences-input-goal.md)
- [What a met goal made](looks/differences-goal-result.md)
- [The reply field](looks/differences-input-reply-field.md)
- [Rows, tabs, banners and motion](looks/differences-drawing.md)
- [The tabs and the list's edges as it scrolls](looks/differences-scroll-edges.md)
- [A control held down, and Cancel or Undo as it leaves](looks/differences-pressed.md)
- [The Status page and marks](looks/differences-status-and-marks.md)
- [Coming back to the Status](looks/differences-status-return.md)
- [The Status call's text](looks/differences-status-call.md)
- [Text levels](looks/differences-status-text.md)
- [The selected row's fill](looks/differences-selected-row.md)
- [Spacing](looks/differences-spacing.md)
- [How each host runs](looks/differences-hosts.md)
- [How each host runs its hooks](looks/differences-hosts-hooks.md)
- [What each host draws of other sessions](looks/differences-hosts-sessions.md)
- [How each host runs in Herdr](looks/differences-hosts-herdr.md)
- [The agent and its turns](looks/differences-agent-and-turns.md)
- [The agent's question dialogs](looks/differences-dialogs.md)

### omp

omp draws the terminal's text and handles, with its own keys and a panel it owns. This table compares omp with the terminal look. The other columns of the table above do not apply to it.

- [The panel and its keys](looks/differences-omp-panel.md)
- [How omp runs](looks/differences-omp-host.md)

### Antigravity

Antigravity runs in two modes: in `Antigravity.app`, it renders the shared MCP App side pane (`aux_pane`) directly in the app; in the `agy` CLI, it publishes its sessions to the Herdr look. This table compares both modes with the other hosts and looks. `CLIENTS` names it `antigravity`.

- [How Antigravity runs](looks/differences-antigravity.md)

### Herdr

The Herdr look is a Herdr app mod that draws the session a host publishes. This table compares it with the Codex tab. The structure check reads the parts whose file names start with `differences-herdr` as this table.

- [The Herdr look](looks/differences-herdr.md)
- [The Herdr look's pages](looks/differences-herdr-pages.md)
- [The Herdr look's Status page](looks/differences-herdr-status.md)
- [The Herdr look's motion](looks/differences-herdr-motion.md)
- [The Herdr look's motion after input](looks/differences-herdr-input-motion.md)
- [The Herdr look's motion of a row's lines](looks/differences-herdr-line-motion.md)
- [The Herdr look's motion of a row that leaves mid-move](looks/differences-herdr-leave-motion.md)
- [The Herdr look's presses](looks/differences-herdr-presses.md)
- [The Herdr look's questions](looks/differences-herdr-questions.md)
- [The Herdr look's message](looks/differences-herdr-message.md)
- [The Herdr look's text](looks/differences-herdr-text.md)
- [The Herdr look's row buttons](looks/differences-herdr-buttons.md)
- [The Herdr look's sessions on other machines](looks/differences-herdr-machines.md)

### Exact Web and iOS (early alpha)

The Exact Web and iOS looks (`exact-web` and `exact-ios`) are early alpha clients built under `exact/` that read published Herdr sessions and opted-in Codex companion sessions through the helper in `exact/bridge/server.ts`. Their tables compare them with the Codex tab, and the structure check reads `differences-exact-web*.md` and `differences-exact-ios*.md`.

- [Exact Web (early alpha)](looks/differences-exact-web.md)
- [Replies and Asks in both Exact apps](looks/differences-exact-replies.md)
- [Exact iOS (early alpha)](looks/differences-exact-ios.md)

## Adding a host

[Adding a host](adding-a-host.md) says what a new host supplies, which shared functions it calls on each event, and where to register it.

## After you change X, check Y

- [After you change X, check Y](looks/after-a-change.md)

## Checks

[Checks](checks.md) says what `./scripts/check.sh` and the structure check cover, and what they leave to live checks.
