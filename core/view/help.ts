import type { Finding, Item, SubjectStatus } from '../../types'
import type { ClosedState } from '../domain/ledger-close'
import type { ToneName } from './tones'
import type { Look } from './rows'
import { versionLabel } from './banners'
import { shownTabs } from './tabs'

export const FINDING_GROUPS: Record<Finding['kind'], { title: string; mark: string; tone: 'issue' | 'opportunity' }> = {
  issue: { title: 'Issues', mark: '▲', tone: 'issue' },
  opportunity: { title: 'Opportunities', mark: '✦', tone: 'opportunity' },
}

/** The mark of an open question: on its Asks row and on the line under the work it holds up on the Status. */
export const QUESTION_MARK: { mark: string; tone: 'needsYou' } = { mark: '?', tone: 'needsYou' }

/** A mark's tone on the Status. Null draws it muted. */
export type StatusTone = 'needsYou' | 'tasks' | 'success' | 'working' | null

export const SUBJECT_MARKS: Record<SubjectStatus, { mark: string; tone: StatusTone }> = {
  working: { mark: '●', tone: 'working' },
  queued: { mark: '○', tone: null },
  'waits-on-other': { mark: '◌', tone: null },
  done: { mark: '✓', tone: null },
  dropped: { mark: '✗', tone: null },
}
/**
 * The mark of what waits on the person's answer or approval and is not one of their questions: a delegate at a question
 * or an approval, a permission dialog's Asks row, and a PR review thread that waits on them.
 */
export const WAITS_ON_YOU_MARK: { mark: string; tone: 'needsYou' } = { mark: '◆', tone: 'needsYou' }

/** The mark of an open task: on its Asks row and on the line under the work it holds up on the Status. */
export const TASK_MARK: { mark: string; tone: 'tasks' } = { mark: '□', tone: 'tasks' }

/** The mark of an open ask of `kind`. */
export const askMarkOf = (kind: Item['kind']): { mark: string; tone: 'needsYou' | 'tasks' } =>
  kind === 'task' ? TASK_MARK : QUESTION_MARK

/**
 * The tone of the own mark of work the open asks of `kinds` hold up: the needs-you tone while one is a question, since a
 * decision waits on the person, else the tasks tone.
 */
export const heldToneOf = (kinds: readonly Item['kind'][]): 'needsYou' | 'tasks' =>
  kinds.some(k => k === 'question') ? QUESTION_MARK.tone : TASK_MARK.tone

/** The marks a running row cycles through in the text looks, one each `RUNNING_FRAME_MS`. */
export const RUNNING_FRAMES = ['●', '◉', '◎', '◉'] as const

/** The running mark's first frame, which the Codex tab fades instead of cycling the frames. */
export const RUNNING_MARK = RUNNING_FRAMES[0]

/** The mark of a working subject while no turn runs and no child under it works. */
export const IDLE_MARK: { mark: string; tone: StatusTone } = { mark: '◐', tone: 'working' }

export const CLOSED_MARKS: Record<ClosedState, string> = {
  handled: SUBJECT_MARKS.done.mark,
  dismissed: '✕',
  lapsed: SUBJECT_MARKS.dropped.mark,
}

/** A PR row's mark: a review thread that waits on the person, one sent to the agent, one whose message waits for the agent, a failing check and a cancelled one. */
export const PR_MARKS = {
  waiting: { text: WAITS_ON_YOU_MARK.mark, tone: 'needsYou' },
  sent: { text: SUBJECT_MARKS.done.mark, tone: null },
  queued: { text: SUBJECT_MARKS.queued.mark, tone: null },
  failing: { text: FINDING_GROUPS.issue.mark, tone: 'error' },
  cancelled: { text: '⊘', tone: null },
} as const

/** One mark the legend explains. `isRunning` draws it as the running mark. */
export type LegendEntry = { mark: string; tone: ToneName | null; isRunning: boolean; words: string }

