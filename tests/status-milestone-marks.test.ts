import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { Child, SessionStatus, SubjectStatus } from '../types'
import { after, askItem, page } from './status-helpers'

type Drawn = { mark: string; place: string; tone: string | null; form: 'one line' | 'two lines' }
type Delegate = { on: number; state: 'working' | 'blocked' | 'finished'; isSameName: boolean }
type Case = {
  saved: SubjectStatus
  rows: readonly SubjectStatus[]
  sameNamed?: number
  delegate?: Delegate
  isTurnRunning?: boolean
  asksOn?: readonly string[]
}

const NAMES = ['Image captions', 'Photo upload', 'Drag handles']
const BASE = after(
  null,
  'GOAL: Notes show images, documented | working Pictures usable; queued Docs written\nNEW: working | Sync | started',
  100,
)
const [M1] = BASE.milestones
const [SUBJECT] = BASE.subjects

function drawn({ saved, rows, sameNamed, delegate, isTurnRunning = false, asksOn = [] }: Case): Drawn {
  if (M1 === undefined || SUBJECT === undefined) throw new Error('the base Status has no milestone or subject')
  const nameOf = (n: number) => (n === sameNamed ? M1.name : (NAMES[n] ?? `Piece ${n}`))
  const child: Child[] = delegate
    ? [
        {
          id: 'c1',
          ref: 'herdr:t1',
          kind: 'delegate',
          name: delegate.isSameName ? nameOf(delegate.on) : 'Codex session',
          startedAt: 110,
          endedAt: delegate.state === 'finished' ? 150 : null,
          lastActivityAt: 110,
          delegateState: delegate.state,
          subjectId: `s${delegate.on + 1}`,
        },
      ]
    : []
  const o: SessionStatus = {
    ...BASE,
    milestones: BASE.milestones.map(m => (m.id === M1.id ? { ...m, status: saved } : m)),
    subjects: rows.map((status, n) => ({
      ...SUBJECT,
      id: `s${n + 1}`,
      name: nameOf(n),
      status,
      closedAt: status === 'done' ? 120 : null,
    })),
    serves: Object.fromEntries(rows.map((_, n) => [`s${n + 1}`, M1.id])),
    children: child,
    askSubjects: Object.fromEntries(asksOn.map((id, n) => [`i${n + 1}`, [id]])),
  }
  const items = asksOn.map((_, n) => askItem(`i${n + 1}`))
  const row = page(o, 200, { isTurnRunning }, items).goal?.milestones.find(m => m.id === M1.id)
  if (!row) throw new Error('the milestone is not drawn')

  return { mark: row.mark, place: row.place, tone: row.tone, form: row.subject ? 'one line' : 'two lines' }
}

const w = 'working'
const q = 'queued'
const o = 'waits-on-other'
const d = 'done'

type Marks = { quiet: string; turn: string }
const MARKS: { rows: SubjectStatus[]; working: Marks; queued: Marks; waiting: Marks; oneLine?: Marks }[] = [
  {
    rows: [],
    working: { quiet: '◐', turn: '●' },
    queued: { quiet: '○', turn: '○' },
    waiting: { quiet: '◌', turn: '◌' },
  },
  {
    rows: [d],
    working: { quiet: '◐', turn: '●' },
    queued: { quiet: '○', turn: '○' },
    waiting: { quiet: '◌', turn: '◌' },
  },
  {
    rows: [w],
    working: { quiet: '◐', turn: '●' },
    queued: { quiet: '◐', turn: '●' },
    waiting: { quiet: '◐', turn: '●' },
  },
  {
    rows: [q],
    working: { quiet: '◐', turn: '◐' },
    queued: { quiet: '○', turn: '○' },
    waiting: { quiet: '◌', turn: '◌' },
    oneLine: { quiet: '○', turn: '○' },
  },
  {
    rows: [o],
    working: { quiet: '◌', turn: '◌' },
    queued: { quiet: '◌', turn: '◌' },
    waiting: { quiet: '◌', turn: '◌' },
  },
  {
    rows: [w, w],
    working: { quiet: '◐', turn: '●' },
    queued: { quiet: '◐', turn: '●' },
    waiting: { quiet: '◐', turn: '●' },
  },
  {
    rows: [w, q],
    working: { quiet: '◐', turn: '●' },
    queued: { quiet: '◐', turn: '●' },
    waiting: { quiet: '◐', turn: '●' },
  },
  {
    rows: [w, o],
    working: { quiet: '◐', turn: '●' },
    queued: { quiet: '◐', turn: '●' },
    waiting: { quiet: '◐', turn: '●' },
  },
  {
    rows: [q, q],
    working: { quiet: '◐', turn: '◐' },
    queued: { quiet: '○', turn: '○' },
    waiting: { quiet: '◌', turn: '◌' },
    oneLine: { quiet: '○', turn: '○' },
  },
  {
    rows: [o, q],
    working: { quiet: '◐', turn: '◐' },
    queued: { quiet: '◌', turn: '◌' },
    waiting: { quiet: '◌', turn: '◌' },
  },
  {
    rows: [o, o],
    working: { quiet: '◌', turn: '◌' },
    queued: { quiet: '◌', turn: '◌' },
    waiting: { quiet: '◌', turn: '◌' },
  },
  {
    rows: [d, w],
    working: { quiet: '◐', turn: '●' },
    queued: { quiet: '◐', turn: '●' },
    waiting: { quiet: '◐', turn: '●' },
  },
  {
    rows: [d, q],
    working: { quiet: '◐', turn: '◐' },
    queued: { quiet: '○', turn: '○' },
    waiting: { quiet: '◌', turn: '◌' },
  },
  {
    rows: [d, o],
    working: { quiet: '◌', turn: '◌' },
    queued: { quiet: '◌', turn: '◌' },
    waiting: { quiet: '◌', turn: '◌' },
  },
]
const SAVED = [
  { saved: w, column: 'working' },
  { saved: q, column: 'queued' },
  { saved: o, column: 'waiting' },
] as const

