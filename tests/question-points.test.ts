import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { EMPTY } from '../core/domain/ledger'
import { carryText } from '../core/domain/inbox-text'
import { applyUpdate } from '../core/domain/ledger-update'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { messages } from '../core/domain/press-messages'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { recordClose, toolAnswer } from '../core/runtime/tools'
import type { DelegateSession } from '../core/remote/hc-terminals'
import type { Item, LastAction, Ledger, Point, PointAnswer, PointSpot, ToolFields } from '../types'

const WITH_POINTS: ToolFields = { ...TOOL_FIELDS, record: [...new Set([...TOOL_FIELDS.record, 'points'])] }
const WITHOUT_POINTS: ToolFields = { ...TOOL_FIELDS, record: TOOL_FIELDS.record.filter(f => f !== 'points') }
const START: Ledger = { ...EMPTY, turn: 1 }

const record = (
  ledger: Ledger,
  input: Record<string, unknown>,
  fields = WITH_POINTS,
  turnStartedAt: number | null = null,
  lastActions: Record<string, LastAction> = {},
  delegate: DelegateSession | null = null,
) =>
  toolAnswer(
    CLAUDE_CODE,
    ledger,
    { views: {}, branchRef: null },
    'record',
    input,
    1000,
    { lastActions, turnStartedAt },
    fields,
    delegate,
    [],
  )

const rules = {
  kind: 'question',
  ask: 'Approve the three scrolling rules?',
  context: 'The list jumps while you read it',
  points: [
    '1. Page keeps its place\nIt never moves by itself.',
    'Header stays',
    'Tabs remember\nEach keeps its scroll.',
  ],
}

const NO_UPDATE = { closed: [], updated: [], helped: [], added: [], todos: [], asked: [] }

function firstItem(ledger: Ledger): Item {
  const [item] = ledger.items
  if (!item) throw new Error('the ledger has no item')

  return item
}

function answerTo(item: Item, name: string, comment: string | null): PointAnswer {
  const point = item.points?.find(p => p.name === name)
  if (!point) throw new Error(`the question has no point named ${name}`)

  return { comment, on: { text: point.text, ...(point.preview ? { preview: point.preview } : {}) } }
}

function withSent(ledger: Ledger, answers: Record<string, PointAnswer>): Ledger {
  const sent = (p: Point): Point => {
    const answer = answers[p.name]
    return answer ? { ...p, answer: { ...answer, at: 1 } } : p
  }

  return { ...ledger, items: ledger.items.map(i => (i.points ? { ...i, points: i.points.map(sent) } : i)) }
}