/**
 * The words of the two marks that mean a thing stopped before it finished. The terminal and omp draw both as ⊘, so
 * their Help lines start alike.
 */
const stoppedWords = (what: string) => `Stopped before it finished: ${what}`

/** Every mark a look draws on a row, once each, with what it means wherever it appears. */
export const MARK_LEGEND: readonly LegendEntry[] = [
  {
    mark: RUNNING_MARK,
    tone: 'working',
    isRunning: true,
    words: 'Working. It moves while the work runs or your message is being sent.',
  },
  { mark: IDLE_MARK.mark, tone: IDLE_MARK.tone, isRunning: false, words: 'Working, with nothing running right now' },
  {
    mark: SUBJECT_MARKS.queued.mark,
    tone: null,
    isRunning: false,
    words: 'Queued: not started yet, or your message waits for the agent',
  },
  {
    mark: SUBJECT_MARKS['waits-on-other'].mark,
    tone: null,
    isRunning: false,
    words: 'Waits on something other than you, such as a build or a review',
  },
  {
    mark: QUESTION_MARK.mark,
    tone: QUESTION_MARK.tone,
    isRunning: false,
    words: 'A question for you. The work it holds up takes its color.',
  },
  {
    mark: TASK_MARK.mark,
    tone: TASK_MARK.tone,
    isRunning: false,
    words: 'A step only you can do. The work it holds up takes its color.',
  },
  {
    mark: WAITS_ON_YOU_MARK.mark,
    tone: WAITS_ON_YOU_MARK.tone,
    isRunning: false,
    words: 'Waits on your answer or approval: a delegate, a permission or a review thread',
  },
  { mark: SUBJECT_MARKS.done.mark, tone: null, isRunning: false, words: 'Done, or handed to the agent' },
  { mark: SUBJECT_MARKS.dropped.mark, tone: null, isRunning: false, words: stoppedWords('dropped work') },
  { mark: CLOSED_MARKS.dismissed, tone: null, isRunning: false, words: 'Dismissed by you' },
  {
    mark: FINDING_GROUPS.issue.mark,
    tone: FINDING_GROUPS.issue.tone,
    isRunning: false,
    words: 'Something is wrong: an issue or a failing check',
  },
  {
    mark: PR_MARKS.cancelled.text,
    tone: PR_MARKS.cancelled.tone,
    isRunning: false,
    words: stoppedWords('a cancelled check, which needs another run'),
  },
  {
    mark: FINDING_GROUPS.opportunity.mark,
    tone: FINDING_GROUPS.opportunity.tone,
    isRunning: false,
    words: 'Opportunity: something that could be better',
  },
]

/**
 * The words of Help. `name` is the control's accessible name and tooltip, since its drawn form is a question mark in
 * every look. `icon` is that mark where a look draws only text. `close` is the control's text while Help shows.
 */
export const HELP_COPY = {
  name: 'Help',
  icon: '?',
  keys: 'Keys',
  indicators: 'Indicators',
  version: 'Inbox',
} as const

/** The words at the right end of Help's Keys title that say which inbox build this is. */
export const helpVersionText = (version: string, isNextBuild: boolean): string =>
  `${HELP_COPY.version} ${versionLabel(version, isNextBuild)}`

export type HelpKey = { keys: string; does: string }

/** The key that presses Undo, which no row's selection holds: a closed row settles and the selection moves on. */
export const UNDO_KEY = 'u'

/** The key that puts away the open question of another project on an empty tab. No row's key takes it. */
export const NOT_NOW_KEY = 'n'

/** Shows and hides what an open row keeps behind "Something else", in a look that places its buttons with `rowControls`. */
export const SOMETHING_ELSE_KEY = 'v'

/** Puts the open row off for later and opens the next one, in the same looks. */
export const LATER_KEY = 'q'

