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
        'Shown in agy CLI via Herdr terminal status, but not in Antigravity.app, where no hook or API exposes an open dialog while a turn runs.',
    },
    'tool-output-urls': { kind: 'full' },
    'pr-link-from-output': { kind: 'full' },
    'pr-arrivals': { kind: 'full' },
    'prs-empty-hint': { kind: 'full' },
    'gh-signed-out-notice': { kind: 'full' },
    'gitlab-mrs': { kind: 'full' },
    'link-open-rule': { kind: 'full' },
    'fork-ledger': {
      kind: 'unsupported',
      reason: 'agy 1.5.28 has no fork. Its help lists continue and resume only.',
    },
    'band-and-stop-rows': {
      kind: 'different',
      reason:
        'Draws no band in either mode. In agy CLI, the Herdr look shows the counts and opens on the first question or task. In Antigravity.app, the native side pane opens from the + menu. Stops draw as a banner at the top of Asks from Stop `terminationReason` and `error` (plus Herdr error status in agy CLI).',
    },
    'exchange-trigger': {
      kind: 'different',
      reason:
        'No agy hook names where a prompt came from. A turn that continues after a subagent repeats the earlier prompt, and a first PreInvocation that repeats a paused prompt after the session went idle reads as unknown.',
    },
    'settle-window': { kind: 'full' },
    'fold-on-typed-message': { kind: 'full' },
    'fold-waits-for-list-use': { kind: 'full' },
    'version-label': { kind: 'full' },
    'status-tab': { kind: 'full' },
    'turn-working': {
      kind: 'different',
      reason:
        'In agy CLI, Herdr terminal status, a clock and exit end a running turn. In Antigravity.app, there is no terminal status and cancelling emits no Stop hook (checked live on hub-2.43.1), so desktop mode ends a turn on Stop, restart, server exit, or a tool-free PLANNER_RESPONSE DONE settled for 5 s; after a cancel without Stop, the turn stays running until the next message or restart.',
    },
    'host-task-list': { kind: 'full' },
    'hooks-need-trust': {
      kind: 'unsupported',
      reason: "agy runs a plugin's hooks without asking anyone to trust them.",
    },
    'compare-in-background': {
      kind: 'different',
      reason:
        "agy keeps the parent's turn open while a subagent runs, and the turn goes on when the subagent ends. So the comparison comes back in the same turn, not a later one.",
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
        'In agy CLI, `/inbox:open` opens the Herdr pane and ends the turn before the model call. In Antigravity.app, `/inbox:open` ends the turn and tells the person to open Inbox from the side pane + menu.',
    },
    'herdr-palette-open': {
      kind: 'different',
      reason: 'Used in agy CLI inside Herdr. Antigravity.app opens Inbox from its side pane + menu.',
    },
    'herdr-first-ask-open': {
      kind: 'different',
      reason:
        'Used in agy CLI inside Herdr. Antigravity.app has no automatic side-pane open from the server; the person opens Inbox from the + menu.',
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
    'earlier-answers': {
      kind: 'different',
      reason:
        'In agy CLI (Herdr), draws in one muted tone since gpui-kit lacks inline spans. In Antigravity.app, the shared MCP App side pane styles it as the Codex tab does.',
    },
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
    'pr-closed-list': { kind: 'full' },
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
    'status-named-fold': { kind: 'full' },
    'status-parent-fold': {
      kind: 'different',
      reason:
        "In agy CLI (Herdr), a parent's fold takes a click across its whole line with no key. In Antigravity.app, the shared MCP App side pane behaves as the Codex tab does.",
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
        'In agy CLI (Herdr), holds a message only while a turn runs or a dialog is open, never refusing after a stopped turn. In Antigravity.app, delivers user presses immediately (Antigravity steers mid-turn ui/message calls without PreInvocation), keeps Done notices gated on idle, and refuses undispatched sends when the side pane is closed.',
    },
    'option-previews': { kind: 'full' },
    'remote-resume': { kind: 'full' },
    'scoped-inbox': { kind: 'full' },
    'resume-all': { kind: 'full' },
    'not-taking-presses': { kind: 'full' },
  },
}