describe('a question with points', () => {
  test('is recorded with no options, each point named by its first line and shown by its own preview', () => {
    const { ledger, result } = record(START, { ...rules, previews: ['/tmp/place.png', '', 'https://example.com/tabs'] })
    expect(firstItem(ledger)).toMatchObject({
      options: [],
      rec: null,
      points: [
        { name: 'Page keeps its place', text: 'It never moves by itself.', preview: '/tmp/place.png' },
        { name: 'Header stays', text: '' },
        { name: 'Tabs remember', text: 'Each keeps its scroll.', preview: 'https://example.com/tabs' },
      ],
    })
    expect(result).toStartWith('Recorded.')
    expect(result).not.toContain('record it again')
  })

  test('is refused with every problem named, and with choices beside its points', () => {
    const wrong = record(START, {
      ...rules,
      points: ['Header stays', '2) header stays', '', `${'n'.repeat(61)}\n${'t'.repeat(601)}`],
      rec: 'Header stays',
    })
    expect(wrong.ledger).toBe(START)
    for (const part of [
      'points 1 and 2 are both named',
      'item 3 of points has no text',
      'the first line of item 4 of points has 61 characters',
      'item 4 of points has 601 characters after its first line',
      'a question with points takes no rec',
    ])
      expect(wrong.result).toContain(part)
    expect(record(START, { ...rules, options: ['Yes', 'No'] }).result).toContain('takes no options')
    expect(record(START, { ...rules, points: ['Only one'] }).result).toContain('points has 1')
  })

  test('gives the agent each point with the answer it got, for after its context is compacted', () => {
    const { ledger } = record(START, rules)
    const item = firstItem(ledger)
    const answers = {
      'Page keeps its place': answerTo(item, 'Page keeps its place', null),
      'Header stays': answerTo(item, 'Header stays', 'Only on\na phone'),
    }
    expect(carryText(withSent(ledger, answers), 'T')).toContain(
      'points: 1 Page keeps its place (OK) / 2 Header stays (comment: Only on a phone) / 3 Tabs remember (not answered)',
    )
  })

  test('is not recorded for an agent whose record tool has no points', () => {
    const { ledger, result } = record(START, rules, WITHOUT_POINTS)
    expect(ledger).toBe(START)
    expect(result).toContain('a question needs at least one option')
  })

  test('takes the place of options in a record by id, and gives way to them', () => {
    const asked = record(START, {
      kind: 'question',
      ask: rules.ask,
      options: ['Yes', 'No'],
      rec: 'Yes',
      why: 'it is calm',
    })
    const pointed = record(asked.ledger, { id: 'i1', points: rules.points })
    expect(firstItem(pointed.ledger)).toMatchObject({ options: [], rec: null })
    expect(firstItem(pointed.ledger).points).toHaveLength(3)
    expect(record(pointed.ledger, { id: 'i1', rec: 'Yes' }).result).toContain('takes no rec')

    const optioned = record(pointed.ledger, { id: 'i1', options: ['All', 'None'] })
    expect(firstItem(optioned.ledger).options).toEqual(['All', 'None'])
    expect(firstItem(optioned.ledger).points).toBeUndefined()
  })

  test('keeps the answers sent on the points a new record still has, by id or by the same ask', () => {
    const { ledger } = record(START, rules)
    const item = firstItem(ledger)
    const sent = withSent(ledger, {
      'Page keeps its place': answerTo(item, 'Page keeps its place', null),
      'Header stays': answerTo(item, 'Header stays', 'Only on a phone'),
    })
    const points = ['Tabs remember\nEach keeps its scroll.', 'Page keeps its place\nIt never moves by itself.']
    for (const target of [{ id: 'i1' }, { kind: 'question', ask: rules.ask }]) {
      const changed = firstItem(record(sent, { ...target, points }).ledger)
      expect(changed.points?.map(p => [p.name, p.answer?.comment])).toEqual([
        ['Tabs remember', undefined],
        ['Page keeps its place', null],
      ])
    }
  })

  test('keeps the text and the answer of a point a record by id names alone, and takes a new text', () => {
    const { ledger } = record(START, rules)
    const item = firstItem(ledger)
    const sent = withSent(ledger, { 'Page keeps its place': answerTo(item, 'Page keeps its place', null) })
    const named = firstItem(
      record(sent, { id: 'i1', points: ['Page keeps its place', 'Tabs remember\nFor an hour.'] }).ledger,
    )
    expect(named.points?.map(p => [p.text, p.answer?.on.text])).toEqual([
      ['It never moves by itself.', 'It never moves by itself.'],
      ['For an hour.', undefined],
    ])
  })

  test('opens again when the agent closed it this turn and then gives the points left by id, and not later', () => {
    const { ledger } = record(START, rules)
    const sent = withSent(ledger, { 'Header stays': answerTo(firstItem(ledger), 'Header stays', null) })
    const points = ['Page keeps its place', 'Tabs remember']
    for (const close of [{ answer: 'OK to the header' }, { reason: 'the header is settled' }]) {
      const inTurn = { lastActions: {}, turnStartedAt: 900 }
      const closed = recordClose(CLAUDE_CODE, sent, { id: 'i1', ...close }, 950, inTurn).ledger
      expect(closed.items).toEqual([])
      const left = record(closed, { id: 'i1', points }, WITH_POINTS, 900)
      expect(firstItem(left.ledger).points?.map(p => [p.name, p.text])).toEqual([
        ['Page keeps its place', 'It never moves by itself.'],
        ['Tabs remember', 'Each keeps its scroll.'],
      ])
      expect(left.ledger.closed).toEqual([])
      expect(left.result).toStartWith(
        'Reopened. The user sees it in the /inbox pane again. This record changed its points.',
      )
      expect(record(closed, { id: 'i1', points }, WITH_POINTS, 990).ledger).toBe(closed)
      for (const refused of [{ context: 'Still jumps' }, { points: [] }, { points: ['Tabs remember'] }])
        expect(record(closed, { id: 'i1', ...refused }, WITH_POINTS, 900).ledger).toBe(closed)
      const said = { action: 'type', kind: 'talk', at: 960, text: 'All fine, build it' } as const
      expect(record(closed, { id: 'i1', points }, WITH_POINTS, 900, { i1: said }).ledger).toBe(closed)
      expect(record(closed, { id: 'i1', points }, WITH_POINTS, 900, {}, { parent: 't1' }).ledger).toBe(closed)
    }
  })

  test('keeps its points and their previews from a record of the same ask that gives options', () => {
    const { ledger } = record(START, { ...rules, previews: ['/tmp/a.png', '', '/tmp/c.png'] })
    const again = record(ledger, {
      ...rules,
      points: [],
      options: ['Yes', 'No'],
      previews: ['/tmp/y.png', '/tmp/n.png'],
    })
    expect(firstItem(again.ledger).points).toEqual(firstItem(ledger).points)
    expect(again.result).toContain('It kept its own points. To replace them, record it again with id i1.')
    expect(again.result).not.toContain('gave it your points')
  })

  test('is another question than one with other points, and comes back with points after it was put off', () => {
    const ask = 'Approve the scrolling rules?'
    const first = record(START, { kind: 'question', ask, points: rules.points })
    const other = { ...rules, ask: 'Approve the scrolling rules for tablets?', points: ['Swipe back', 'Two columns'] }
    expect(record(first.ledger, other).ledger.items.map(i => i.ask)).toEqual([ask, other.ask])

    const asked = record(START, { kind: 'question', ask, options: ['Yes', 'No'] }).ledger
    const putOff = applyUpdate(
      asked,
      { ...NO_UPDATE, closed: [{ id: 'i1', outcome: 'later, once the rules are written' }] },
      3000,
      2,
      2000,
    )
    expect(putOff.items).toEqual([])
    expect(record({ ...putOff, turn: 3 }, { ...rules, ask }).result).toStartWith('Recorded.')
  })

  test('does not take the place of a dialog question or a task, and the answer says so', () => {
    const asked = record(START, { kind: 'question', ask: rules.ask, options: ['Yes', 'No'] }).ledger
    const inDialog = {
      ...asked,
      items: asked.items.map(i => ({ ...i, dialog: { callId: 'c1', index: 0, question: rules.ask } })),
    }
    expect(record(inDialog, rules).result).toContain('did not take your points, since it copies a question')
    const byId = record(inDialog, { id: 'i1', points: rules.points })
    expect(byId.result).toStartWith('Not recorded: i1 copies a question in your open dialog')
    expect(byId.ledger).toBe(inDialog)
  })

  test('keeps its points when the inbox model gives it options', () => {
    const { ledger } = record(START, rules)
    const update = { ...NO_UPDATE, updated: [{ id: 'i1', ask: null, options: ['Yes', 'No'], rec: 'Yes' }] }
    expect(firstItem(applyUpdate(ledger, update, 3000, 2, 2000))).toMatchObject({ options: [], rec: null })
  })

  test('is closed by the inbox model only once every point has an answer', () => {
    const { ledger } = record(START, rules)
    const item = firstItem(ledger)
    const answers = (names: string[]) => Object.fromEntries(names.map(n => [n, answerTo(item, n, 'Fine')]))
    const update = { ...NO_UPDATE, closed: [{ id: 'i1', outcome: 'Fine on the header' }] }
    const openAfter = (names: string[]) =>
      applyUpdate(withSent(ledger, answers(names)), update, 3000, 2, 2000).items.length
    expect(openAfter(['Header stays'])).toBe(1)
    expect(openAfter(['Header stays', 'Page keeps its place', 'Tabs remember'])).toBe(0)
  })
})

