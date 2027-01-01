import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { openPointEffects, openPointLabel } from '../core/domain/point-opens'
import { messages } from '../core/domain/press-messages'
import type { RowPress } from '../core/domain/presses'
import { sessionSummaryOf } from '../core/remote/summary'
import { withMessageArrived } from '../core/runtime/message-moves'
import { pointsButton } from '../core/view/points-page'
import { allRows } from '../core/view/rows'
import { ownRowOf, scopedAskButtons } from '../core/view/scoped-plan'
import { buildScopedView } from '../core/view/scoped-view'
import { settledTyped, typedPressOf, typedWords, withTypedWords } from '../core/view/typed-words'
import { restoredUi } from '../core/view/ui-controller'
import { freshUi } from '../core/view/ui-controller-types'
import type { UiEvent } from '../core/view/ui-controller-types'
import type { Point, PointSpot, Session, UiState } from '../types'
import {
  after,
  applied,
  asked,
  changed,
  comment,
  deliveredAs,
  marks,
  messageOf,
  opened,
  point,
  REFUSED,
  S,
  sending,
  sent,
  shown,
  twoAnswered,
} from './points-page-helpers'
import { LOOK, question, read, send, sessionWith, T0, viewOf, withItems } from './ui-controller-helpers'

test('a point takes an OK or a comment, each taking the other’s place, and a second OK brings the comment back', () => {
  const ui = twoAnswered()
  expect(marks(ui)).toEqual(['ok', '-', 'comment', '-'])
  const okd = after(ui, S, [{ type: 'point-ok', name: 'Rule 3' }])
  expect(marks(okd)).toEqual(['ok', '-', 'ok', '-'])
  const back = after(okd, S, [
    { type: 'point-ok', name: 'Rule 3' },
    { type: 'point-ok', name: 'Rule 1' },
  ])
  expect(marks(back)).toEqual(['-', '-', 'comment', '-'])
  expect(shown(back).points[2]?.comment).toBe('Only when long')
  expect(marks(after(back, S, comment('Rule 3', ' ')))).toEqual(['-', '-', '-', '-'])
})

test('a comment typed over an OK and erased leaves the OK, and one that was finished does not', () => {
  const ui = after(opened(), S, [{ type: 'point-ok', name: 'Rule 1' }])
  const erased = after(ui, S, comment('Rule 1', ''))
  expect(marks(erased)).toEqual(['ok', '-', '-', '-'])
  expect(marks(after(erased, S, [{ type: 'point-ok', name: 'Rule 1' }]))).toEqual(['-', '-', '-', '-'])
  const finished = after(ui, S, comment('Rule 1', 'Shorter'))
  expect(marks(finished)).toEqual(['comment', '-', '-', '-'])
  expect(marks(after(finished, S, comment('Rule 1', '')))).toEqual(['-', '-', '-', '-'])
})

test('Send names how many answers go, and All good names the points it leaves out', () => {
  const ui = twoAnswered()
  expect(shown(opened())).toMatchObject({ send: { label: 'Send', press: null }, allGood: { label: 'All good' } })
  expect(shown(ui)).toMatchObject({ send: { label: 'Send 2 of 4' }, allGood: { label: 'All good but 3' } })
  const all = after(ui, S, [
    { type: 'point-ok', name: 'Rule 2' },
    { type: 'point-ok', name: 'Rule 4' },
  ])
  expect(marks(all)).toEqual(['ok', 'ok', 'comment', 'ok'])
  expect(shown(all)).toMatchObject({ send: { label: 'Send' }, allGood: null })
})

test('an OK and a finished comment move to the next point without an answer, and stay on the last', () => {
  const at = (ui: UiState) => shown(ui).at
  const ok = (n: number) => ({ type: 'point-ok', name: `Rule ${n}` }) as const
  const onTwo = after(opened(), S, [ok(1)])
  expect(at(onTwo)).toBe(1)
  const back = after(onTwo, S, [{ type: 'point-show', name: 'Rule 1' }, ok(1)])
  expect([at(back), marks(back)[0]]).toEqual([0, '-'])
  const typing = after(onTwo, S, [
    { type: 'point-field', name: 'Rule 4' },
    { type: 'point-comment', text: 'Shorter' },
  ])
  expect(at(typing)).toBe(3)
  const done = after(typing, S, [{ type: 'point-comment-done' }])
  expect([at(done), shown(done).points[3]?.field]).toEqual([1, null])
  expect(at(after(done, S, [ok(2), ok(3)]))).toBe(2)
  expect(at(after(onTwo, S, [{ type: 'point-field', name: 'Rule 2' }, { type: 'point-comment-done' }]))).toBe(1)
  expect(at(after(twoAnswered(), S, [{ type: 'leave-points' }, { type: 'open-points', id: 'i1' }]))).toBe(1)
})

