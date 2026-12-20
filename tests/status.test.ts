import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { asksText, isSubjectSeen, lookEnded, lookStarted, LOOK_MIN_MS, withChild } from '../core/domain/status-children'
import { EMPTY_SESSION_STATUS } from '../core/domain/status-limits'
import { seenSubjectIds } from '../core/view/status-page'
import { mergedLine } from '../core/view/status-page-parts'
import { nameBeforeStall, nameLineRuns } from '../core/view/status-name-line'
import type { NameLine, NameLineMeasure } from '../core/view/status-name-line'
import { statusKeyPlan } from '../core/view/status-keys'
import {
  IDLE_MARK,
  CLOSED_MARKS,
  FINDING_GROUPS,
  NEEDS_YOU_MARKS,
  MARK_LEGEND,
  PR_MARKS,
  RUNNING_FRAMES,
  SUBJECT_MARKS,
  TASK_MARK,
  WAITS_ON_YOU_MARK,
} from '../core/view/help'
import type { Item, SessionStatus } from '../types'
import { minutes } from '../evals/status-replay'
import { statusOf, subject } from './status-evals-scene-base'
import { MIN, after, askItem, page, shape } from './status-helpers'

test('a look keeps the time of the last look until the look ends, and counts only once the Status showed for five seconds', () => {
  const o = { ...after(null, 'NEW: working | Offline mode | queue built', 100), lastLookAt: 50 }
  const looking = lookStarted(o, 200)!

  expect(looking.lastLookAt).toBe(50)
  expect(lookStarted(looking, 300)).toBe(looking)
  expect(lookEnded(looking, 200 + LOOK_MIN_MS, 'all')).toMatchObject({ lastLookAt: 200 + LOOK_MIN_MS, look: null })
  expect(lookEnded(looking, 199 + LOOK_MIN_MS, 'all')).toMatchObject({ lastLookAt: 50, look: null })
  expect(lookStarted(null, 1)).toBeNull()
})

test('an open row the person has seen keeps where it stands but not its was line', () => {
  const now = 100 * MIN
  const o = after(
    after(
      null,
      'HEAD: Work offline | Letting the app work without a connection\nNEW: queued | Docs | outline ready\nNEW: working | Offline mode | queue built',
      10 * MIN,
    ),
    'SET: s2 | working | needs a sync pick\nLINK: i1 | s2',
    90 * MIN,
    new Set(['i1']),
  )
  const p = page({ ...o, lastLookAt: 50 * MIN }, now, { lastReplyAt: now - 2 * MIN }, [askItem('i1')])

  expect(p.head?.title).toBe('Work offline')
  expect(shape(p.rows)).toEqual([
    '== Work offline',
    '◐ Offline mode: needs a sync pick',
    '└ ? Ask i1?',
    '○ Docs: outline ready',
  ])
  const seenAt = { ...after(o, 'WAS: s2 | sync on every save', 90 * MIN, new Set(['i1'])), lastLookAt: 95 * MIN }
  const seen = page(seenAt, now, {}, [askItem('i1')]).rows
  expect(shape(seen)).toEqual([
    '== Work offline',
    '◐ Offline mode: needs a sync pick',
    '└ ? Ask i1?',
    '○ Docs: outline ready',
  ])
  expect(seen[1]).toMatchObject({ kind: 'subject', was: null })
})

test('the list shows held, working, waiting, queued, then finished rows, newest change first within each, whether or not the person has seen them', () => {
  let o = after(null, 'NEW: working | Seen work | old step\nNEW: queued | Seen queue | later', 10 * MIN)
  o = after(
    o,
    'NEW: working | Sync | step one\nNEW: queued | Help menu | not started\nNEW: working | Banner | built',
    60 * MIN,
  )
  o = after(o, 'DONE: s5 | shipped', 65 * MIN)
  o = after(o, 'NEW: working | Export | step one', 70 * MIN)
  o = after(o, 'NEW: waits-on-other | Review | sent for review', 72 * MIN)
  o = after(o, 'SET: s4 | queued | outline ready', 75 * MIN)
  o = after(o, 'NEW: working | Flick | needs a pick\nLINK: i1 | s8\nLINK: i2 | s2', 80 * MIN, new Set(['i1', 'i2']))
  o = after(o, 'SET: s3 | working | step two', 85 * MIN, new Set(['i1', 'i2']))
  const rows = page({ ...o, lastLookAt: 50 * MIN }, 86 * MIN, {}, [askItem('i1'), askItem('i2')]).rows

  expect(shape(rows)).toEqual([
    '◐ Flick: needs a pick',
    '└ ? Ask i1?',
    '○ Seen queue: later',
    '└ ? Ask i2?',
    '◐ Sync: step two',
    '◐ Export: step one',
    '◌ Review: sent for review',
    '○ Help menu: outline ready',
    '◐ Seen work: old step',
    '✓ Banner: shipped',
  ])
})

