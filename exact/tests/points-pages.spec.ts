import { expect, test } from 'bun:test'
import { pressFile } from '../../core/remote/herdr-press-file'
import { emptySession } from '../../core/view/session-files'
import type { Item, Point, PointAnswer, Session } from '../../types'
import type { Args, Result } from '../app.contract'
import { keepPointFiles, pointFileName } from '../bridge/point-pictures'
import { applyPressText } from '../bridge/press-request'
import { pointsSourceOf, withNames } from '../points-source'
import { movePoints } from '../tools/points-rules'
import { VIEW_REQUEST_BYTES } from '../view-limits'

type Move = Args<'movePoints'>[1]
type Moved = Result<'movePoints'>

const NOW = 1_800_000_000_000
const KEY = 'a'.repeat(64)
let sessions = 0
const nameOf = (path: string) => pointFileName(KEY, path)
const pointsOf = (count: number): Point[] =>
  Array.from({ length: count }, (_, i) => ({
    name: `Rule ${i + 1}`,
    text: `Words ${i + 1}`,
    preview: `/work/${i}.png`,
  }))

function sessionWith(points: Point[], change: Partial<Item> = {}): Session {
  const base = emptySession()
  const item: Item = {
    ...{ id: 'q1', kind: 'question', label: null, ask: 'Approve the rules?', options: [], rec: null, helps: [] },
    ...{ turn: 1, at: NOW - 60_000, from: 'record', points },
    ...change,
  }

  return { ...base, ledger: { ...base.ledger, items: [item] } }
}

function pageOf(session: Session) {
  let now = NOW
  let current = session
  let version = 0
  sessions += 1
  const own = `s${sessions}`
  const move = (type: string, change: Partial<Move> = {}): Moved => {
    const source = pointsSourceOf(current, null, ['q1'])
    if (source === null) throw new Error('The session has no points.')
    now += 50
    const sent = { session: own, version: String(version), source: JSON.stringify(withNames(source, nameOf)) }
    const all = { type, session: own, id: 'q1', name: '', text: '', isOn: false, pressId: 0, ...change }

    return movePoints([[sent], all, now])
  }
  const publish = (next: Session) => {
    current = next
    version += 1
  }

  move('restore')

  return { move, publish }
}

const okEach = (move: ReturnType<typeof pageOf>['move'], first: Moved) =>
  first.page.points.reduce((at, _) => {
    const name = at.page.points[at.page.at]?.name ?? ''

    return move('point-ok', { name })
  }, first)

test('seven quick OKs each mark the point on screen, and Send carries all seven to their files', () => {
  const { move } = pageOf(sessionWith(pointsOf(7)))
  const done = okEach(move, move('open-points'))
  expect(done.page.points.map(p => p.mark)).toEqual(Array(7).fill('ok'))

  const sent = move('send')
  expect(sent.page.id).toBe('')
  expect(sent.rows[0]?.sending).toBe('Sending: All good')
  const [press] = sent.presses
  if (!press) throw new Error('Send made no press.')
  keepPointFiles(new Map([[KEY, '/work/0.png']]), {
    binding: { source: 'herdr', socket: '', appHome: '', session: 's1', terminal: 't1' },
    projectFolder: null,
  })
  const applied = applyPressText({ action: 'answer-points', id: 'q1', answers: {} }, press.text)
  if ('refused' in applied || applied.press.action !== 'answer-points') throw new Error('The helper refused it.')
  expect(Object.values(applied.press.answers).map(a => a.comment)).toEqual(Array(7).fill(null))
  expect(applied.press.answers['Rule 1']?.on.preview).toBe('/work/0.png')
})

test('a comment moves on to the next unanswered point, and a refused Send opens nothing and keeps it', () => {
  const { move } = pageOf(sessionWith(pointsOf(3)))
  move('open-points')
  move('point-field', { name: 'Rule 1' })
  move('point-comment', { text: 'Too long' })
  const commented = move('point-comment-done')
  expect([commented.page.at, commented.page.points[0]?.comment]).toEqual([1, 'Too long'])

  const sent = move('send')
  const pressId = sent.presses[0]?.id ?? -1
  const refused = move('press-settled', { pressId, text: 'This changed before your press.' })
  expect(refused.presses).toEqual([])
  expect(refused.rows[0]).toMatchObject({ sending: '', count: '1 of 3 answered', isDrafted: true })
})