test('Send leaves the question open with its answers saved, and the row counts them', () => {
  const { held, ui } = sent(twoAnswered(), 'send')
  expect(ui.pointsPage).toBe(null)
  expect(messageOf(held)).toBe(
    'Re "Question i1":\nOK: 1 Rule 1.\nComment on 3 Rule 3: Only when long\nNot answered: 2 Rule 2, 4 Rule 4.',
  )
  const rowIn = (s: Session) => {
    const row = allRows(viewOf(s, ui, T0 + 60)).find(r => r.id === 'i1')
    if (!row) throw new Error('the row left')
    return row
  }
  expect(rowIn(held).state).toMatchObject({ delivery: 'held', undoLabel: 'Cancel', reply: '2 of 4 answered' })
  const replied = { ...held, lastActions: {} }
  expect(pointsButton(ui, viewOf(replied, ui, T0 + 60), rowIn(replied))?.count).toBe('2 of 4 answered')
  const again = after(ui, held, [{ type: 'open-points', id: 'i1' }], T0 + 70)
  expect(marks(again, held)).toEqual(['ok sent', '-', 'comment sent', '-'])
  expect(shown(again, held).send.press).toBe(null)
})

test('All good closes the question, and its Cancel opens the page again with every answer unsent', () => {
  const start = after(opened(), S, [{ type: 'point-ok', name: 'Rule 2' }])
  const { held, ui } = sent(start, 'allGood')
  expect(held.ledger.closed.at(-1)).toMatchObject({ id: 'i1', how: 'answered', outcome: 'All good' })
  expect(messageOf(held)).toBe('Re "Question i1":\nOK: all 4.')
  const cancel = { action: 'undo', id: 'i1' } as const
  const pressed = send(ui, held, { type: 'press', press: cancel, by: 'click' }, T0 + 900).ui
  const taken = applied(held, cancel, T0 + 900)
  expect(taken.ledger.items.find(i => i.id === 'i1')?.points?.some(p => p.answer)).toBe(false)
  const back = read(pressed, taken, T0 + 910).ui
  expect(back.pointsPage?.id).toBe('i1')
  expect(marks(back, taken)).toEqual(['ok', 'ok', 'ok', 'ok'])
})

test('a refused Send selects its row, and the page then opens with why and the answers', () => {
  const ui = twoAnswered()
  const out = send(ui, S, { type: 'press', press: sending(ui, 'send'), by: 'click' }, T0 + 30).ui
  const refused = send(out, S, { type: 'press-settled', pressId: 1, outcome: REFUSED }, T0 + 40).ui
  expect([refused.pointsPage, refused.selection.needsYou.id]).toEqual([null, 'i1'])
  const back = after(refused, S, [{ type: 'open-points', id: 'i1' }], T0 + 50)
  expect(shown(back).note).toBe('The session is busy.')
  expect(marks(back)).toEqual(['ok', '-', 'comment', '-'])
})

test('a point the agent changed loses its OK and keeps its comment, and a removed point’s comment is still sent', () => {
  const ui = twoAnswered()
  const revised = changed(S, points => points.map(p => ({ ...p, text: `${p.text}, revised` })))
  const now = read(ui, revised, T0 + 30).ui
  expect(shown(now, revised).points).toMatchObject([
    { mark: 'changed', change: 'Changed after your OK', before: { text: 'Text 1' } },
    { mark: null, change: null, before: null },
    { mark: 'comment', change: 'Changed after your comment', before: { text: 'Text 3' } },
    { mark: null },
  ])
  expect(shown(now, revised).allGood).toBe(null)
  const flipped = after(now, revised, [
    { type: 'point-show', name: 'Rule 1' },
    { type: 'point-flip', isBefore: true },
  ])
  expect(shown(flipped, revised).isBefore).toBe(true)
  expect(shown(after(flipped, revised, [{ type: 'point-show', name: 'Rule 2' }]), revised).isBefore).toBe(false)
  const again = after(now, revised, [{ type: 'point-ok', name: 'Rule 1' }])
  expect(shown(again, revised).allGood?.label).toBe('All good but 3')
  const fewer = changed(S, points => points.slice(0, 2))
  const left = shown(read(ui, fewer, T0 + 30).ui, fewer)
  expect(left.points.at(-1)).toMatchObject({
    number: null,
    text: 'Text 3',
    comment: 'Only when long',
    change: 'Removed by the agent',
  })
  expect(left.send.press).toMatchObject({ answers: { 'Rule 3': { comment: 'Only when long' } } })
})