/** Collapses the selected row, or expands it once collapsed. */
export const COLLAPSE_KEY = 'z'
/**
 * Folds every fold on the tab, or opens every one. It is not Shift+z because the engine binds a hotkey by its letter and
 * ignores Shift, so the terminal cannot tell the two apart.
 */
export const FOLD_ALL_KEY = 'w'

/** Presses the button on All that opens the inbox of the terminal in front. No row's key can take it, since those are letters. */
export const HERE_KEY = '.'

/** The PRs tab's own keys, which `core/view/pr-order.ts:prOrderActions` and `core/view/pr-tab.ts:prClearActions` bind from any row of the tab. */
const PR_TAB_HELP_KEYS: HelpKey[] = [
  { keys: 'g', does: 'On PRs, rank the PRs again, once a ranked PR changed' },
  { keys: 'm', does: 'On PRs, clear the merged and closed PRs' },
]

/**
 * The keys a look's Help lists. Help is one page whatever tab it opened over, and switching tabs closes it. Desktop
 * takes no keys, so its Help lists marks only. Each look binds these keys in its own adapter.
 */
export function helpKeys(look: Look): HelpKey[] {
  const tabKeys = shownTabs()
    .map(t => t.hotkey)
    .join(' ')
  const switchTabs = { keys: tabKeys, does: 'Switch tabs' }
  const undoKey = { keys: UNDO_KEY, does: 'Undo the last close, or cancel the last send' }
  const collapseKey = { keys: COLLAPSE_KEY, does: 'Collapse or expand the selected row' }
  const foldAllKey = { keys: FOLD_ALL_KEY, does: 'Fold every fold on the tab, or open them all' }
  switch (look) {
    case 'desktop':
      return []
    case 'terminal':
      return [
        switchTabs,
        { keys: 'j k', does: 'Select the next or previous row' },
        collapseKey,
        foldAllKey,
        undoKey,
        ...PR_TAB_HELP_KEYS,
        { keys: 'ctrl+x tab', does: 'Move focus to the line above the prompt, then the pane, then the prompt' },
      ]
    case 'codex':
      return [
        switchTabs,
        { keys: 'j k ↑ ↓', does: 'Select the next or previous row' },
        collapseKey,
        foldAllKey,
        undoKey,
        ...PR_TAB_HELP_KEYS,
        { keys: '?', does: 'Open or close help' },
        { keys: 'esc', does: 'Close help, or leave a reply field' },
      ]
    case 'omp':
      return [
        { keys: `tab ${tabKeys}`, does: 'Switch tabs' },
        { keys: '↑ ↓ j k', does: 'Move between rows, or scroll a page' },
        { keys: '↑ ↓', does: 'Scroll a row taller than the panel, before moving on' },
        { keys: '← →', does: 'Pick a button' },
        { keys: '↵', does: 'Press the picked button' },
        { keys: 't', does: 'Reply to the selected row' },
        collapseKey,
        foldAllKey,
        undoKey,
        ...PR_TAB_HELP_KEYS,
        { keys: '?', does: 'Open or close help' },
        { keys: 'esc', does: 'Close help, then the panel' },
      ]
    case 'herdr':
      return [
        { keys: '← →', does: 'Switch tabs' },
        { keys: 'j k', does: 'Select the next or previous row' },
        { keys: '↵', does: 'Open the session the selected row names' },
        { keys: '⌫', does: 'Go back to the page above' },
        { keys: HERE_KEY, does: 'On All sessions, open the inbox of the terminal you are in' },
        collapseKey,
        foldAllKey,
        undoKey,
        { keys: SOMETHING_ELSE_KEY, does: "Show or hide the selected row's other answers and actions" },
        { keys: LATER_KEY, does: 'Put the selected row off for later, and open the next one' },
        { keys: NOT_NOW_KEY, does: "Put away another project's open question on an empty tab" },
        ...PR_TAB_HELP_KEYS,
        { keys: '?', does: 'Open or close help' },
        { keys: 'esc', does: "Close help, or move focus back to the agent's terminal" },
      ]
  }
}