test('a Send after an earlier one arrived has an id of its own', () => {
  const session = sessionWith(pointsOf(2))
  const { move, publish } = pageOf(session)
  okEach(move, move('open-points'))
  const [first] = move('send').presses
  if (!first) throw new Error('The first Send made no press.')
  move('press-settled', { pressId: first.id })
  const sent = { kind: 'handoff', action: 'answer-points', text: 'Send', reply: 'All good' } as const
  const points = JSON.parse(first.text) as Record<string, PointAnswer>
  publish({ ...session, lastActions: { q1: { ...sent, points, at: NOW + 1_000, delivery: { state: 'arrived' } } } })
  expect(move('read').book).toBe('')

  const opened = move('open-points')
  move('point-ok', { name: opened.page.points[0]?.name ?? '' })
  move('point-field', { name: 'Rule 1' })
  move('point-comment', { text: 'Too long' })
  const [second] = move('send').presses
  expect(second?.id).toBeGreaterThan(first.id)
})

const LOST = { isOn: true, text: 'Delivery is not confirmed. Your reply is kept.' }

function cancelHeldAnswers() {
  const session = sessionWith(pointsOf(2))
  const page = pageOf(session)
  const { move, publish } = page
  move('open-points')
  move('point-ok', { name: 'Rule 1' })
  move('point-field', { name: 'Rule 2' })
  move('point-comment', { text: 'Use blue' })
  const [sent] = move('send').presses
  if (!sent) throw new Error('Send made no press.')
  const points = JSON.parse(sent.text) as Record<string, PointAnswer>
  const last = { kind: 'handoff', action: 'answer-points', text: 'Send', reply: 'Send', points, at: NOW } as const
  const publishHeld = () => {
    const delivery = { state: 'held', message: 'Use blue', until: NOW + 60_000, by: null } as const
    publish({ ...session, lastActions: { q1: { ...last, delivery } } })
    move('read')
  }
  const cancel = () => {
    const undo = move('undo').presses.at(-1)
    if (undo?.action !== 'undo') throw new Error('Cancel made no press.')

    return undo.id
  }

  return { ...page, publishHeld, publishBack: () => publish(session), sendId: sent.id, cancel }
}

const answersOn = (moved: Moved) => moved.page.points.map(p => p.comment || p.mark)

test('answers taken back stay on a page opened again before Send and Cancel have ended', () => {
  const { move, publishHeld, publishBack, cancel } = cancelHeldAnswers()
  publishHeld()
  const pressId = cancel()
  publishBack()
  expect(answersOn(move('read'))).toEqual(['ok', 'Use blue'])

  move('leave-points')
  expect(answersOn(move('open-points'))).toEqual(['ok', 'Use blue'])
  expect(answersOn(move('press-settled', { pressId }))).toEqual(['ok', 'Use blue'])
})

test.each([1, 2])('answers come back when the ends of Send and of each Cancel are lost, with %i pressed', presses => {
  const { move, publishHeld, publishBack, sendId, cancel } = cancelHeldAnswers()
  move('press-settled', { pressId: sendId, ...LOST })
  publishHeld()
  for (let i = 0; i < presses; i += 1) move('press-settled', { pressId: cancel(), ...LOST })
  publishBack()
  expect(answersOn(move('read'))).toEqual(['ok', 'Use blue'])
})

test('a file the helper does not know stops an OK, and a comment on it still goes', () => {
  const press = { action: 'answer-points' as const, id: 'q1', answers: {} }
  const on = { text: 'Words', preview: `/${'b'.repeat(64)}.png` }
  const applied = (comment: string | null) => applyPressText(press, JSON.stringify({ Rule: { comment, on } }))
  expect(applied(null)).toEqual({ refused: 'This changed before your press. Refresh and try again.' })
  expect(applied('Too long')).toEqual({
    press: { ...press, answers: { Rule: { comment: 'Too long', on: { text: 'Words' } } } },
  })
})