test('only a subject an open ask holds up says what it waits on, and one waiting on someone else shows no word until it idles', () => {
  const o = after(
    null,
    'NEW: waits-on-other | Review | sent for review\nNEW: working | Sync | needs a pick\nNEW: queued | Docs | not started\nLINK: i1 | s2\nLINK: i2 | s2',
    0,
    new Set(['i1', 'i2']),
  )
  const asks = [
    { ...askItem('i1'), at: 20 * MIN },
    { ...askItem('i2'), at: 10 * MIN },
  ]
  const stalls = (now: number) =>
    page(o, now, {}, asks).rows.map(r => (r.kind === 'subject' ? r.stall : r.kind === 'ask' ? r.text : r.kind))

  const waiting = [null, 'Ask i2?', null, null]
  expect(stalls(20 * MIN)).toEqual(waiting)
  expect(stalls(2 * 60 * MIN)).toEqual(waiting)
  expect(shape(page(o, 2 * 60 * MIN, {}, asks).rows)[2]).toBe('◌ Review: sent for review')
})

test('an open subject unchanged for a day reads how long it has been idle, in whole days, muted, unless its work runs or an ask holds it', () => {
  const DAY = 24 * 60 * MIN
  const o = after(
    null,
    'NEW: working | Sync | needs a pick\nNEW: working | Search | index built\nNEW: queued | Docs | not started\nDONE: Docs | written\nNEW: waits-on-other | Review | sent\nLINK: i1 | s1',
    0,
    new Set(['i1']),
  )
  const child = {
    ref: 't1',
    kind: 'subagent' as const,
    name: 'reindex',
    startedAt: 0,
    endedAt: null,
    lastActivityAt: 0,
  }
  const running = { ...withChild(o, child, 0), children: [{ ...withChild(o, child, 0).children[0]!, subjectId: 's2' }] }
  const stalls = (now: number, turn = false) => {
    const rows = page(running, now, { isTurnRunning: turn }, [askItem('i1')]).rows
    return rows.flatMap((r, n) => {
      const below = rows[n + 1]
      const ask = below?.kind === 'ask' ? below.text : null
      return r.kind === 'subject'
        ? [`${r.name}: ${ask ?? r.stall?.text ?? '-'}${r.stall ? ` (${r.stall.tone})` : ''}`]
        : []
    })
  }

  expect(stalls(DAY - MIN)).toEqual(['Sync: Ask i1?', 'Search: -', 'Review: -', 'Docs: -'])
  expect(stalls(2 * DAY + 5 * 60 * MIN)).toEqual(['Sync: Ask i1?', 'Search: -', 'Review: idle 2d (muted)', 'Docs: -'])
  expect(stalls(2 * DAY, true)).toContain('Review: idle 2d (muted)')
})

function measureIn(width: number, stall: string | null = 'idle 3d'): NameLineMeasure {
  const wrapped = (runs: string[]) =>
    runs.reduce<string[]>((lines, run) => {
      const last = lines.at(-1)
      return last !== undefined && `${last} ${run}`.length <= width
        ? [...lines.slice(0, -1), `${last} ${run}`]
        : [...lines, run]
    }, [])
  const lineCount = (line: NameLine) =>
    line.place === 'after-name' || stall === null
      ? wrapped(nameLineRuns(line, stall)).length
      : wrapped(line.words).length + wrapped(line.stallWords).length

  return { width, textWidth: text => text.length, lineCount }
}

const cut = (name: string, width: number, stall: string | null = 'idle 3d') => {
  const line = nameBeforeStall(name, stall, measureIn(width, stall))
  return { shown: line.words.join(' '), place: line.place, stallWords: line.stallWords }
}