test('a comment is about the point as it was when its field opened', () => {
  const typing = after(opened(), S, [
    { type: 'point-field', name: 'Rule 2' },
    { type: 'point-comment', text: 'Drop' },
  ])
  const revised = changed(S, points => points.map(p => ({ ...p, text: 'New' })))
  const typed = after(
    read(typing, revised, T0 + 30).ui,
    revised,
    [{ type: 'point-comment', text: 'Drop this' }],
    T0 + 40,
  )
  expect(shown(typed, revised).points[1]).toMatchObject({
    field: 'Drop this',
    change: 'Changed after your comment',
  })
})

test('a pin keeps the picture it was put on, and its comment answers the point as it is now', () => {
  const name = 'Rule 3'
  const spot = { x: 0.5, y: 0.25 }
  const onBefore = { ...spot, isOnBefore: true as const }
  const pictured = (now: string, was: string, s = S) =>
    changed(s, points => points.map(p => ({ ...p, preview: `/p/${now}.png`, beforePreview: `/p/${was}.png` })))
  const first = pictured('b', 'a')
  const second = pictured('c', 'mock')
  const closed: UiEvent = { type: 'point-field', name: null }
  const held = (at: PointSpot): UiEvent[] => [{ type: 'point-field', name, spot: at }, closed]
  const flip: UiEvent[] = [
    { type: 'point-show', name },
    { type: 'point-flip', isBefore: true },
  ]
  const pinIn = (ui: UiState, s: Session) => {
    const { spot: place, before, mark } = shown(ui, s).points[2] ?? {}
    const press = sending(ui, 'send', s)
    const item = s.ledger.items.find(i => i.id === 'i1')
    if (press.action !== 'answer-points' || !item) throw new Error('Send sends no answers')
    const sentPlace = /top of its (.*?): /.exec(messages.points(item, press.answers))?.[1]

    return { place, before: before?.picture, mark, sentPlace }
  }
  const on = (file: string, place: PointSpot, mark = 'comment') => ({
    ...{ place: { ...place, picture: `/p/${file}.png` }, mark },
    sentPlace: `${place.isOnBefore ? 'earlier ' : ''}picture (/p/${file}.png)`,
  })
  const commented = after(opened(first), first, comment(name, 'Bigger'))
  const later = read(commented, second, T0 + 30).ui
  const onAgents = after(commented, first, held(onBefore))
  expect(pinIn(onAgents, first)).toEqual({ ...on('a', onBefore), before: '/p/a.png' })
  expect(pinIn(onAgents, pictured('b', 'mock'))).toEqual({ ...on('a', onBefore), before: '/p/a.png' })
  expect(pinIn(read(onAgents, second, T0 + 30).ui, second)).toEqual({ ...on('a', onBefore), before: '/p/a.png' })
  expect(pinIn(after(later, second, held(spot)), second)).toEqual({ ...on('c', spot), before: '/p/mock.png' })

  const onOld = after(later, second, [...flip, ...held(onBefore)])
  const old = { ...on('b', onBefore), before: '/p/b.png' }
  expect(pinIn(onOld, second)).toEqual(old)
  expect(pinIn(after(onOld, second, [{ type: 'point-spot', name, spot: onBefore }]), second)).toEqual(old)
  const reworded = after(onOld, second, [...flip, ...comment(name, 'Much bigger')])
  expect(pinIn(reworded, second)).toEqual(old)

  const { ui, held: waiting } = sent(reworded, 'send', second)
  const arrived = withMessageArrived(deliveredAs(waiting, 'queued'), 'd1')
  const page = shown(after(read(ui, arrived, T0 + 90).ui, arrived, [{ type: 'open-points', id: 'i1' }]), arrived)
  expect(page.points[2]).toMatchObject({ ...{ mark: 'comment', isSent: true, change: null }, spot: old.place })
  expect(page.points[2]?.before?.picture).toBe('/p/b.png')
})