test('a place on a picture goes with the path of its file, and stays out when the helper does not know the file', () => {
  const press = { action: 'answer-points' as const, id: 'q1', answers: {} }
  keepPointFiles(new Map([[KEY, '/work/was.png']]), {
    binding: { source: 'herdr', socket: '', appHome: '', session: 's1', terminal: 't1' },
    projectFolder: null,
  })
  const placeOn = (picture: string) => {
    const spot = { x: 0.5, y: 0.25, isOnBefore: true, picture }
    const answer = { comment: 'Too long', on: { text: 'Words' }, spot }
    const applied = applyPressText(press, JSON.stringify({ Rule: answer }))
    if ('refused' in applied || applied.press.action !== 'answer-points') throw new Error('The helper refused it.')

    return applied.press.answers.Rule
  }
  expect(placeOn(`/${KEY}.png`)?.spot).toEqual({ x: 0.5, y: 0.25, isOnBefore: true, picture: '/work/was.png' })
  expect(placeOn(`/${'b'.repeat(64)}.png`)).toEqual({ comment: 'Too long', on: { text: 'Words' } })
})

test.each([
  ['six comments of 8,000 characters', 'x', 8_000],
  ['six Japanese comments of 3,700 characters', '色', 3_700],
])('%s stay on the page, which says how much one message holds, and shorter ones go', (_, letter, length) => {
  const { move } = pageOf(sessionWith(pointsOf(6)))
  const names = [1, 2, 3, 4, 5, 6].map(n => `Rule ${n}`)
  const commentOnEach = (text: string) => {
    for (const name of names) {
      move('point-field', { name })
      move('point-comment', { text })
      move('point-comment-done')
    }

    return move('read').page
  }
  move('open-points')
  const long = commentOnEach(letter.repeat(length))
  expect(long.canSend).toBe(false)
  expect(long.note).toMatch(/^Your answers have \d\d,\d{3} characters\. One message holds 8,000\.$/)
  expect(long.points.map(p => p.comment.length)).toEqual(names.map(() => length))
  expect(commentOnEach(letter.repeat(1_200))).toMatchObject({ canSend: true, note: '' })
  const [press] = move('send').presses
  expect(Buffer.byteLength(JSON.stringify(press))).toBeLessThan(VIEW_REQUEST_BYTES / 2)
})

test('the helper refuses more answers and longer comments than one message holds', () => {
  const press = { action: 'answer-points' as const, id: 'q1', answers: {} }
  const applied = (count: number, length: number) => {
    const answer = { comment: 'x'.repeat(length), on: { text: 'Words' } }
    const answers = Array.from({ length: count }, (_, i) => [`Rule ${i}`, answer])

    return applyPressText(press, JSON.stringify(Object.fromEntries(answers)))
  }
  expect(applied(24, 8_000)).toHaveProperty('press')
  expect(applied(25, 1)).toEqual({ refused: 'Send at most 24 answers at once.' })
  expect(applied(1, 8_001)).toEqual({ refused: 'A comment must be at most 8,000 characters.' })
})

test('a question the agent asks again without points hands its comments to the reply field', () => {
  const { move, publish } = pageOf(sessionWith(pointsOf(2)))
  move('open-points')
  move('point-field', { name: 'Rule 2' })
  move('point-comment', { text: 'Use blue' })
  publish(sessionWith([], { points: undefined, options: ['Yes', 'No'] }))
  const read = move('read')
  expect(read.page.id).toBe('')
  expect(read.replies.map(r => [r.id, r.title, r.text])).toEqual([
    ['q1', 'Approve the rules?', expect.stringContaining('Use blue')],
  ])
  expect(move('reply-kept').replies).toEqual([])
})

test('another device may send only readable answers to the points of one question', () => {
  const on = { text: 'Words', preview: '' }
  const isTaken = (press: Record<string, unknown>) =>
    pressFile(
      JSON.stringify({
        ...{ format: 2, kind: 'command', id: 'abc-0123456789abcdef', session: 's1', issuedAt: NOW, expected: '' },
        press: { action: 'answer-points', id: 'i12', answers: { Rule: { comment: null, on } }, ...press },
      }),
    ).ok
  const tooMany = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`Rule ${i}`, { comment: null, on }]))

  expect(isTaken({})).toBe(true)
  expect(isTaken({ id: 'goal' })).toBe(false)
  expect(isTaken({ text: 'More' })).toBe(false)
  expect(isTaken({ answers: {} })).toBe(false)
  expect(isTaken({ answers: tooMany })).toBe(false)
  expect(isTaken({ answers: { Rule: { comment: null } } })).toBe(false)
  expect(isTaken({ answers: { Rule: { comment: null, on, path: '/etc/hosts' } } })).toBe(false)
})