test('a name before its stall word keeps as many words as fit, cut at a word with an ellipsis, never between a number and its unit, and keeps its first word when nothing fits', () => {
  expect(cut('Tune how hard a pinch must be', 60).shown).toBe('Tune how hard a pinch must be')
  expect(cut('Tune how hard a pinch must be', 8)).toEqual({
    shown: 'Tune how hard a…',
    place: 'own-line',
    stallWords: ['idle 3d'],
  })
  expect(cut('Tune how hard a pinch must be', 4).shown).toBe('Tune…')
  expect(cut('vn2', 8).shown).toBe('vn2')
  expect(nameBeforeStall('Search under 100 ms', 'idle 3d', measureIn(60)).words).toEqual(['Search', 'under', '100 ms'])
  expect(cut('Search under 100 ms', 12)).toEqual({
    shown: 'Search under 100 ms',
    place: 'own-line',
    stallWords: ['idle 3d'],
  })
  expect(cut('Keep note search under 100 ms', 9, null)).toEqual({
    shown: 'Keep note search under…',
    place: 'after-name',
    stallWords: [],
  })
})

test('at each cut of a name, its stall word stays after the last word when that fits, else takes its own line whole, at the text widths of 26, 27 and 28 column terminals', () => {
  expect(cut('Search under 100 ms', 40)).toEqual({
    shown: 'Search under 100 ms',
    place: 'after-name',
    stallWords: ['idle 3d'],
  })
  expect(cut('Search under 100 ms', 11)).toEqual({ shown: 'Search under…', place: 'own-line', stallWords: ['idle 3d'] })
  expect(cut('Keep note search under 100 ms', 14).shown).toBe('Keep note search under…')
  expect(cut('Keep note search under 100 ms', 15)).toEqual({
    shown: 'Keep note search under…',
    place: 'own-line',
    stallWords: ['idle 3d'],
  })
  expect(cut('Keep big library search under 100 ms', 13)).toEqual({
    shown: 'Keep big library…',
    place: 'own-line',
    stallWords: ['idle 3d'],
  })
})

test('a stall word wider than the column takes its own line, broken only at its own space', () => {
  expect(cut('Keep note search under 100 ms', 5)).toEqual({
    shown: 'Keep…',
    place: 'own-line',
    stallWords: ['idle', '3d'],
  })
})

test('a merged line is cut at the last phrase that fits, and keeps its first phrase whole when none fits', () => {
  const fits = (most: number) => (text: string) => text.length <= most
  const names = 'Dragging in Arrange, hover to reveal, and open in Finder'

  expect(mergedLine(names, fits(67))).toBe(`merged in: ${names}`)
  expect(mergedLine(names, fits(60))).toBe('merged in: Dragging in Arrange, hover to reveal…')
  expect(mergedLine(names, fits(40))).toBe('merged in: Dragging in Arrange…')
  expect(mergedLine(names, fits(20))).toBe('merged in: Dragging in Arrange…')
  expect(mergedLine('Sync retry with backoff', fits(20))).toBe('merged in: Sync retry with backoff')
})

test('an open ask linked to an open subject keeps its own mark and stops its running mark until the ask closes, and the call reads each ask with its link', () => {
  const o = after(null, 'NEW: working | Offline mode | queue built\nLINK: i1 | s1\nLINK: i2 | s1', 0, new Set(['i1']))
  const held = page(o, MIN, { isTurnRunning: true }, [askItem('i1')]).rows[0]
  const answered = page(o, MIN, { isTurnRunning: true }, []).rows[0]

  expect(o.askSubjects).toEqual({ i1: ['s1'] })
  expect(asksText(o, [askItem('i1'), { ...askItem('i3'), context: 'PRs 4 | 5 block the 2.5 release' }])).toBe(
    'i1 | Ask i1? | s1\ni3 | Ask i3? | - | PRs 4 / 5 block the 2.5 release',
  )
  expect(held).toMatchObject({ mark: '◐', tone: 'needsYou', isRunning: false })
  expect(answered).toMatchObject({ mark: '●', tone: 'working', isRunning: true })
  expect(page(after(o, 'DONE: s1 | works offline', MIN), MIN, {}, [askItem('i1')]).rows[0]).toMatchObject({
    mark: '✓',
  })
})

