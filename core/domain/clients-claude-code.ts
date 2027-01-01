import type { Client } from './client-features'

export const CLAUDE_CODE: Client = {
  support: {
    'codex-desktop-companion': {
      kind: 'unsupported',
      reason: 'This connection uses Codex chat storage and its MCP host. This host publishes through Herdr instead.',
    },
    'catch-up': { kind: 'full' },
    'failed-update-recovery': { kind: 'full' },
    'ledger-behind-state': { kind: 'full' },
    'dialog-outcome': { kind: 'full' },
    'dialog-answer': {
      kind: 'different',
      reason:
        'The dialog blocks the turn, and the inbox copies a dialog only once it ended, so no open dialog is left for an inbox answer to close.',
    },
    'dialog-answer-closes-copy': { kind: 'full' },
    'dialog-descriptions': { kind: 'full' },
    'open-dialog-asks': { kind: 'full' },
    'tool-output-urls': { kind: 'full' },
    'pr-link-from-output': { kind: 'full' },
    'pr-arrivals': { kind: 'full' },
    'prs-empty-hint': { kind: 'full' },
    'gh-signed-out-notice': { kind: 'full' },
    'gitlab-mrs': { kind: 'full' },
    'link-open-rule': { kind: 'full' },
    'fork-ledger': { kind: 'full' },
    'band-and-stop-rows': { kind: 'full' },
    'exchange-trigger': { kind: 'full' },
    'settle-window': { kind: 'full' },
    'fold-on-typed-message': { kind: 'full' },
    'fold-waits-for-list-use': {
      kind: 'different',
      reason:
        'The terminal reports no pointer, so a row due to fold waits only on presses, keys and scrolls. On desktop a settled row is drawn as text, which reports no pointer, so a row waits on presses and on pointer moves over open rows.',
    },
    'version-label': { kind: 'full' },
    'status-tab': { kind: 'full' },
    'turn-working': { kind: 'full' },
    'host-task-list': { kind: 'full' },
    'hooks-need-trust': {
      kind: 'unsupported',
      reason: "Claude Code asks no one to trust a plugin's hooks, so no hook stops running for want of trust.",
    },
    'compare-in-background': { kind: 'full' },
    'compare-page': { kind: 'full' },
    'running-marks': { kind: 'full' },
    'title-tint': {
      kind: 'different',
      reason: 'The terminal steps the fade in 6 colors. Desktop holds the tint, then drops it.',
    },
    'pending-answer-mark': { kind: 'full' },
    'tab-symbols': { kind: 'full' },
    'dim-pressed-button': {
      kind: 'different',
      reason:
        "The desktop app's Button has no disabled state and takes no color. An out one keeps the app's own gray fill with a dimmed label, and a click still shows the native press highlight before the shared press path ignores it.",
    },
    'pressed-state': {
      kind: 'different',
      reason:
        "The terminal cannot draw a held press: it has no Clients, and the engine draws a Button inverse under the pointer. In the desktop app a row, title, fold, tab, follow-up link and Undo take the pressed fill, and a native Button shows the app's own press.",
    },
    'herdr-sidebar': { kind: 'full' },
    'herdr-look': { kind: 'full' },
    'herdr-open': { kind: 'full' },
    'herdr-palette-open': { kind: 'full' },
    'herdr-first-ask-open': {
      kind: 'different',
      reason:
        'The band shows what waits on the person in every session, so the inbox pane and the Herdr look open only when asked.',
    },
    'herdr-install': { kind: 'full' },
    'herdr-other-machines': { kind: 'full' },
    'status-children': { kind: 'full' },
    'child-names': { kind: 'full' },
    'status-failed-warning': { kind: 'full' },
    'status-stale-line': { kind: 'full' },
    'asks-holds-up-line': { kind: 'full' },
    'asks-tree': { kind: 'full' },
    'answers-side-by-side': { kind: 'full' },
    'asks-context-line': { kind: 'full' },
    'status-mid-turn-refresh': { kind: 'full' },
    'ran-call-activity': { kind: 'full' },
    'ran-call-delegates': { kind: 'full' },
    'tool-result-line': { kind: 'full' },
    'status-call-records': { kind: 'full' },
    'pr-order': { kind: 'full' },
    'pr-rank-again': { kind: 'full' },
    'clear-merged-and-closed-prs': { kind: 'full' },
    'pr-check-rerun': { kind: 'full' },
    'pr-fetch-notice': { kind: 'full' },
    'help-page': {
      kind: 'different',
      reason:
        "The engine binds only a digit or a lowercase letter as a Button's hotkey, so no key opens the terminal's Help. The desktop pane takes no keys, so its Help lists only the marks.",
    },
    'status-view-ask': { kind: 'full' },
    'status-view-link': { kind: 'full' },
    'status-waits-on-pr': { kind: 'full' },
    'status-goal': { kind: 'full' },
    'goal-bar': {
      kind: 'different',
      reason:
        'The terminal draws the segments as lines of text and desktop as flat boxes with square ends. Both change in one draw.',
    },
    'status-faint-text': {
      kind: 'different',
      reason:
        "Desktop draws faint text in one translucent color for both of the app's themes, at 3:1 on each. The ANSI themes, and a theme the mod does not know, draw it in the muted theme key.",
    },
    'supporting-text': {
      kind: 'different',
      reason:
        "Desktop and the ANSI themes draw supporting text in the muted theme key. A theme key cannot be mixed, and no one color sits between the desktop app's muted and text colors in both its themes.",
    },
    'status-away-note': { kind: 'full' },
    'decided-line': { kind: 'full' },
    'status-away-call': { kind: 'full' },
    'status-lost-turn': { kind: 'full' },
    'seen-on-screen': { kind: 'full' },
    'status-idle-age': { kind: 'full' },
    'question-back-stays-open': { kind: 'full' },
    'collapse-rows': { kind: 'full' },
    'fold-all': {
      kind: 'different',
      reason:
        'The engine binds a hotkey by its letter and ignores Shift, so the terminal folds every fold or opens them all with the w key. The desktop pane takes no keys, so it reads an Option-click on a fold: the Claude app reports `alt` on a click, which a VM run showed. The engine types say the pointer event of a Client carries the modifier keys the terminal reported held, and no terminal run has shown an Option-click folding all there.',
    },
    'remote-typed-reply-admission': { kind: 'full' },
    'remote-draft-retention': { kind: 'full' },
    'show-explanation': {
      kind: 'different',
      reason:
        'Only the fullscreen terminal lets a plugin scroll the conversation, so the classic terminal and the Claude app draw no Show explanation.',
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
        "A press in the pane carries the person's act, so its message goes through the hold. A message no press backs reads that the person stopped the session, with no Go to session, since the person is already in it.",
    },
    'option-previews': { kind: 'full' },
    'remote-resume': { kind: 'full' },
    'scoped-inbox': {
      kind: 'unsupported',
      reason:
        'Draws one conversation inside the Claude Code terminal or desktop pane; cross-session scopes run in Herdr and Exact.',
    },
    'resume-all': {
      kind: 'unsupported',
      reason:
        'Draws one conversation, which has no All scope; Resume all in Herdr and Exact resumes its stopped sessions.',
    },
    'not-taking-presses': { kind: 'full' },
    'fault-report': { kind: 'full' },
    'project-list': {
      kind: 'unsupported',
      reason: 'A pane draws one conversation and knows of no other session, so an empty tab lists no projects.',
    },
    'named-session': {
      kind: 'different',
      reason:
        'A question or task that names another session closes once the one question it means is settled there. The row has no button to go there: a mod cannot bring another terminal forward, and no link opens a running session in the Claude app.',
    },
    'question-points': {
      kind: 'different',
      reason: 'Lists the points under the question, with Reply. It has no page to answer them on yet.',
    },
    'goal-result': {
      kind: 'different',
      reason:
        'Draws the Open button with no picture: the Claude pane has no element for a picture file, and only some terminals draw one, never inside tmux.',
    },
    'agent-milestones': { kind: 'full' },
    'milestone-offer': { kind: 'full' },
    'suggested-goals': { kind: 'full' },
    'stopping-questions-first': { kind: 'full' },
    'pr-asks': { kind: 'full' },
  },
}
