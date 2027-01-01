import type { LookTable } from './client-features'

export const EXACT_WEB: LookTable = {
  support: {
    'codex-desktop-companion': { kind: 'full' },
    'remote-typed-reply-admission': { kind: 'full' },
    'remote-draft-retention': { kind: 'full' },
    'catch-up': { kind: 'host' },
    'failed-update-recovery': { kind: 'host' },
    'ledger-behind-state': { kind: 'host' },
    'dialog-outcome': { kind: 'host' },
    'dialog-answer': { kind: 'host' },
    'dialog-answer-closes-copy': { kind: 'host' },
    'dialog-descriptions': { kind: 'host' },
    'open-dialog-asks': { kind: 'full' },
    'tool-output-urls': { kind: 'host' },
    'pr-link-from-output': { kind: 'host' },
    'pr-arrivals': { kind: 'full' },
    'prs-empty-hint': { kind: 'full' },
    'gh-signed-out-notice': { kind: 'full' },
    'gitlab-mrs': { kind: 'full' },
    'link-open-rule': {
      kind: 'different',
      reason:
        'Opens only HTTPS links and the files a row offers, which the helper serves to a sealed browser tab. A link’s opening stays unconfirmed.',
    },
    'fork-ledger': { kind: 'host' },
    'band-and-stop-rows': {
      kind: 'different',
      reason:
        'Draws no terminal prompt band since Exact Web runs outside the session, and renders shared stop banners with Resume when advertised.',
    },
    'exchange-trigger': { kind: 'host' },
    'settle-window': { kind: 'full' },
    'fold-on-typed-message': { kind: 'full' },
    'fold-waits-for-list-use': { kind: 'full' },
    'version-label': { kind: 'full' },
    'status-tab': { kind: 'full' },
    'turn-working': { kind: 'host' },
    'host-task-list': { kind: 'host' },
    'hooks-need-trust': {
      kind: 'different',
      reason:
        'Shows the hook-trust banner only for a Codex chat whose hooks ran once in its Codex run, as when an update changed the plugin; desktop companion hook warnings surface through the view error banner.',
    },
    'compare-in-background': { kind: 'host' },
    'compare-page': { kind: 'host' },
    'running-marks': { kind: 'full' },
    'title-tint': {
      kind: 'unsupported',
      reason:
        'Does not animate a timed new-row or settled-row title tint; new rows use an entry fade-and-slide and settled rows show their result mark and feedback.',
    },
    'pending-answer-mark': { kind: 'full' },
    'tab-symbols': {
      kind: 'different',
      reason:
        'Wide web keeps text tab labels in the top tab row, and narrow web draws vector icons beside short tab labels instead of emoji symbols.',
    },
    'dim-pressed-button': { kind: 'full' },
    'pressed-state': {
      kind: 'different',
      reason:
        "Exact's runtime ends a press when the pointer leaves the control, and its native controls draw the browser's own press.",
    },
    'herdr-sidebar': { kind: 'host' },
    'herdr-look': { kind: 'host' },
    'herdr-open': { kind: 'host' },
    'herdr-palette-open': { kind: 'host' },
    'herdr-first-ask-open': { kind: 'host' },
    'herdr-install': { kind: 'host' },
    'herdr-other-machines': { kind: 'host' },
    'status-children': { kind: 'host' },
    'child-names': { kind: 'host' },
    'status-failed-warning': { kind: 'full' },
    'status-stale-line': { kind: 'full' },
    'asks-holds-up-line': { kind: 'full' },
    'asks-tree': { kind: 'full' },
    'answers-side-by-side': {
      kind: 'different',
      reason:
        'Stacks each answer option as its own branch under the question tree rather than placing short answers side by side.',
    },
    'asks-context-line': { kind: 'full' },
    'status-mid-turn-refresh': { kind: 'host' },
    'ran-call-activity': { kind: 'host' },
    'ran-call-delegates': { kind: 'host' },
    'tool-result-line': { kind: 'host' },
    'status-call-records': { kind: 'host' },
    'pr-order': { kind: 'full' },
    'pr-rank-again': { kind: 'full' },
    'clear-merged-and-closed-prs': { kind: 'full' },
    'pr-check-rerun': { kind: 'full' },
    'pr-fetch-notice': { kind: 'full' },
    'help-page': {
      kind: 'different',
      reason:
        'Shows desktop keyboard shortcuts on wide viewports (>= 960px) and hides them on narrow screens where touch navigation replaces desktop keys, alongside the Sessions scope guide and Indicators.',
    },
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
    'status-faint-text': { kind: 'full' },
    'supporting-text': { kind: 'full' },
    'status-away-note': { kind: 'full' },
    'decided-line': {
      kind: 'different',
      reason:
        'The system cuts a choice too long for one line with its ellipsis, which can fall inside a word, and a pointer at rest on the choices does not keep them in place.',
    },
    'status-away-call': { kind: 'host' },
    'status-lost-turn': { kind: 'host' },
    'seen-on-screen': { kind: 'full' },
    'status-idle-age': { kind: 'full' },
    'question-back-stays-open': { kind: 'host' },
    'collapse-rows': { kind: 'full' },
    'fold-all': { kind: 'full' },
    'show-explanation': {
      kind: 'unsupported',
      reason: 'Runs apart from the Claude Code terminal, so it cannot scroll that conversation.',
    },
    'done-press-age': { kind: 'full' },
    'delegate-asks': { kind: 'host' },
    'asks-below': { kind: 'host' },
    'record-earlier-answers': { kind: 'host' },
    'named-pr-link': { kind: 'full' },
    'session-summary': { kind: 'host' },
    'press-preconditions': { kind: 'full' },
    'task-results': { kind: 'full' },
    'stopped-session-send': {
      kind: 'different',
      reason:
        'Runs apart from the terminal, so it shows the stopped-session notice and Resume when advertised without a Go to session button.',
    },
    'option-previews': { kind: 'full' },
    'remote-resume': { kind: 'full' },
    'scoped-inbox': { kind: 'full' },
    'resume-all': { kind: 'full' },
    'not-taking-presses': {
      kind: 'different',
      reason:
        'Draws the banner with the fix as text, with no Copy command or Go to session, since an Exact banner has one button and it sends a press.',
    },
    'fault-report': { kind: 'host' },
    'project-list': { kind: 'full' },
    'named-session': { kind: 'full' },
    'question-points': { kind: 'full' },
    'goal-result': {
      kind: 'different',
      reason:
        'Away from the session\'s computer, a page there opens as its picture, and the button reads "Open picture".',
    },
    'agent-milestones': { kind: 'host' },
    'milestone-offer': { kind: 'host' },
    'suggested-goals': {
      kind: 'different',
      reason:
        "The suggestions' buttons take clicks only, and the goal field opens above the page, where the web app opens it for every goal.",
    },
    'stopping-questions-first': { kind: 'full' },
    'pr-asks': {
      kind: 'different',
      reason: 'The comments under a pull request’s row take a click or Tab, not J and K.',
    },
  },
}