test('a subject that open asks hold up offers View on the ask row it hangs under, a question before a task and the oldest of a kind, an ask with no time counting as oldest, and no button once the asks close', () => {
  const o = after(
    null,
    'NEW: working | Offline mode | queue built\nNEW: working | Docs | outline ready\nLINK: i1 | s1\nLINK: i2 | s1\nLINK: i3 | s1',
    0,
    new Set(['i1', 'i2', 'i3']),
  )
  const asks = {
    i1: { ...askItem('i1'), at: 5 * MIN },
    i2: { ...askItem('i2'), kind: 'task' as const, at: 2 * MIN },
    i3: askItem('i3'),
  }
  const viewOf = (items: Item[]) =>
    page(o, 10 * MIN, {}, items).rows.map(r =>
      statusKeyPlan(r).map(k => `${r.id} ${k.label} ${k.press.action === 'show-ask' ? k.press.askId : ''}`),
    )

  expect(viewOf([asks.i1, asks.i2])).toEqual([[], ['s1-ask View question i1'], []])
  expect(viewOf([asks.i2])).toEqual([[], ['s1-ask View task i2'], []])
  expect(viewOf([asks.i1, asks.i2, asks.i3])).toEqual([[], ['s1-ask View question i3'], []])
  expect(viewOf([asks.i1])).toEqual([[], ['s1-ask View question i1'], []])
  expect(viewOf([])).toEqual([[], []])
})

test('with no look yet every row is new and shows where it stands', () => {
  const o = after(null, 'NEW: working | Offline mode | queue built', 10 * MIN)

  expect(shape(page(o, 12 * MIN).rows)).toEqual(['◐ Offline mode: queue built'])
})

test('a page with no rows shows its empty state while it has no head or a head with no description, even while a turn runs', () => {
  expect(page(null, 3 * MIN, { isTurnRunning: true, turnStartedAt: 0 }).isEmpty).toBe(true)
  expect(page({ ...EMPTY_SESSION_STATUS, head: { title: '0.3 release', description: '' } }, 3 * MIN).isEmpty).toBe(true)
  expect(
    page({ ...EMPTY_SESSION_STATUS, head: { title: '0.3 release', description: 'Shipping 0.3' } }, 3 * MIN).isEmpty,
  ).toBe(false)
})

test('work closed since the last look shows as two rows, the rest is named in a fold for each status, and finished work folds into a count once seen', () => {
  const now = 100 * MIN
  const opened = after(
    null,
    [
      'NEW: working | One | a',
      'NEW: working | Two | b',
      'NEW: working | Three | c',
      'NEW: working | Four | d',
      'NEW: working | Five | e',
      'NEW: working | Six | f',
    ].join('\n'),
    10 * MIN,
  )
  const old = after(opened, 'DONE: s1 | done a', 20 * MIN)
  const fresh = [
    'DONE: s2 | done b',
    'DROP: s6 | not needed',
    'DONE: s5 | done e',
    'DONE: s3 | done c',
    'DONE: s4 | done d',
  ].reduce((o, line, n) => after(o, line, (65 + 5 * n) * MIN), old)

  expect(shape(page({ ...fresh, lastLookAt: 60 * MIN }, now).rows)).toEqual([
    '✓ Four: done d',
    '✓ Three: done c',
    '✓ Done: Five, Two',
    '✗ Dropped: Six',
    '✓ One',
  ])
})

test('when every row on the page closed since the last look, the named fold ends the rows', () => {
  const opened = after(
    null,
    ['NEW: working | One | a', 'NEW: working | Two | b', 'NEW: working | Three | c'].join('\n'),
    10 * MIN,
  )
  const closed = ['DONE: s1 | done a', 'DONE: s2 | done b', 'DONE: s3 | done c'].reduce(
    (o, line, n) => after(o, line, (20 + 10 * n) * MIN),
    opened,
  )

  expect(shape(page({ ...closed, lastLookAt: 15 * MIN }, 60 * MIN).rows)).toEqual([
    '✓ Three: done c',
    '✓ Two: done b',
    '✓ Done: One',
  ])
})

