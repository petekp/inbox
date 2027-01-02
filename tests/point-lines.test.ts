import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { pointsText } from '../core/domain/inbox-text'
import { sessionSummaryOf } from '../core/remote/summary'
import { allRows } from '../core/view/rows'
import { freshUi } from '../core/view/ui-controller-types'
import type { Point, Session } from '../types'
import { asked, deliveredAs, point, S, sent, twoAnswered } from './points-page-helpers'
import { LOOK, sessionWith, T0, viewOf } from './ui-controller-helpers'

const viewed = (s: Session) => viewOf(s, freshUi(LOOK), T0 + 50)

function linesOf(s: Session): string[] {
  const lines = allRows(viewed(s)).find(r => r.id === 'i1')?.pointLines
  if (!lines) throw new Error('the row lists no points')

  return lines.split('\n')
}

const LINK = 'https://example.com/rule'

const answered = (n: number, comment: string | null, on: string): Point => ({
  ...point(n),
  answer: { comment, on: { text: on }, at: T0 },
})

test('an open question lists its points under the numbers the agent reads, and says which have a picture and which are answered or changed', () => {
  const points = [
    point(2),
    answered(3, null, 'Text 3'),
    answered(5, 'Wider', 'Text 5'),
    answered(6, null, 'Older words'),
    { name: 'Rule 7', text: 'First line.\n\nSecond line.' },
    { ...point(8), preview: '/work/rule.png' },
    { ...point(9), preview: LINK, answer: { comment: null, on: { text: 'Text 9', preview: LINK }, at: T0 } },
    { ...point(10), noPicture: 'the file is missing' },
  ]
  const lines = linesOf(sessionWith({ items: [asked(points)] }))

  expect(lines).toEqual([
    '1. Rule 2: Text 2',
    '2. Rule 3 (OK): Text 3',
    '3. Rule 5 (commented): Text 5',
    '4. Rule 6 (changed): Text 6',
    '5. Rule 7: First line. Second line.',
    '6. Rule 8 (picture): Text 8',
    '7. Rule 9 (link, OK): Text 9',
    '8. Rule 10: Text 10 (No picture: the file is missing)',
  ])
  const agentReads = pointsText(points).replace('points: ', '').split(' / ')
  expect(agentReads.map(p => p.replace(/ \(.*/, ''))).toEqual(
    lines.map(l => l.replace(/^(\d+)\. (Rule \d+).*/, '$1 $2')),
  )
})

test('an answer whose message was lost is not listed as given', () => {
  const { held } = sent(twoAnswered(), 'send')
  expect(linesOf(deliveredAs(held, 'queued'))[0]).toBe('1. Rule 1 (OK): Text 1')
  expect(linesOf(deliveredAs(held, 'unconfirmed'))[0]).toBe('1. Rule 1: Text 1')
})

test('a session’s summary carries the whole lines, and a question with options has none', () => {
  const text = 'Long words. '.repeat(40).trim()
  const s = sessionWith({ items: [asked([{ name: 'Rule 1', text }, point(2)]), ...S.ledger.items.slice(1)] })
  const summary = sessionSummaryOf({
    ...{ sessionKey: 'herdr:local:s1', sessionId: 's1', provider: 'herdr', client: 'claude-code' },
    ...{ host: 'local', name: 'Builds', project: '/repo/app', agent: 'Claude', writtenAt: T0 },
    ...{ session: s, view: viewed(s) },
  })

  expect(summary.asks.map(a => a.pointLines)).toEqual([`1. Rule 1: ${text}\n2. Rule 2: Text 2`, undefined])
})