test('a pin saved without its picture shows on Before once the agent changed the point', () => {
  const spot = { x: 0.5, y: 0.25 }
  const answer = { comment: 'Bigger', on: { text: 'Text 3', preview: '/p/b.png' }, at: T0 }
  const withPin = (at: PointSpot, now: string) =>
    changed(S, points =>
      points.map((p, i) => ({
        ...{ ...p, preview: `/p/${now}.png`, beforePreview: '/p/a.png' },
        ...(i === 2 ? { text: 'Text 3', answer: { ...answer, spot: at } } : {}),
      })),
    )
  const pinOn = (at: PointSpot, now: string) => {
    const s = withPin(at, now)
    const { spot: place, before } = shown(opened(s), s).points[2] ?? {}

    return [place, before?.picture]
  }
  const onBefore = { ...spot, isOnBefore: true as const }
  expect(pinOn(spot, 'b')).toEqual([spot, '/p/a.png'])
  expect(pinOn(spot, 'c')).toEqual([{ ...onBefore, picture: '/p/b.png' }, '/p/b.png'])
  expect(pinOn(onBefore, 'b')).toEqual([onBefore, '/p/a.png'])
  expect(pinOn(onBefore, 'c')).toEqual([null, '/p/b.png'])
})

test('taking an OK back brings the comment back as one on the point as it was', () => {
  const revised = changed(S, points => points.map(p => ({ ...p, text: 'New' })))
  const okd = after(read(twoAnswered(), revised, T0 + 30).ui, revised, [{ type: 'point-ok', name: 'Rule 3' }], T0 + 40)
  const back = after(okd, revised, [{ type: 'point-ok', name: 'Rule 3' }], T0 + 50)
  expect(shown(back, revised).points[2]).toMatchObject({
    comment: 'Only when long',
    change: 'Changed after your comment',
  })
})

test('answers not sent hold the row, come back after a restart, and go once their message arrives', () => {
  const { ui, held } = sent(twoAnswered(), 'send')
  const typed = typedWords(ui, held.lastActions)
  if (typed === null) throw new Error('nothing was saved')
  expect(typed.sent.i1).not.toHaveProperty('text')
  const back = withTypedWords(restoredUi(freshUi(LOOK)), typed)
  expect(back.sentReplies.i1?.points).toEqual(ui.sentReplies.i1?.points)
  const last = held.lastActions.i1
  if (!last) throw new Error('the press left no last action')
  const arrived = { ...held, lastActions: { i1: { ...last, delivery: { state: 'arrived' as const } } } }
  expect(settledTyped(typed, arrived.lastActions)).toBe(null)
  expect(read(ui, arrived, T0 + 90).ui.drafts.i1).toBe(undefined)

  const unsent = typedWords(after(twoAnswered(), S, [{ type: 'leave-points' }]), {})
  expect(Object.keys(unsent?.drafts.i1?.points ?? {})).toEqual(['Rule 1', 'Rule 3'])
  const page = { action: 'keep-typed', rows: { i1: { draft: unsent?.drafts.i1, sent: null } } }
  expect(typedPressOf(JSON.parse(JSON.stringify(page)))).not.toBe(null)
  expect(typedPressOf({ ...page, rows: { i1: { draft: { text: '', since: 1, points: { a: 1 } }, sent: null } } })).toBe(
    null,
  )
})

test('a typed reply and answers to the points keep out of each other’s way in one draft', () => {
  const typing = after(twoAnswered(), S, [
    { type: 'leave-points' },
    { type: 'open-field', id: 'i1' },
    { type: 'edit-draft', id: 'i1', text: 'One more thing' },
  ])
  const press = { action: 'type', id: 'i1', text: 'One more thing' } as const
  const out = send(typing, S, { type: 'press', press, by: 'key' }, T0 + 30).ui
  const held = applied(S, press, T0 + 30)
  const reopenedPage = after(read(out, held, T0 + 40).ui, held, [{ type: 'open-points', id: 'i1' }], T0 + 50)
  expect(marks(reopenedPage, held)).toEqual(['ok', '-', 'comment', '-'])
  expect(reopenedPage.typing).toBe(null)
})

test('the page closes with its question, and a question asked again without points gets the comments as a reply', () => {
  const ui = twoAnswered()
  const plain = withItems(S, [question('i1'), question('i2')])
  const next = read(ui, plain, T0 + 30).ui
  expect([next.pointsPage, next.drafts.i1?.text, next.drafts.i1?.points]).toEqual([
    null,
    'Rule 3: Only when long',
    undefined,
  ])
  expect(after(ui, S, [{ type: 'show-tab', tab: 'findings' }]).pointsPage).toBe(null)
})

