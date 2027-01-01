import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { sessionKeyOf } from '../core/domain/session-tree'
import { sessionSummaryOf } from '../core/remote/summary'
import { emptyTab } from '../core/view/empty-tab'
import { scopedNothingText, sessionGaps, unsentLines } from '../core/view/scoped-nothing'
import { buildScopedView } from '../core/view/scoped-view'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../core/view/timing'
import type { LastAction, Session } from '../types'

const CLEAR = 'Nothing waiting.'
const VIEW = sessionView(emptySession(), 1000, 0)

const held = (text: string, waitsForMessage = true): LastAction => ({
  at: 1,
  action: 'fix',
  kind: 'handoff',
  text,
  delivery: {
    state: 'held',
    message: text,
    until: 9_000,
    by: null,
    ...(waitsForMessage && { waitsForMessage: true as const }),
  },
})
const holding = (...texts: string[]): Session => ({
  ...emptySession(),
  lastActions: Object.fromEntries(texts.map((text, n) => [`f${n}`, held(text)])),
})
const behind = (): Session => {
  const empty = emptySession()
  return { ...empty, presence: { ...empty.presence, ledgerState: 'failed', failedAttempts: 1 } }
}
const keyOf = (name: string) => sessionKeyOf('local', 'here', name)
const summaryOf = (name: string, session: Session, state?: 'ended') => ({
  ...sessionSummaryOf({
    ...{ sessionKey: keyOf(name), sessionId: name, provider: 'local', client: 'claude-code', host: 'here', name },
    ...{ project: null, agent: 'Claude', writtenAt: 1, session },
    view: sessionView(session, 1, SETTLED_MS, NO_HOLDS),
  }),
  ...(state && { state }),
})
const pageOf = (...summaries: ReturnType<typeof summaryOf>[]) => buildScopedView({ summaries, scope: { kind: 'all' } })
const pageWithout = (name: string, ...summaries: ReturnType<typeof summaryOf>[]) =>
  buildScopedView({
    ...{ summaries, scope: { kind: 'all' } },
    degradedSources: [
      {
        ...{ provider: 'local', host: 'here', cause: 'unreachable', why: '', since: 1 },
        ...{ affectedSessionKeys: [keyOf(name)], quietSessionKeys: [keyOf(name)] },
      },
    ],
  })

describe('a page of several sessions with no ask', () => {
  test('says that nothing waits only while no message waits and no session may miss rows', () => {
    const quiet = summaryOf('quiet', emptySession())
    const harbor = summaryOf('harbor', holding('Fix'))
    const pier = summaryOf('pier', holding('Explain', 'Fix'))
    const said = (...summaries: ReturnType<typeof summaryOf>[]) => {
      const page = pageOf(...summaries)
      return [scopedNothingText(page, CLEAR), page.canSayNothingNeeded]
    }

    expect(said(quiet)).toEqual([CLEAR, true])
    expect(said(quiet, harbor)).toEqual(['Not sent until you write in harbor: Fix', false])
    expect(said(pier)).toEqual(['Not sent until you write in pier: 2 messages', false])
    expect(said(harbor, pier)).toEqual(['Not sent until you write in 2 sessions', false])
    expect(said(quiet, summaryOf('stale', behind()))).toEqual(['May be out of date', false])
    expect(said(quiet, summaryOf('gone', holding('Fix'), 'ended'), summaryOf('old', behind(), 'ended'))).toEqual([
      CLEAR,
      true,
    ])
    expect(said(summaryOf('sending', { ...emptySession(), lastActions: { f1: held('Fix', false) } }))).toEqual([
      CLEAR,
      true,
    ])
  })

  test('gives three sessions that hold a message a line each, and counts the rest', () => {
    const names = ['dock', 'harbor', 'lock', 'pier', 'quay']
    const linesOf = (count: number) => {
      const held = names.slice(0, count).map(name => summaryOf(name, holding('Fix')))
      const { named, rest } = unsentLines(pageOf(...held, summaryOf('lead', holding('Explain'))), keyOf('lead'))
      return [...named.map(line => [line.sessionKey, line.text]), rest]
    }
    const lineOf = (name: string) => [keyOf(name), `Not sent until you write in ${name}: Fix`]

    expect(linesOf(0)).toEqual([null])
    expect(linesOf(3)).toEqual([...names.slice(0, 3).map(lineOf), null])
    expect(linesOf(4)).toEqual([...names.slice(0, 3).map(lineOf), 'Not sent until you write in 1 more session'])
    expect(linesOf(5)).toEqual([...names.slice(0, 3).map(lineOf), 'Not sent until you write in 2 more sessions'])
  })

  test('names the message that waits also while another session cannot be read', () => {
    const quiet = summaryOf('quiet', emptySession())
    const harbor = summaryOf('harbor', holding('Fix'))

    expect(scopedNothingText(pageWithout('quiet', quiet, harbor), CLEAR)).toBe(
      'Not sent until you write in harbor: Fix',
    )
    expect(scopedNothingText(pageWithout('quiet', quiet), CLEAR)).toBe(null)
  })

  test('leaves its empty Asks tab naming the message, and a coordinator’s own message to its own page', () => {
    const asks = { tab: 'needsYou', agent: 'Claude', drawn: 0, hasBlocker: false } as const
    const finds = { ...asks, tab: 'findings' } as const
    const page = pageOf(summaryOf('harbor', holding('Fix')), summaryOf('lead', holding('Explain')))
    const gaps = sessionGaps(page, keyOf('lead'))
    const stale = sessionGaps(pageOf(summaryOf('stale', behind())))

    expect(emptyTab(VIEW, { ...asks, gaps })?.title).toBe('Not sent until you write in harbor: Fix')
    expect(emptyTab({ ...VIEW, lastActions: { f1: held('Explain') } }, { ...asks, gaps })?.title).toBe(
      'Not sent until you write: Explain',
    )
    expect(emptyTab(VIEW, { ...finds, gaps })?.title).toBe('Nothing spotted yet')
    expect([asks, finds].map(tab => emptyTab(VIEW, { ...tab, gaps: stale })?.title)).toEqual([
      'May be out of date',
      'May be out of date',
    ])
  })
})
