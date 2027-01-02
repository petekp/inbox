import './gpui-stand-in'
import { expect, test } from 'bun:test'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { RESUMING_REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { NO_HOLDS } from '../../core/view/timing'
import type { Session } from '../../types'
import { contractSessions } from '../../tests/view-contract-sessions'
import { drawnGaps, missingTexts, rowTexts } from '../../tests/view-contract'
import { openStepsFoldIds, stepsTexts } from '../../tests/view-contract-steps'
import type { Expected } from '../../tests/view-contract'
import { columnOf } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import { AGENT, NOW, lookPresses, uiOn } from './fixtures'
import type { LookUi } from '../src/draw'
import { reasonsId } from '../src/control-lines'
import type { Followed } from '../src/follow'

const { layoutAtRest } = await import('./frames')
const { readSession } = await import('../../core/remote/herdr-read')
const { screenOf } = await import('../src/screen')
const { bannerEl } = await import('../src/paint-chrome')
const { EDGE } = await import('../src/paint-theme')

const DAY = 86_400_000
const THEME = new Proxy({}, { get: () => '#808080' }) as never
const FOLLOWED: Followed = {
  is: 'session',
  terminal: 't1',
  sessionId: 's1',
  machine: null,
  appHome: null,
  agent: 'Claude',
}
const HOLDS = { ...NO_HOLDS, shownSince: NOW - DAY }

const isWordOfPieces = (n: Painted) =>
  n.style.isBaseline === true && n.kids.length > 0 && n.kids.every(k => k.kids.length === 0)

const textsOf = (n: Painted): string[] =>
  isWordOfPieces(n) ? [n.kids.map(k => k.text ?? '').join('')] : [n.text ?? '', ...n.kids.flatMap(textsOf)]

function drawn(session: Session, ui: LookUi) {
  const envelope = herdrEnvelope(
    {
      host: 'claude-code',
      agent: AGENT,
      sessionId: 's1',
      terminal: 't1',
      writtenAt: NOW,
      remoteActions: RESUMING_REMOTE_ACTIONS,
    },
    session,
  )
  const read = readSession(JSON.stringify(envelope))
  const screen = screenOf(FOLLOWED, read, ui, lookPresses(read, HOLDS))
  if (screen.is !== 'inbox') throw new Error(`the look drew no inbox: ${JSON.stringify(screen)}`)
  const anyNode = [...layoutAtRest(screen.blocks).placed.keys()][0]!
  let list: Painted = anyNode
  while (list.parent) list = list.parent
  const banners = columnOf(
    screen.banners.map(b => bannerEl(b, { t: THEME, edge: EDGE })),
    '20px',
  )
  const text = [list, banners].flatMap(textsOf).join(' ')

  return { view: screen.view, text }
}

const failures = (expected: Expected[], text: string) => ({
  missing: missingTexts('herdr', expected, text),
  gapsDrawn: drawnGaps('herdr', expected, text),
})

for (const { name, session } of contractSessions(NOW, AGENT)) {
  test(`the Herdr look draws every field of each open row: ${name}`, () => {
    const { view } = drawn(session, uiOn('needsYou'))
    const tabs = [
      ['needsYou', [...view.needsYou.questions, ...view.needsYou.tasks]],
      ['findings', view.findings.rows],
    ] as const
    for (const [tab, rows] of tabs)
      for (const row of rows) {
        const { text } = drawn(session, uiOn(tab, { selected: row.id, optionsShown: [row.id, reasonsId(row.id)] }))
        expect({ row: row.id, ...failures(rowTexts(row, { look: 'herdr', now: NOW }), text) }).toEqual({
          row: row.id,
          missing: [],
          gapsDrawn: [],
        })
      }
  })

  test(`the Herdr look draws every field of the Status page with its folds open: ${name}`, () => {
    const page = drawn(session, uiOn('overview')).view.steps
    const open = openStepsFoldIds(page)
    const { text } = drawn(session, uiOn('overview', { statusUnfolded: open }))
    const expected = stepsTexts(page, { look: 'herdr', now: NOW }, id => open.includes(id))
    expect(failures(expected, text)).toEqual({ missing: [], gapsDrawn: [] })
  })
}