test('a point opens the page behind it from a button, which shows what the press did, and says why a picture is missing', () => {
  const [one, two, three, four] = [1, 2, 3, 4].map(point) as [Point, Point, Point, Point]
  const s = sessionWith({
    items: [
      asked([
        { ...one, preview: '/state/inbox/pictures/a-1.png', beforePreview: '/state/a-0.png', opens: '/repo/one.html' },
        { ...two, preview: 'https://example.com/two.png' },
        { ...three, noPicture: 'the file is missing' },
        { ...four, preview: '/state/inbox/pictures/d-1.gif' },
      ]),
    ],
  })
  const press: RowPress = { action: 'open-point', id: 'i1', name: 'Rule 1' }
  const open = { press, isOut: false, note: null }
  expect(shown(opened(s), s).points).toMatchObject([
    { picture: '/state/inbox/pictures/a-1.png', open: { ...open, label: 'Open page' }, noPicture: null },
    { picture: null, open: { label: 'Open link' } },
    { picture: null, open: null, noPicture: 'No picture: the file is missing' },
    { picture: '/state/inbox/pictures/d-1.gif', open: null, noPicture: null },
  ])
  expect(shown(opened(s), s).points[0]?.before).toEqual({ text: 'Text 1', picture: '/state/a-0.png' })
  const pressed = applied(s, press, T0 + 15)
  const [first, second] = shown(opened(s), pressed).points
  expect(first?.open).toMatchObject({ isOut: true, note: { text: 'Opening…', tone: 'muted' } })
  expect(second?.open).toMatchObject({ isOut: false, note: null })
})

test('a look on another computer copies the path of a point’s picture, and opens its web link', () => {
  const there = { name: 'studio', projectFolder: null, recordsLookCopies: true }
  const item = {
    points: [
      { ...point(1), preview: '/state/a.png' },
      { ...point(2), preview: 'https://example.com' },
    ],
  }
  expect(openPointLabel('/state/a.png', there)).toBe('Copy path to picture')
  expect(openPointEffects(item, 'Rule 1', there)).toMatchObject([{ kind: 'copy', text: '/state/a.png' }])
  expect(openPointEffects(item, 'Rule 2', there)).toMatchObject([{ kind: 'open', target: 'https://example.com' }])
  const page = { points: [{ ...point(1), preview: '/state/a.png', opens: '/repo/a.html' }] }
  expect(openPointEffects(page, 'Rule 1')).toMatchObject([{ kind: 'open', target: '/repo/a.html' }])
  expect(openPointEffects(item, 'Rule 1')).toMatchObject([{ kind: 'open', target: '/state/a.png', name: 'Rule 1' }])
})

test('a comment that nothing says arrived becomes a reply too, and one on its way does not', () => {
  const { held, ui } = sent(after(opened(), S, comment('Rule 3', 'Only when long')), 'send')
  const replyTo = (s: Session) => {
    const plain = withItems(s, [question('i1'), question('i2')])
    const seen = read(read(ui, s, T0 + 90).ui, plain, T0 + 100).ui

    return after(seen, plain, [{ type: 'open-field', id: 'i1' }], T0 + 110).drafts.i1?.text
  }
  expect(replyTo(deliveredAs(held, 'unconfirmed'))).toBe('Rule 3: Only when long')
  expect(replyTo(deliveredAs(held, 'queued'))).toBe('')
})

test('Answer each point is on a row of several sessions only where the look draws the page of points, in place of Open previews', () => {
  const s = withItems(
    S,
    S.ledger.items.map(i => (i.id === 'i1' ? { ...i, previewPage: '/state/previews.html' } : i)),
  )
  const view = viewOf(s, freshUi(LOOK), T0)
  const summary = sessionSummaryOf({
    ...{ sessionKey: 'herdr:local:s1', sessionId: 's1', provider: 'herdr', client: 'claude-code' },
    ...{ host: 'local', name: 'Builds', project: '/repo/app', agent: 'Claude', writtenAt: T0, session: s, view },
  })
  const row = buildScopedView({ summaries: [summary], scope: { kind: 'all' } }).asks.find(r => r.ask.id === 'i1')
  if (!row) throw new Error('no row for the question')
  const drawn = (hasPointsPage: boolean) => {
    const buttons = scopedAskButtons(row, false, true, ownRowOf(view, 'i1'), hasPointsPage)

    return {
      main: buttons.filter(b => b.emphasis === 'primary').map(b => b.label),
      hasPreviews: buttons.some(b => b.label === 'Open previews'),
    }
  }

  expect(drawn(false)).toEqual({ main: ['Reply'], hasPreviews: true })
  expect(drawn(true)).toEqual({ main: ['Answer each point'], hasPreviews: false })
})
