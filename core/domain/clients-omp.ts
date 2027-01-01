import type { Client } from './client-features'

export const OMP: Client = {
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
        'The ask dialog blocks the turn, and the inbox copies a dialog only once it ended, so no open dialog is left for an inbox answer to close.',
    },
    'dialog-answer-closes-copy': { kind: 'full' },
    'dialog-descriptions': { kind: 'full' },
    'open-dialog-asks': {
      kind: 'different',
      reason:
        "omp's ask dialog takes the place of the panel and the editor until it closes, so the panel cannot show while one waits. omp publishes the open dialog and its question, and the Herdr look lists it as an Asks row. From omp 19.4.2, a tool approval omp waits on is published the same way, from its `tool_approval_requested` and `tool_approval_resolved` events. An older omp sends neither, so it publishes no approval.",
    },
    'tool-output-urls': { kind: 'full' },
    'pr-link-from-output': { kind: 'full' },
    'pr-arrivals': { kind: 'full' },
    'prs-empty-hint': { kind: 'full' },
    'gh-signed-out-notice': { kind: 'full' },
    'gitlab-mrs': { kind: 'full' },
    'link-open-rule': { kind: 'full' },
    'fork-ledger': { kind: 'full' },
    'band-and-stop-rows': {
      kind: 'different',
      reason:
        "omp's band cannot take keys, so Resume is a button in the panel. omp classes a stop from the request's HTTP status and message, so it never names billing or a reset time.",
    },
    'exchange-trigger': {
      kind: 'different',
      reason:
        "omp's `before_agent_start` event carries only the prompt text, and omp names no source for a turn a background job's result starts, so that turn reads as unknown.",
    },
    'settle-window': { kind: 'full' },
    'fold-on-typed-message': { kind: 'full' },
    'fold-waits-for-list-use': {
      kind: 'different',
      reason: "omp's panel takes keys only, so a row due to fold waits on keys.",
    },
    'version-label': { kind: 'full' },
    'status-tab': { kind: 'full' },
    'turn-working': { kind: 'full' },
    'host-task-list': { kind: 'full' },
    'hooks-need-trust': {
      kind: 'unsupported',
      reason: "omp runs an installed extension's events without asking anyone to trust them.",
    },
    'compare-in-background': { kind: 'full' },
    'compare-page': { kind: 'full' },
    'running-marks': { kind: 'full' },
    'title-tint': { kind: 'different', reason: 'Steps the fade in 6 colors.' },
    'pending-answer-mark': { kind: 'full' },
    'tab-symbols': { kind: 'full' },
    'dim-pressed-button': {
      kind: 'different',
      reason:
        'The panel already draws a follow-up such as Discuss dim, and has no dimmer style, so an out follow-up looks as it does at rest until it is focused. Its key still does nothing.',
    },
    'pressed-state': {
      kind: 'unsupported',
      reason: 'The panel takes keys only, and a key press has no held state to draw.',
    },
    'herdr-sidebar': { kind: 'full' },
    'herdr-look': { kind: 'full' },
    'herdr-open': { kind: 'full' },
    'herdr-palette-open': { kind: 'full' },
    'herdr-first-ask-open': {
      kind: 'different',
      reason:
        "omp's band shows what waits on the person in every session, so the panel and the Herdr look open only when asked.",
    },
    'herdr-install': { kind: 'full' },
    'herdr-other-machines': { kind: 'full' },
    'status-children': {
      kind: 'different',
      reason:
        "omp's extension events report subagents and bash calls. omp's reference names no event for a workflow run, so those do not show.",
    },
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
      reason: 'The panel takes keys only, so `?` opens Help, and no button does.',
    },
    'status-view-ask': { kind: 'full' },
    'status-view-link': { kind: 'full' },
    'status-waits-on-pr': { kind: 'full' },
    'status-goal': { kind: 'full' },
    'goal-bar': {
      kind: 'different',
      reason: 'omp draws the segments as lines of text, as the terminal does, and changes them in one draw.',
    },
    'status-faint-text': {
      kind: 'different',
      reason:
        "omp draws muted text with the terminal's dim attribute, which terminals draw at about half strength, near the faint level's 3:1. So faint text there is dim too.",
    },
    'supporting-text': {
      kind: 'different',
      reason:
        "omp draws muted text with the terminal's dim attribute, and a terminal has no attribute between dim and plain. So supporting text there is dim, as muted text is.",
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
      reason: 'The panel takes keys only, so the w key folds every fold or opens them all, and no click does.',
    },
    'remote-typed-reply-admission': { kind: 'full' },
    'remote-draft-retention': { kind: 'full' },
    'show-explanation': {
      kind: 'unsupported',
      reason: "omp's conversation is the terminal's own scrollback, which no extension can scroll.",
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
      reason: 'The host holds no message after the person stops a turn, so it never refuses one for that.',
    },
    'option-previews': { kind: 'full' },
    'remote-resume': { kind: 'full' },
    'scoped-inbox': {
      kind: 'unsupported',
      reason: 'Draws one omp session overlay above its prompt; cross-session scopes run in Herdr and Exact.',
    },
    'resume-all': {
      kind: 'unsupported',
      reason:
        'Draws one omp session, which has no All scope; Resume all in Herdr and Exact resumes its stopped sessions.',
    },
    'not-taking-presses': { kind: 'full' },
    'fault-report': { kind: 'full' },
    'project-list': {
      kind: 'unsupported',
      reason: 'The panel draws one omp session and knows of no other, so an empty tab lists no projects.',
    },
    'named-session': {
      kind: 'different',
      reason:
        'A question or task that names another session closes once the one question it means is settled there. The row has no button to go there, since omp cannot bring another terminal forward.',
    },
    'question-points': {
      kind: 'different',
      reason: 'Lists the points under the question, with Reply. It has no page to answer them on yet.',
    },
    'goal-result': {
      kind: 'different',
      reason: 'Draws the Open button with no picture, since the panel draws text lines.',
    },
    'agent-milestones': { kind: 'full' },
    'milestone-offer': { kind: 'full' },
    'suggested-goals': { kind: 'full' },
    'stopping-questions-first': { kind: 'full' },
    'pr-asks': { kind: 'full' },
  },
}
