import type { Client } from './client-features'

export const ANTIGRAVITY: Client = {
  support: {
    'codex-desktop-companion': {
      kind: 'unsupported',
      reason:
        'This connection uses Codex chat storage and its MCP host. Antigravity uses the Herdr look in agy CLI and its native SEP-1865 aux_pane side pane in Antigravity.app.',
    },
    'remote-typed-reply-admission': { kind: 'full' },
    'remote-draft-retention': { kind: 'full' },
    'catch-up': { kind: 'full' },
    'failed-update-recovery': { kind: 'full' },
    'ledger-behind-state': { kind: 'full' },
    'dialog-outcome': { kind: 'full' },
    'dialog-answer': {
      kind: 'different',
      reason:
        "Antigravity's dialogs block the turn: in agy CLI, `hc send` refuses a terminal with an open dialog, and in Antigravity.app the side pane holds presses while a turn runs, so the person answers in Antigravity.",
    },
    'dialog-answer-closes-copy': { kind: 'full' },
    'dialog-descriptions': {
      kind: 'unsupported',
      reason: "agy's `ask_question` options are plain strings with no description.",
    },
    'open-dialog-asks': {
      kind: 'different',
      reason:
        "A question dialog shows in both. An open permission prompt shows in agy CLI, from Herdr's terminal status, but not in Antigravity.app, where no hook runs for it.",
    },
    'tool-output-urls': { kind: 'full' },
    'pr-link-from-output': { kind: 'full' },
    'pr-arrivals': { kind: 'full' },
    'prs-empty-hint': { kind: 'full' },
    'gh-signed-out-notice': { kind: 'full' },
    'gitlab-mrs': { kind: 'full' },
    'link-open-rule': { kind: 'full' },
    'fork-ledger': {
      kind: 'different',
      reason:
        "agy runs no hook when a conversation is forked. In Antigravity.app, a fork takes its parent's ledger when its side pane opens Inbox, or at its first message. A fork made there from an earlier reply starts empty. In agy CLI, a fork takes the ledger at its first message.",
    },
    'band-and-stop-rows': {
      kind: 'different',
      reason:
        'Draws no band in either mode. In agy CLI, the Herdr look shows the counts and opens on the first question or task. In Antigravity.app, Inbox opens in the side pane when the agent records a question or task, until it has shown once, or from +, then Plugins. Stops draw as a banner at the top of Asks from Stop `terminationReason` and `error` (plus Herdr error status in agy CLI).',
    },
    'exchange-trigger': {
      kind: 'different',
      reason:
        "No agy hook names where a prompt came from. A turn agy starts itself, when a background command or a subagent finishes, repeats the last message. The transcript shows a reply after that message, so the host reads the turn's trigger as unknown.",
    },
    'settle-window': { kind: 'full' },
    'fold-on-typed-message': { kind: 'full' },
    'fold-waits-for-list-use': { kind: 'full' },
    'version-label': { kind: 'full' },
    'status-tab': { kind: 'full' },
    'turn-working': {
      kind: 'different',
      reason:
        'In agy CLI, Herdr terminal status, a clock and exit end a running turn. In Antigravity.app, there is no terminal status, so desktop mode ends a turn on Stop, restart, server exit, or a CANCELED or tool-free PLANNER_RESPONSE DONE step settled for 5 s; a turn continuing after a quiet cancelled step has not been seen.',
    },
    'host-task-list': { kind: 'full' },
    'hooks-need-trust': {
      kind: 'unsupported',
      reason:
        "The installer copies the plugin into agy's plugin folder, and agy 1.6.4 runs such a plugin's hooks without asking anyone to trust them.",
    },
    'compare-in-background': {
      kind: 'different',
      reason:
        'The Compare message asks the agent to compare in its own turn, as in Codex. When the agent hands it to a subagent anyway, agy starts a turn of its own with the result.',
    },
    'compare-page': { kind: 'full' },
    'running-marks': {
      kind: 'different',
      reason:
        'In agy CLI (Herdr), a running mark always fades since the Herdr app reports no reduced-motion setting. In Antigravity.app, the shared MCP App side pane honors `prefers-reduced-motion` as the Codex tab does.',
    },
    'title-tint': {
      kind: 'different',
      reason:
        'In agy CLI (Herdr), steps the fade in `NEW_STEPS` opaque colors since GPUI glides no text color. In Antigravity.app, the shared MCP App side pane fades smoothly in CSS as the Codex tab does.',
    },
    'pending-answer-mark': { kind: 'full' },
    'tab-symbols': { kind: 'full' },
    'dim-pressed-button': {
      kind: 'different',
      reason:
        'In agy CLI (Herdr), an out button loses its fill and border and draws its label muted. In Antigravity.app, the shared MCP App side pane dims out buttons as the Codex tab does.',
    },
    'pressed-state': { kind: 'full' },
    'herdr-sidebar': {
      kind: 'different',
      reason: 'Used in agy CLI inside Herdr. Antigravity.app uses its native side pane instead of Herdr.',
    },
    'herdr-look': {
      kind: 'different',
      reason:
        'Used in agy CLI inside Herdr. Antigravity.app renders the shared MCP App directly in its `aux_pane` side pane.',
    },
    'herdr-open': {
      kind: 'different',
      reason:
        'In agy CLI, `/inbox` opens the Herdr pane and ends the turn before the model call. In Antigravity.app, only the answer of a tool can open the side pane, so `/inbox` runs a turn in which the agent calls `open_inbox`.',
    },
    'herdr-palette-open': {
      kind: 'different',
      reason:
        'Used in agy CLI inside Herdr. Antigravity.app opens Inbox from its side pane: +, then Plugins, then Inbox.',
    },
    'herdr-first-ask-open': {
      kind: 'different',
      reason:
        "In Antigravity.app, Inbox opens in the app's side pane instead, when the agent records a question or task, until the pane has shown once in that conversation. One a subagent records, or the inbox model adds after a reply, opens nothing, since the app opens a pane only as a tool call of that conversation answers.",
    },
    'herdr-install': {
      kind: 'different',
      reason:
        'agy answers an MCP elicitation `cancel` without showing it, so the install question cannot show in agy. Running the installer installs the plugin for both Antigravity.app and agy CLI, and installs the Herdr mod when Herdr is present (or with `--herdr-mod`).',
    },
    'herdr-other-machines': {
      kind: 'different',
      reason:
        'Applies to agy CLI sessions published to Herdr (refusing path and localhost opens on remote machines and polling every 2 s while visible). Antigravity.app sessions stay local to their app side pane.',
    },
    'status-children': {
      kind: 'different',
      reason:
        "agy reports subagents from `invoke_subagent` and from the child's own hooks, and Herdr delegates from `run_command`. agy reports no workflow runs, so those do not show.",
    },
    'child-names': { kind: 'full' },
    'status-failed-warning': { kind: 'full' },
    'status-stale-line': { kind: 'full' },
    'asks-holds-up-line': {
      kind: 'different',
      reason:
        'In agy CLI (Herdr), drawn only on the open row so collapsed rows stay one line high. In Antigravity.app, the shared MCP App side pane behaves as the Codex tab does.',
    },
    'asks-tree': { kind: 'full' },
    'answers-side-by-side': {
      kind: 'different',
      reason:
        'In agy CLI (Herdr), answers that may fit draw side by side until gpui-kit reports their widths. In Antigravity.app, the shared MCP App side pane wraps in CSS as the Codex tab does.',
    },
    'asks-context-line': { kind: 'full' },
    'status-mid-turn-refresh': { kind: 'full' },
    'ran-call-activity': { kind: 'full' },
    'ran-call-delegates': { kind: 'full' },
    'tool-result-line': {
      kind: 'unsupported',
      reason:
        'agy draws an MCP call as "Called 1 MCP tool (<server>/<tool>)" and expands it to the text the model reads. A plugin cannot set a line for the person.',
    },
    'status-call-records': { kind: 'full' },
    'pr-order': { kind: 'full' },
    'pr-rank-again': { kind: 'full' },
    'clear-merged-and-closed-prs': { kind: 'full' },
    'pr-check-rerun': { kind: 'full' },
    'pr-fetch-notice': { kind: 'full' },
    'help-page': { kind: 'full' },
    'status-view-link': {
      kind: 'different',
      reason:
        'In agy CLI (Herdr), View takes clicks only since Status selects no row. In Antigravity.app, the shared MCP App side pane supports the Codex tab behavior.',
    },
    'status-waits-on-pr': { kind: 'full' },
    'status-view-ask': {
      kind: 'different',
      reason:
        'In agy CLI (Herdr), View takes clicks only since Status selects no row. In Antigravity.app, the shared MCP App side pane supports the Codex tab behavior.',
    },
    'status-goal': {
      kind: 'different',
      reason:
        "In agy CLI (Herdr), the goal's buttons take clicks only since Status selects no row. In Antigravity.app, the shared MCP App side pane supports the Codex tab behavior.",
    },
    'goal-bar': { kind: 'full' },
    'status-away-note': { kind: 'full' },
    'decided-line': { kind: 'full' },
    'status-away-call': { kind: 'full' },
    'status-lost-turn': {
      kind: 'different',
      reason:
        'The agy CLI runs no hook at Escape or as it exits, so it cannot tell a crash from a cancel and says nothing. Antigravity.app says it only when its log covers the turn.',
    },
    'status-faint-text': { kind: 'full' },
    'supporting-text': { kind: 'full' },
    'seen-on-screen': {
      kind: 'different',
      reason:
        'In agy CLI (Herdr), checks once a second while focused since Herdr does not report unfocused window visibility. In Antigravity.app, the shared MCP App side pane uses IntersectionObserver and `visibilitychange` as the Codex tab does.',
    },
    'status-idle-age': { kind: 'full' },
    'question-back-stays-open': { kind: 'full' },
    'collapse-rows': { kind: 'full' },
    'fold-all': { kind: 'full' },
    'show-explanation': {
      kind: 'unsupported',
      reason: 'Neither the Herdr app nor the Antigravity.app `aux_pane` iframe can scroll the conversation transcript.',
    },
    'done-press-age': { kind: 'full' },
    'delegate-asks': { kind: 'full' },
    'asks-below': { kind: 'full' },
    'record-earlier-answers': { kind: 'full' },
    'named-pr-link': { kind: 'full' },
    'session-summary': { kind: 'full' },
    'press-preconditions': { kind: 'full' },
    'task-results': { kind: 'full' },
    'stopped-session-send': {
      kind: 'different',
      reason:
        'In agy CLI (Herdr), holds a message only while a turn runs or a dialog is open, never refusing after a stopped turn. In Antigravity.app, holds while a turn runs and refuses undispatched sends when the side pane is closed.',
    },
    'option-previews': { kind: 'full' },
    'remote-resume': { kind: 'full' },
    'scoped-inbox': { kind: 'full' },
    'resume-all': { kind: 'full' },
    'not-taking-presses': { kind: 'full' },
    'fault-report': { kind: 'full' },
    'project-list': {
      kind: 'different',
      reason:
        'The side pane draws one conversation and lists no projects. The Herdr look lists them for the sessions of the agy CLI.',
    },
    'named-session': {
      kind: 'different',
      reason:
        'A question or task that names another session closes once the one question it means is settled there. The side pane has no button to go there, since it cannot open another conversation. The Herdr look draws the button for the sessions of the agy CLI.',
    },
    'question-points': {
      kind: 'different',
      reason: 'Lists the points under the question, with Reply. It has no page to answer them on yet.',
    },
    'goal-result': { kind: 'full' },
    'agent-milestones': { kind: 'full' },
    'milestone-offer': { kind: 'full' },
    'suggested-goals': {
      kind: 'different',
      reason:
        "In agy CLI (Herdr), the suggestions' buttons take clicks only since Status selects no row. In Antigravity.app, the shared MCP App side pane supports the Codex tab behavior.",
    },
    'stopping-questions-first': { kind: 'full' },
    'pr-asks': { kind: 'full' },
  },
}