const formsOf = (rows: readonly SubjectStatus[]) => [
  undefined,
  ...rows.flatMap((status, n) => (status === 'done' ? [] : [n])),
]

test('an open milestone draws the mark its open work has, in one line or two, with the turn running or not', () => {
  const wrong = MARKS.flatMap(line =>
    SAVED.flatMap(({ saved, column }) =>
      formsOf(line.rows).flatMap(sameNamed =>
        (['quiet', 'turn'] as const).flatMap(when => {
          const row = drawn({ saved, rows: line.rows, sameNamed, isTurnRunning: when === 'turn' })
          const marks = row.form === 'one line' ? (line.oneLine ?? line[column]) : line[column]
          const want = marks[when]
          return row.mark === want
            ? []
            : [`${saved} over [${line.rows}], ${row.form}, ${when}: ${row.mark}, not ${want}`]
        }),
      ),
    ),
  )

  expect(wrong).toEqual([])
})

test('an open milestone draws ● under way while a delegate works under any of its rows, whatever the row or the milestone was saved as', () => {
  const wrong = MARKS.flatMap(line =>
    SAVED.flatMap(({ saved }) =>
      formsOf(line.rows).flatMap(sameNamed =>
        line.rows.flatMap((_, on) =>
          [true, false].flatMap(isSameName =>
            [true, false].flatMap(isTurnRunning => {
              const delegate = { on, state: 'working', isSameName } as const
              const row = drawn({ saved, rows: line.rows, sameNamed, delegate, isTurnRunning })
              return row.mark === '●' && row.place === 'now'
                ? []
                : [`${saved} over [${line.rows}], ${row.form}, delegate on ${on}: ${row.mark} ${row.place}`]
            }),
          ),
        ),
      ),
    ),
  )

  expect(wrong).toEqual([])
})

test('an open ask takes the turn from the working row it holds, and never hides a delegate at work', () => {
  const lines: (Case & { want: string })[] = [
    { saved: w, rows: [w, w], asksOn: ['s1'], isTurnRunning: true, want: '●' },
    { saved: w, rows: [w, w], asksOn: ['s1', 's2'], isTurnRunning: true, want: '◐' },
    { saved: w, rows: [w, q], asksOn: ['s1'], isTurnRunning: true, want: '◐' },
    { saved: w, rows: [], asksOn: ['m1'], isTurnRunning: true, want: '◐' },
    { saved: w, rows: [w], asksOn: ['s1'], delegate: { on: 0, state: 'working', isSameName: true }, want: '●' },
    { saved: w, rows: [w], asksOn: ['s1'], delegate: { on: 0, state: 'blocked', isSameName: false }, want: '◐' },
  ]
  for (const { want, ...line } of lines)
    for (const sameNamed of formsOf(line.rows))
      expect(drawn({ ...line, sameNamed })).toMatchObject({ mark: want, tone: 'needsYou', place: 'now' })
})

test('a one-line milestone draws its same-named delegate’s ◆ while it waits on the person, and stays under way once that delegate finished', () => {
  const line = (rows: SubjectStatus[], state: Delegate['state']) =>
    drawn({ saved: w, rows, sameNamed: 0, delegate: { on: 0, state, isSameName: true } })

  expect(line([w], 'blocked')).toMatchObject({ mark: '◆', tone: 'needsYou', form: 'one line' })
  expect(line([w, q], 'blocked')).toMatchObject({ mark: '◆', tone: 'needsYou', form: 'one line' })
  expect(line([w], 'finished')).toMatchObject({ mark: '◐', form: 'one line' })
  expect(line([w, q], 'finished')).toMatchObject({ mark: '◐', form: 'one line' })
})
