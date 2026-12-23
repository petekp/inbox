import type { Client } from './client-features'

export const ANTIGRAVITY: Client = {
  support: {
    'codex-desktop-companion': {
      kind: 'unsupported',
      reason: 'This connection uses Codex chat storage and its MCP host. This host publishes through Herdr instead.',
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
        "agy's dialogs block the turn, and `hc send` refuses a terminal with an open dialog, so the person answers in agy.",
    },
    'dialog-answer-closes-copy': { kind: 'full' },
    'dialog-descriptions': {
      kind: 'unsupported',
      reason: "agy's `ask_question` options are plain strings with no description.",
    },
    'open-dialog-asks': { kind: 'full' },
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
        "Draws no band: agy's terminal has no room for one, and the Herdr look shows the counts. Herdr's app does not draw the `inbox.` labels in its sidebar yet, so agy opens the look on its own at the session's first question or task. The stop draws as a banner at the top of Asks. agy reports the stop in Stop's `terminationReason` and `error`, or in an `error` terminal status.",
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
    'turn-working': { kind: 'full' },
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
      reason: 'A running mark always fades, since the Herdr app tells a mod no reduced-motion setting.',
    },
    'title-tint': {
      kind: 'different',
      reason: 'Steps the fade in `NEW_STEPS` opaque colors, since GPUI glides no text color.',
    },
    'pending-answer-mark': { kind: 'full' },
    'tab-symbols': { kind: 'full' },
    'dim-pressed-button': {
      kind: 'different',
      reason:
        'An out button loses its fill and border and draws its label muted, since a filled button at 40% opacity drew the eye away from the buttons that still work.',
    },
    'pressed-state': { kind: 'full' },
    'herdr-sidebar': { kind: 'full' },
    'herdr-look': { kind: 'full' },
    'herdr-open': {
      kind: 'different',
      reason:
        "agy has no plugin command, so the person types `/inbox` and picks the plugin's skill `/inbox:open`. Its PreInvocation hook opens the look and ends the turn before the model call. agy shows a hook's line only as a warning, so only a failure shows one, and agy has no inbox of its own to open instead.",
    },
    'herdr-palette-open': { kind: 'full' },
    'herdr-first-ask-open': { kind: 'full' },
    'herdr-install': {
      kind: 'different',
      reason:
        'agy answers an MCP elicitation `cancel` without showing it, so the install question cannot show in agy. Running the agy installer is the yes: it installs the mod, but keeps a no another host saved, or a mod the person removed, unless run with `--herdr-mod`.',
    },
    'herdr-other-machines': {
      kind: 'different',
      reason:
        'Reads and answers a session whose host runs on another Herdr machine, but refuses to open a path or a localhost link there, checks for a new publish every 2 seconds only while its pane is on screen, and keeps the last publish with a warning while the machine does not answer.',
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
      reason: 'Drawn only on the open row, since a collapsed row stays one line high so its height can glide.',
    },
    'asks-tree': { kind: 'full' },
    'answers-side-by-side': {
      kind: 'different',
      reason:
        'Answers that may fit draw side by side until each button reports its width, since gpui-kit reports a size only after a draw.',
    },
    'asks-context-line': { kind: 'full' },
    'earlier-answers': {
      kind: 'different',
      reason: 'The earlier answer draws in one muted tone, since gpui-kit has no inline text span to weight one word.',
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
      reason: 'View takes clicks only, with no key, since the Status page selects no row.',
    },
    'status-waits-on-pr': { kind: 'full' },
    'status-view-ask': {
      kind: 'different',
      reason: 'View takes clicks only, with no key, since the Status page selects no row.',
    },
    'status-goal': {
      kind: 'different',
      reason: "The goal's buttons take clicks only, since the Status page selects no row.",
    },
    'goal-bar': { kind: 'full' },
    'status-named-fold': { kind: 'full' },
    'status-parent-fold': {
      kind: 'different',
      reason:
        "A parent's fold takes a click across its whole line, since the look paints each line as one block, and no key folds it.",
    },
    'status-faint-text': { kind: 'full' },
    'supporting-text': { kind: 'full' },
    'seen-on-screen': {
      kind: 'different',
      reason:
        'The look checks once a second which rows sit between its edge fades, and counts no look while the Herdr window lacks focus, since the app does not say whether such a window is in view.',
    },
    'status-idle-age': { kind: 'full' },
    'question-back-stays-open': { kind: 'full' },
    'collapse-rows': { kind: 'full' },
    'fold-all': { kind: 'full' },
    'show-explanation': {
      kind: 'unsupported',
      reason: 'The Herdr app runs apart from the agy terminal, so it cannot scroll that conversation.',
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
        'The host holds a message only while a turn runs or a dialog is open, so it never refuses one after the person stops a turn.',
    },
    'option-previews': { kind: 'full' },
    'remote-resume': { kind: 'full' },
    'scoped-inbox': { kind: 'full' },
    'resume-all': { kind: 'full' },
    'not-taking-presses': { kind: 'full' },
  },
}