test('a look that showed a named fold counts as seen the work it names and the work its +N more counts, so the page after folds that work into its done count', () => {
  const opened = after(
    null,
    ['One', 'Two', 'Three', 'Four', 'Five', 'Six'].map((name, n) => `NEW: working | ${name} | step ${n}`).join('\n'),
    10 * MIN,
  )
  const closed = ['DONE: s1 | a', 'DONE: s2 | b', 'DONE: s3 | c', 'DONE: s4 | d', 'DONE: s5 | e'].reduce(
    (o, line, n) => after(o, line, (20 + 5 * n) * MIN),
    opened,
  )
  const before = { ...closed, lastLookAt: 15 * MIN }
  const rows = page(before, 60 * MIN).rows
  expect(shape(rows)).toEqual(['◐ Six: step 5', '✓ Five: e', '✓ Four: d', '✓ Done: Three, Two, +1 more'])

  const shown = Object.fromEntries(rows.flatMap(seenSubjectIds).map(id => [id, 61 * MIN]))
  const looked = lookEnded(lookStarted(before, 60 * MIN), 60 * MIN + LOOK_MIN_MS, shown)!
  expect(shape(page(looked, 70 * MIN).rows)).toEqual(['◐ Six: step 5', '› 5 done'])
})

test('a named line shows two names, the newest first, and counts the rest as +N more', () => {
  const names = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven']
  const opened = after(null, names.map(n => `NEW: working | ${n} | x`).join('\n'), 10 * MIN)
  const closed = names.reduce((o, _, n) => after(o, `DONE: s${n + 1} | done`, (20 + 5 * n) * MIN), opened)

  expect(shape(page({ ...closed, lastLookAt: 15 * MIN }, 90 * MIN).rows)).toEqual([
    '✓ Seven: done',
    '✓ Six: done',
    '✓ Done: Five, Four, +3 more',
  ])
})

test('the Help legend explains every mark a row or group title draws, once each', () => {
  const drawn = new Set([
    ...Object.values(SUBJECT_MARKS).map(m => m.mark),
    IDLE_MARK.mark,
    WAITS_ON_YOU_MARK.mark,
    TASK_MARK.mark,
    ...Object.values(CLOSED_MARKS),
    ...Object.values(FINDING_GROUPS).map(g => g.mark),
    ...Object.values(NEEDS_YOU_MARKS).map(g => g.mark),
    ...Object.values(PR_MARKS).map(m => m.text),
  ])
  const explained = MARK_LEGEND.map(m => m.mark)

  expect(new Set(explained).size).toBe(explained.length)
  expect([...drawn].sort()).toEqual([...explained].sort())
  expect(MARK_LEGEND.filter(m => m.isRunning).map(m => m.mark)).toEqual([RUNNING_FRAMES[0]])
})

const MANY = 40
const manyChanged = () =>
  statusOf(
    Array.from({ length: MANY }, (_, n) => subject(`s${n + 1}`, 'working', `Piece ${n + 1}`, 'under way', 10)),
    {
      lastLookAt: minutes(0),
    },
  )
const shownAt = (ids: string[], at: number) => Object.fromEntries(ids.map(id => [id, at]))
const firstSix = Array.from({ length: 6 }, (_, n) => `s${n + 1}`)
const unseenIds = (o: SessionStatus) => o.subjects.filter(x => !isSubjectSeen(o, x)).map(x => x.id)

test('a look that showed the first 6 of 40 changed rows leaves the other 34 unseen', () => {
  const looked = lookEnded(lookStarted(manyChanged(), minutes(20)), minutes(21), shownAt(firstSix, minutes(20)))!
  const unseen = unseenIds(looked)

  expect(unseen).toHaveLength(MANY - firstSix.length)
  expect(unseen.some(id => firstSix.includes(id))).toBe(false)
})

test('a row shown only before its subject changed stays unseen, and a missed row stays unseen through a later look that misses it too', () => {
  const first = lookEnded(lookStarted(manyChanged(), minutes(20)), minutes(21), shownAt(['s1', 's2'], minutes(5)))!
  const second = lookEnded(lookStarted(first, minutes(25)), minutes(26), shownAt(['s3'], minutes(25)))!

  expect(unseenIds(first)).toHaveLength(MANY)
  expect(unseenIds(second)).toHaveLength(MANY - 1)
  expect(second.missedInLastLook).toMatchObject({ s1: minutes(0), s40: minutes(0) })
})

test('a look that counts every row, as the desktop pane does, marks every subject seen', () => {
  const looked = lookEnded(lookStarted(manyChanged(), minutes(20)), minutes(21), 'all')!

  expect(looked.missedInLastLook).toEqual({})
  expect(unseenIds(looked)).toEqual([])
})
