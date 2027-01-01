import { nothingText, unsentText } from './band'
import { ghNoticeOf } from './pr-rows'
import type { PrRefreshView } from './pr-refresh'
import type { SessionGaps } from './scoped-nothing'
import type { SessionView } from './session-view'
import { goalKeyPlan } from './status-keys'
import type { GoalKeysPage, StatusKey } from './status-keys'
import { screenTabOf } from './tabs'

/** Each empty tab's title. The Status tab's is its own name. */
const EMPTY_TITLES = {
  needsYou: 'All caught up',
  findings: 'Nothing spotted yet',
  prs: 'No pull requests yet',
  prsFetching: 'Checking for PRs…',
} as const

/** What the Asks tab's title ends with while the look lists projects that wait. */
export const TITLE_END = ' here'

/** The ledger state of a tab that also shows sessions whose rows may be missing some. */
const MISSING_ROWS = { is: 'unavailable', why: 'read-failed' } as const

export type EmptyText = { title: string; hint: string | null }

/**
 * What sits under an empty tab's text: Refresh PRs while a PR could not be read, or the goal's buttons and field.
 */
type EmptyUnder =
  { is: 'pr-refresh'; refresh: PrRefreshView } | { is: 'set-goal'; keys: StatusKey[]; isFieldOpen: boolean }

/**
 * `titleMark`: the place after an empty Asks or Findings tab's title for the running mark `nothingText` asks for while
 * an update checks the asks. The look keeps the place while no mark shows, so the title stays put. Null on other tabs.
 * `titleEnd`: the words after the title that go once the last project the look lists does, or ''.
 */
export type EmptyTab = EmptyText & {
  under: EmptyUnder | null
  titleMark: { isRunning: boolean } | null
  titleEnd: string
}

/** What a look knows about a tab that the shared view does not. */
type EmptyTabLook =
  | {
      tab: 'needsYou' | 'findings'
      /** The agent's name in the hints, as in "Claude's questions". Null in a scoped look, which shows many agents. */
      agent: string | null
      /** More than 0 while the look draws a row or a settled row in place on the tab. */
      drawn: number
      /** Whether the look draws something in the tab's place that waits on the person, such as a stop or a failed read. */
      hasBlocker: boolean
      /** The host's own text in place of the Asks tab's, such as Codex's while it has not heard from its hooks. */
      hostText?: EmptyText | null
      /** Sessions the look shows that it has not read yet. */
      unreadSessions?: number
      /** What the other sessions the tab shows leave unlisted. */
      gaps?: SessionGaps
      /** How many of the person's other projects the look lists under the text. A look that lists them shows no hint. */
      listedProjects?: number
    }
  | {
      tab: 'prs'
      /** The host's word for a conversation with the agent, as in "when this session opens or links one". */
      place: string
      /** More than 0 while the look draws a PR block. */
      drawn: number
      isFetchingPrs: boolean
      unreadSessions?: number
      listedProjects?: number
    }
  | { tab: 'overview'; isGoalFieldOpen: boolean }

/** An empty tab's title while some of its sessions are not read yet, in place of one that says the tab is empty. */
export function readingSessionsText(unread: number): string {
  return `Reading ${unread} ${unread === 1 ? 'session' : 'sessions'}…`
}

/** The empty Status tab's text. Its title is the tab's name. */
export const EMPTY_STATUS_TEXT: { title: string; hint: string } = {
  title: screenTabOf('overview').label,
  hint: "What this session's work is for, where each part stands, and what changed. It fills in once the work starts.",
}

/** The hint under an empty PRs tab. */
export function prsEmptyHint(place: string): string {
  return `Your PRs show here when this ${place} opens or links one, or when your branch has one.`
}

/** The subset of `SessionView` that `emptyTab` reads. */
export type EmptyTabView = {
  sync: Pick<SessionView['sync'], 'ledger'>
  lastActions: SessionView['lastActions']
  statusPage: GoalKeysPage
  steps: Pick<SessionView['steps'], 'summary' | 'decided' | 'note' | 'needsYou' | 'notIn' | 'other'>
  prs: Pick<SessionView['prs'], 'gh' | 'refresh'>
}

/** Whether the Status page has nothing to say: no goal, no work, nothing that needs the person, no finished work they lack, and no stop. */
export const isStatusEmpty = ({ statusPage, steps }: Pick<EmptyTabView, 'statusPage' | 'steps'>): boolean =>
  statusPage.isEmpty &&
  steps.summary === null &&
  steps.decided === null &&
  steps.note === null &&
  steps.needsYou === null &&
  steps.notIn === null &&
  steps.other === null

/**
 * The tab's empty state, or null while it has something to draw. Every look draws what this returns with its one empty
 * drawer, in place of the tab's list.
 */
export function emptyTab(view: EmptyTabView, look: EmptyTabLook): EmptyTab | null {
  if (look.tab === 'overview') {
    if (!isStatusEmpty(view)) return null

    return {
      ...EMPTY_STATUS_TEXT,
      under: {
        is: 'set-goal',
        keys: goalKeyPlan(view.statusPage),
        isFieldOpen: look.isGoalFieldOpen,
      },
      titleMark: null,
      titleEnd: '',
    }
  }
  if (look.tab === 'prs') {
    if (look.drawn > 0) return null
    const { refresh } = view.prs
    const { listedProjects, unreadSessions: unread = 0 } = look

    return {
      title:
        unread > 0 ? readingSessionsText(unread) : look.isFetchingPrs ? EMPTY_TITLES.prsFetching : EMPTY_TITLES.prs,
      hint: ghNoticeOf(view.prs.gh)?.text ?? (listedProjects === undefined ? prsEmptyHint(look.place) : null),
      under: refresh ? { is: 'pr-refresh', refresh } : null,
      titleMark: null,
      titleEnd: '',
    }
  }
  if (look.drawn > 0 || look.hasBlocker) return null
  if (look.tab === 'needsYou' && look.hostText) return { ...look.hostText, under: null, titleMark: null, titleEnd: '' }
  const explained =
    look.tab === 'needsYou'
      ? `${look.agent === null ? "Agents'" : `${look.agent}'s`} questions and the tasks only you can do show up here.`
      : look.agent === null
        ? 'Agents flag issues and opportunities they spot beyond your task.'
        : `${look.agent} flags issues and opportunities it spots beyond your task.`
  const hint = look.listedProjects === undefined ? explained : null
  const unread = look.unreadSessions ?? 0
  if (unread > 0)
    return { title: readingSessionsText(unread), hint, under: null, titleMark: { isRunning: true }, titleEnd: '' }
  const title = EMPTY_TITLES[look.tab]
  const unsent = look.tab === 'needsYou' ? (unsentText(view.lastActions) ?? look.gaps?.unsent ?? null) : null
  const ledger = look.gaps?.mayMissRows ? MISSING_ROWS : view.sync.ledger
  const { text, isChecking } = unsent === null ? nothingText(ledger, title) : { text: unsent, isChecking: false }
  const isSaidOfHere = text === EMPTY_TITLES.needsYou && (look.listedProjects ?? 0) > 0

  return {
    title: text,
    hint,
    under: null,
    titleMark: { isRunning: isChecking },
    titleEnd: isSaidOfHere ? TITLE_END : '',
  }
}
