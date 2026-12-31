import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { sessionKeyOf } from '../core/domain/session-tree'
import { sessionSummaryOf } from '../core/remote/summary'
import { withDialogRow } from '../core/view/dialog-row'
import { SETTLED_MS, TAB_KEPT_MS } from '../core/view/timing'
import { hasWaitingAsk } from '../core/view/ui-controller-tabs'
import { freshUi, type UiState } from '../core/view/ui-controller-types'
import type { LastAction, Session } from '../types'
import { cleanPr, comment, prAsksWorld } from './pr-asks-world'
import {
  FACTS,
  finding,
  kinds,
  LOOK,
  openOn,
  question,
  read,
  replyAction,
  send,
  sessionWith,
  T0,
  viewOf,
  withLastAction,
} from './ui-controller-helpers'

const ASKED = sessionWith({ items: [question('i1')], findings: [finding('f1')] })
const QUIET = sessionWith({ findings: [finding('f1')] })
const LATER = T0 + SETTLED_MS + TAB_KEPT_MS

function closedOn(tab: UiState['tab'], s: Session, at = T0): UiState {
  const start = openOn(s, at - SETTLED_MS, tab)
  return send(start.ui, s, { type: 'closed' }, at).ui
}

function openedAgain(ui: UiState, s: Session, now: number) {
  const opened = send(ui, s, { type: 'opened' }, now)
  return read(opened.ui, s, now)
}

test('opening on another tab moves to Asks while a question waits there', () => {
  const s = sessionWith({ items: [question('i1')], findings: [finding('f1')] })
  const run = openOn(s, T0, 'findings')
  expect(run.ui.tab).toBe('needsYou')
  expect(run.commands).toContainEqual({ kind: 'tab-shown', tab: 'needsYou', startsOver: true })
  expect(run.ui.isOpening).toBe(false)
})

test('opening on an empty Asks tab moves to Finds when a finding is open there', () => {
  const run = openOn(sessionWith({ findings: [finding('f1')] }))
  expect(run.ui.tab).toBe('findings')
  expect(kinds(run.commands)).toContain('tab-shown')
})

test('opening with nothing open anywhere stays on the tab it opened on and sends no move', () => {
  const run = openOn(sessionWith({}), T0, 'findings')
  expect(run.ui.tab).toBe('findings')
  expect(kinds(run.commands)).not.toContain('tab-shown')
})

test('opening with Help shown makes no move', () => {
  const helped = send(freshUi(LOOK, 'findings'), ASKED, { type: 'show-help', isShown: true }, T0)
  const opened = send(helped.ui, ASKED, { type: 'opened' }, T0)
  expect(read(opened.ui, ASKED, T0).ui.tab).toBe('findings')
})

test('opening on Status moves to Asks only while a question waits there', () => {
  const asked = openOn(ASKED, T0, 'overview')
  expect(asked.ui.tab).toBe('needsYou')
  expect(asked.commands).toContainEqual({ kind: 'tab-shown', tab: 'needsYou', startsOver: true })
  expect(openOn(QUIET, T0, 'overview').ui.tab).toBe('overview')
})

test('an inbox left on Status opens on it for a minute, then on Asks once a question waits', () => {
  const left = closedOn('overview', QUIET)
  expect(openedAgain(left, ASKED, T0 + TAB_KEPT_MS - 1).ui.tab).toBe('overview')
  expect(openedAgain(left, ASKED, T0 + TAB_KEPT_MS).ui.tab).toBe('needsYou')
  expect(openedAgain(left, QUIET, T0 + TAB_KEPT_MS).ui.tab).toBe('overview')
})

test('a page hidden for less than a minute keeps its tab, and one hidden longer moves to Asks when a question waits', () => {
  const start = openOn(QUIET, T0, 'findings')
  const hidden = send(start.ui, QUIET, { type: 'visible', isVisible: false }, T0 + 10)
  const whileHidden = read(hidden.ui, ASKED, T0 + 20)
  expect(whileHidden.ui.tab).toBe('findings')
  const shownAt = (now: number) => {
    const shown = send(whileHidden.ui, ASKED, { type: 'visible', isVisible: true }, now)
    return read(shown.ui, ASKED, now).ui
  }
  expect(shownAt(T0 + 9 + TAB_KEPT_MS).tab).toBe('findings')
  const back = shownAt(T0 + 10 + TAB_KEPT_MS)
  expect(back.tab).toBe('needsYou')
  expect(back.shownSince).toBe(T0 + 10 + TAB_KEPT_MS)
  expect(back.rowsSeen.needsYou).toEqual(['i1'])
  expect(back.opensOnAsks).toBe(false)
})

