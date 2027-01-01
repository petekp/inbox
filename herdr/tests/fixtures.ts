import type { PressKind, Session } from '../../types'
import { demoSession } from '../../core/view/demo'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { REMOTE_ACTIONS, RESUMING_REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import type { Holds } from '../../core/view/timing'
import type { ShownTab } from '../../core/view/tabs'
import { applyPrPress } from '../../core/view/pr-tab'
import { tabBlocks } from '../src/draw'
import type { LookScreen, LookUi } from '../src/draw'
import type { Effect } from '../../core/view/press-reducer'
import type { Block } from '../src/blocks'
import type { HeldRead } from '../src/reads'
import { readView } from '../src/screen'
import { drawOuts } from '../src/out'
import { CommandCopies } from '../src/draw-press-reading'
import { unshownPressFeedback } from '../../core/view/unshown-press'

export const NOW = Date.UTC(2026, 10, 10, 12)
export const AGENT = 'Claude'

export const demoEnvelopeText = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    ...herdrEnvelope(
      {
        ...{ host: 'claude-code', agent: AGENT, sessionId: 's1', terminal: 't1', writtenAt: NOW },
        remoteActions: RESUMING_REMOTE_ACTIONS,
      },
      demoSession(NOW, AGENT),
    ),
    ...overrides,
  })

function readSample(): Session {
  const s = demoSession(NOW, AGENT)
  const views = Object.fromEntries(Object.entries(s.prViews.views).map(([ref, v]) => [ref, { ...v, fetchedAt: NOW }]))

  return { ...s, prViews: { ...s.prViews, views } }
}

export function demoScreen(sample = readSample()): LookScreen {
  const holds = { replies: {}, discarded: {}, shownSince: NOW, listInput: null }
  const view = sessionView(sample, NOW, SETTLED_MS, holds)

  return {
    view,
    agent: AGENT,
    now: NOW,
    shownSince: NOW,
    isGhMissing: false,
    isFetchingPrs: false,
    isSendHeld: false,
    stop: null,
    canContinue: true,
    canChangeChoices: true,
    remoteActions: REMOTE_ACTIONS,
    prPresses: { outs: [], lines: {} },
    signIn: null,
    hooksTrust: null,
    pressNote: null,
    pressReading: null,
    session: sample,
    under: null,
  }
}

export const lookPresses = (read: HeldRead | null, holds: Holds = { ...NO_HOLDS, shownSince: NOW }, now = NOW) => ({
  now,
  view: read?.is === 'read' ? readView(read, now, holds, {}, null) : null,
  shownSince: holds.shownSince,
  queue: { outs: [], shown: [], lines: {}, copies: new CommandCopies() },
})

export const uiOn = (tab: ShownTab, changes: Partial<LookUi> = {}): LookUi => ({
  tab,
  selected: null,
  optionsShown: [],
  statusUnfolded: [],
  typing: null,
  holds: NO_HOLDS,
  drafts: {},
  ...changes,
})

export function finishedScreen(states: Record<string, 'MERGED' | 'CLOSED'>): LookScreen {
  const s = readSample()
  const views = Object.fromEntries(
    Object.entries(s.prViews.views).map(([ref, v]) => [ref, states[ref] ? { ...v, state: states[ref] } : v]),
  )
  const holds = { replies: {}, discarded: {}, shownSince: NOW, listInput: null }

  return { ...demoScreen(), view: sessionView({ ...s, prViews: { ...s.prViews, views } }, NOW, SETTLED_MS, holds) }
}

export function dismissedPr(ref: string, at = NOW - 500, undoOut: string[] = [], s = readSample()) {
  const r = applyPrPress(
    s.ledger,
    s.prViews,
    s.lastActions,
    { action: 'pr-dismiss', ref },
    { now: at, turnsStarted: 0, holdMs: SETTLED_MS },
  )
  if ('stale' in r) throw new Error('the Dismiss was stale')
  const listInput = at < NOW - SETTLED_MS ? { since: at, last: NOW - 100 } : null
  const shownSince = Math.min(NOW - 1000, at - 500)
  const holds = { replies: {}, discarded: {}, shownSince, listInput, undoOut }
  const view = sessionView(
    { ...s, ledger: r.ledger, lastActions: { ...s.lastActions, ...r.lasts } },
    NOW,
    SETTLED_MS,
    holds,
  )
  return { view, blocks: tabBlocks({ ...demoScreen(s), view, shownSince }, uiOn('prs')) }
}

export function dismissedSession(id: string, at: number, s: Session = demoSession(NOW, AGENT)) {
  const item = s.ledger.items.find(i => i.id === id)!
  const dismissed = {
    ...s.ledger.closed[0]!,
    id,
    ask: item.ask,
    at,
    how: 'dismissed' as const,
    outcome: 'dismissed',
    item,
  }
  const ledger = { ...s.ledger, items: s.ledger.items.filter(i => i !== item), closed: [...s.ledger.closed, dismissed] }

  return { ...s, ledger }
}

export function withDismissedAsk(id: string, at: number, s?: Session) {
  const holds = { replies: {}, discarded: {}, shownSince: NOW - 1000, listInput: null }
  return {
    ...demoScreen(),
    view: sessionView(dismissedSession(id, at, s), NOW, SETTLED_MS, holds),
    shownSince: NOW - 1000,
  }
}

export function withQuestion(
  id: string,
  fields: Partial<Session['ledger']['items'][number]>,
  s: Session = readSample(),
): Session {
  return { ...s, ledger: { ...s.ledger, items: s.ledger.items.map(i => (i.id === id ? { ...i, ...fields } : i)) } }
}

export const sentOut = (
  rowId: string,
  action: string,
  label: string,
  kind: PressKind,
  effects: readonly Effect[] = [],
) => ({
  pressId: 'p5',
  sender: 'session' as const,
  uiPressId: 5,
  rowId,
  path: '/x',
  action,
  kind,
  label,
  pending: unshownPressFeedback(kind, effects, NOW),
  result: null,
  machine: null,
  before: '',
  isStarted: true,
  isWritten: true,
  expiresAt: Infinity,
  waitingSince: NOW,
  opensUntil: null,
  isTaken: false,
  shown: null,
  behind: null,
})

export const outOn = (open: Block[], ...press: Parameters<typeof sentOut>): Block[] =>
  drawOuts(open, [sentOut(...press)], {})

export const ALL = ['d11', 'd12', 'd13', 'd15']

export function asks(
  keep: string[],
  selected: string | null = null,
  added: { from: string; id: string } | null = null,
  collapsed: string[] = [],
): Block[] {
  const screen = demoScreen()
  const view = screen.view
  const questions = view.needsYou.questions.filter(r => keep.includes(r.id))
  const from = view.needsYou.questions.find(r => r.id === added?.from)
  if (added && from) questions.unshift({ ...from, id: added.id })

  return tabBlocks(
    { ...screen, view: { ...view, collapsed, needsYou: { ...view.needsYou, questions } } },
    uiOn('needsYou', { selected }),
  )
}