describe('the message that answers points', () => {
  const { ledger } = record(START, rules)
  const item = firstItem(ledger)
  const ok = (name: string) => ({ [name]: answerTo(item, name, null) })
  const comment = (name: string, text: string) => ({ [name]: answerTo(item, name, text) })

  test('names each point by its answer, and those without one', () => {
    expect(
      messages.points(item, { ...ok('Page keeps its place'), ...comment('Tabs remember', 'Not after a day.\nOK: 2') }),
    ).toBe(
      [
        'Re "Approve the three scrolling rules?":',
        'OK: 1 Page keeps its place.',
        'Comment on 3 Tabs remember: Not after a day.',
        '  OK: 2',
        'Not answered: 2 Header stays.',
      ].join('\n'),
    )
  })

  test('gives the place on the picture that a comment is about', () => {
    const [first, ...rest] = item.points ?? []
    if (!first) throw new Error('the question has no points')
    const shown = { ...item, points: [{ ...first, preview: '/p/now.png', beforePreview: '/p/was.png' }, ...rest] }
    const pinned = (spot: PointSpot) =>
      messages.points(shown, {
        [first.name]: { comment: 'Bigger', on: { text: first.text, preview: '/p/now.png' }, spot },
      })

    expect(pinned({ x: 0.784, y: 0.3 })).toContain(
      'Comment on 1 Page keeps its place, about the place 78% from the left and 30% from the top of its picture (/p/now.png): Bigger',
    )
    expect(pinned({ x: 0, y: 1, isOnBefore: true })).toContain(
      ', about the place 0% from the left and 100% from the top of its earlier picture (/p/was.png): Bigger',
    )
  })

  test('says all are OK once the last ones join those sent before, and not while a comment stands', () => {
    const last = { ...ok('Header stays'), ...ok('Tabs remember') }
    const sentOk = firstItem(withSent(ledger, ok('Page keeps its place')))
    expect(messages.points(sentOk, last)).toEndWith('OK: all 3.')
    const sentComment = firstItem(withSent(ledger, comment('Page keeps its place', 'Except on a phone')))
    expect(messages.points(sentComment, last)).toEndWith('OK: 2 Header stays, 3 Tabs remember.')
  })

  test('counts no OK given to other words, and still sends a comment on a changed or removed point', () => {
    const changed = firstItem(
      record(ledger, {
        id: 'i1',
        points: ['Page keeps its place\nIt moves on a new row.', 'Tabs remember\nFor an hour.'],
      }).ledger,
    )
    expect(
      messages.points(changed, {
        ...ok('Page keeps its place'),
        ...comment('Tabs remember', 'Good'),
        ...comment('Header stays', 'Keep this one'),
      }),
    ).toBe(
      [
        'Re "Approve the three scrolling rules?":',
        'Comment on 2 Tabs remember, from before you changed it: Good',
        'Comment on "Header stays", which you removed: Keep this one',
        'Not answered: 1 Page keeps its place. You changed 1 after my OK.',
      ].join('\n'),
    )
  })

  test('leaves a point answered while its sent OK is current, and lists every point changed after an OK', () => {
    const older = { comment: null, on: { text: 'Older words' } }
    const all = { 'Page keeps its place': older, 'Header stays': older, 'Tabs remember': older }
    const sentOk = firstItem(withSent(ledger, ok('Page keeps its place')))
    expect(messages.points(sentOk, all)).toEndWith(
      'Not answered: 2 Header stays, 3 Tabs remember. You changed 2 and 3 after my OK.',
    )
    expect(messages.points(item, all)).toEndWith('You changed 1, 2 and 3 after my OK.')
  })
})