test('a page that comes back into view with a question it already holds draws no other tab first', () => {
  const start = openOn(QUIET, T0, 'overview')
  const hidden = send(start.ui, QUIET, { type: 'visible', isVisible: false }, T0)
  const held = read(hidden.ui, ASKED, T0 + 20)
  expect(send(held.ui, ASKED, { type: 'visible', isVisible: true }, LATER).ui.tab).toBe('needsYou')
})

test('a question that arrives while Status is on screen moves nothing, however long the person stays', () => {
  const start = openOn(QUIET, T0, 'overview')
  const arrived = read(start.ui, ASKED, LATER)
  expect(arrived.ui.tab).toBe('overview')
  expect(send(arrived.ui, ASKED, { type: 'visible', isVisible: true }, LATER + TAB_KEPT_MS).ui.tab).toBe('overview')
})

test('a question the person answered does not wait, unless the answer failed or they only asked about it, on its page and in its summary', () => {
  const opensOn = (last: LastAction) => {
    const session = withLastAction(ASKED, 'i1', last)
    const { tab } = openedAgain(closedOn('overview', QUIET), session, LATER).ui
    const { asks } = sessionSummaryOf({
      ...{ sessionKey: sessionKeyOf('local', 'local', 's'), sessionId: 's', provider: 'local', client: 'claude-code' },
      ...{ host: 'local', name: 's', project: null, agent: 'Claude', writtenAt: LATER, session },
      view: viewOf(session, freshUi(LOOK), LATER),
    })
    expect(asks.map(a => a.isWithAgent === true)).toEqual([tab !== 'needsYou'])
    return tab
  }
  const message = 'Yes'
  expect(opensOn(replyAction('Yes', LATER - 1, { state: 'queued', message }))).toBe('overview')
  expect(opensOn(replyAction('Yes', LATER - 1, { state: 'arrived' }))).toBe('overview')
  expect(opensOn(replyAction('Yes', LATER - 1, { state: 'failed', reason: 'The agent left.' }))).toBe('needsYou')
  const explain = { ...replyAction('', LATER - 1, { state: 'arrived' }), action: 'explain' }
  expect(opensOn(explain)).toBe('needsYou')
  expect(opensOn({ ...explain, turnsStarted: ASKED.presence.turnsStarted })).toBe('needsYou')
})

test('the agent’s own dialog does not count as a row that waits in Asks', () => {
  const dialog = { kind: 'permission' as const, text: 'Claude to edit README.md' }
  const withDialog = (s: Session) => withDialogRow(viewOf(s, freshUi(LOOK), T0), dialog, 'Claude Code')
  expect(withDialog(QUIET).needsYou.questions).toHaveLength(1)
  expect([hasWaitingAsk(withDialog(QUIET)), hasWaitingAsk(withDialog(ASKED))]).toEqual([false, true])
})

test('a pull request that needs the person waits as a question does, until the agent has all of it', async () => {
  const w = prAsksWorld({ made: ['acme/app#12'] })
  w.turn()
  w.fetch([cleanPr(12, { threads: [comment('t1')] })])
  expect(w.rows()).toHaveLength(1)
  const opensOn = () => {
    const left = closedOn('overview', w.read(), w.now() - TAB_KEPT_MS)
    return openedAgain(left, w.read(), w.now()).ui.tab
  }
  expect(opensOn()).toBe('needsYou')
  await w.press({ action: 'pr-address-all', ref: 'acme/app#12' })
  await w.sent()
  expect(opensOn()).toBe('overview')
})

test('a page whose other sessions are still being read waits for them before it settles its tab', () => {
  const opened = send(freshUi(LOOK, 'overview'), QUIET, { type: 'opened' }, T0)
  const readWith = (ui: UiState, runAsks: 'unread' | 'waiting' | 'none') =>
    send(ui, QUIET, { type: 'read', host: { ...FACTS, keepsTab: true, runAsks } }, T0).ui
  const unread = readWith(opened.ui, 'unread')
  expect([unread.tab, unread.opensOnAsks]).toEqual(['overview', true])
  expect(readWith(unread, 'waiting').tab).toBe('needsYou')
  const none = readWith(unread, 'none')
  expect([none.tab, none.opensOnAsks]).toEqual(['overview', false])
})
