import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { withChild } from '../core/domain/status-children'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS } from '../core/view/timing'
import { allRows } from '../core/view/rows'
import { collapsedRows, withCollapse } from '../core/view/collapse'
import { milestoneRows, statusListRows } from '../core/view/status-folds'
import { statusKeyRows } from '../core/view/status-keys'
import type { SessionStatus } from '../types'
import { after, askItem, MIN, page } from './status-helpers'

const START = [
  'HEAD: Import | Making CSV import ready to demo',
  'NEW: working | CSV import | bad rows skipped',
  'NEW: queued | Demo script | outline not started',
  'NEW: working | Dark mode | toggle drawn',
].join('\n')
const GOAL = 'GOAL: Import ready to demo | done Parsing works; working Errors explained; queued Demo script'

const started = (): SessionStatus => after(null, START, 10)
const withGoal = (): SessionStatus => after(started(), GOAL, 20)
const headPart = (o: SessionStatus) => page(o, 40).rows.find(r => r.kind === 'part' && r.id === 'head')

const REPEAT = 'HEAD: Import | Skipping bad CSV rows'
const served = (): SessionStatus => after(withGoal(), `SERVES: s1 | m2\n${REPEAT}`, 30)

test('under a goal, the Now line hides while every key word of it is in a working subject’s row under a milestone, and shows while it says more', () => {
  expect(page(served(), 40).goal?.now).toBeNull()
  expect(page(after(served(), 'HEAD: Import | Making CSV import ready to demo', 35), 40).goal?.now).toBe(
    'Now: Making CSV import ready to demo',
  )
  expect(page(after(served(), 'HEAD: Import | Writing the demo script', 35), 40).goal?.now).toBe(
    'Now: Writing the demo script',
  )
})

test('under a goal, the Now line stays while the working subject it repeats sits under Other work', () => {
  expect(page(after(withGoal(), REPEAT, 30), 40).goal?.now).toBe('Now: Skipping bad CSV rows')
})

test('under a goal, the Now line stays while the working subject it repeats sits under a milestone the person folded', () => {
  const both = after(served(), 'SERVES: s3 | m2', 35)

  expect(page(both, 40).goal?.now).toBeNull()
  expect(page(both, 40, {}, [], ['m2']).goal?.now).toBe('Now: Skipping bad CSV rows')
})

test('under a goal, the Now line hides while it repeats a working subject drawn in its milestone’s place', () => {
  const started = after(
    null,
    'HEAD: Architecture plan | Moving hooks layer files\nNEW: working | Hooks layers | moving files',
    10,
  )
  const goal = after(
    started,
    'GOAL: Architecture cleaned up | working Hooks layers moved; queued Session data split',
    20,
  )
  const p = page(after(goal, 'SERVES: s1 | m1', 30), 40)

  expect(p.goal?.milestones.find(m => m.subject !== null)).toMatchObject({ id: 'm1', name: 'Hooks layers moved' })
  expect(p.goal?.now).toBeNull()
})

test('a milestone whose only subject is named alike, with no ask naming the milestone, draws the subject in its place with its name, text, ask and rows, and lists the subject among the page’s rows, where a fold saved on the subject’s own row hides none of them', () => {
  const linked = after(withGoal(), 'SERVES: s2 | m3\nLINK: i1 | s2', 30, new Set(['i1']))
  const child = {
    ref: 'draft',
    kind: 'subagent' as const,
    name: 'Draft script',
    startedAt: 32,
    endedAt: null,
    lastActivityAt: 10 * MIN,
  }
  const o = after(withChild(linked, child, 10 * MIN), 'LINK: c1 | s2', 33, new Set(['i1']))
  const p = page(o, 10 * MIN, {}, [askItem('i1')])
  const merged = p.goal?.milestones.find(m => m.subject !== null)

  expect(p.goal?.milestones.map(m => m.id)).toEqual(['m1', 'm2', 'm3'])
  expect(merged).toMatchObject({
    id: 'm3',
    name: 'Demo script',
    text: 'outline not started',
    tone: 'needsYou',
    place: 'next',
    subject: { kind: 'subject', id: 's2' },
  })
  expect(merged?.subject).toMatchObject({ ask: { id: 'i1', kind: 'question' } })
  expect(merged?.rows).toMatchObject([
    { kind: 'ask', id: 's2-ask', mark: '?', text: 'Ask i1?', ask: { id: 'i1', kind: 'question' }, branch: null },
    { kind: 'child', name: 'Draft script', branch: null },
  ])
  expect(statusListRows(p).map(r => r.id)).toContain('s2')
  expect(statusListRows(p, id => id === 's2')).toEqual(statusListRows(p))
})

test('a milestone keeps its own row when an ask names it, when its one subject is named otherwise, when it is done while its subject is open, or when its subject named alike was dropped, and merges once done beside a dropped subject', () => {
  const merges = (o: SessionStatus, asks: string[] = []) =>
    page(o, 40, {}, asks.map(askItem)).goal?.milestones.some(m => m.subject !== null)

  expect(merges(after(withGoal(), 'SERVES: s2 | m3', 30))).toBe(true)
  expect(merges(after(withGoal(), 'SERVES: s2 | m3\nLINK: i1 | m3', 30, new Set(['i1'])), ['i1'])).toBe(false)
  expect(merges(after(withGoal(), 'SERVES: s3 | m3', 30))).toBe(false)
  expect(merges(after(withGoal(), 'SERVES: s2 | m3\nDONE: m3 | script approved', 30))).toBe(false)
  expect(merges(after(withGoal(), 'SERVES: s2 | m3\nDROP: s2 | not needed\nDONE: m3 | approved', 30))).toBe(false)
  expect(merges(after(withGoal(), 'SERVES: s2 | m3\nDONE: s2 | script recorded', 30))).toBe(true)
  expect(
    merges(
      after(
        withGoal(),
        'SERVES: s2 | m3\nSERVES: s3 | m3\nDROP: s3 | not needed\nDONE: m3 | approved\nDONE: s2 | recorded',
        30,
      ),
    ),
  ).toBe(true)
})

test('the merged row draws whichever of the milestone and subject names has more key words, and the milestone name on a tie, so a narrower subject name never heads the milestone', () => {
  const named = (milestone: string, lines = 'SERVES: s2 | m3') =>
    page(
      after(after(started(), `${GOAL.replace(/Demo script$/, milestone)}`, 20), lines, 30),
      40,
    ).goal?.milestones.find(m => m.id === 'm3')
  const finished = 'SERVES: s2 | m3\nDONE: s2 | recorded\nDONE: m3 | approved'

  expect(named('Demo script recorded')).toMatchObject({
    name: 'Demo script recorded',
    subject: { name: 'Demo script' },
  })
  expect(named('Demo script recorded', finished)).toMatchObject({
    name: 'Demo script recorded',
    subject: { name: 'Demo script' },
  })
  expect(named('Script')).toMatchObject({ name: 'Demo script', subject: { id: 's2' } })
  expect(named('Demo scripts')).toMatchObject({ name: 'Demo scripts', subject: { id: 's2' } })
})

const DONE_WORK = [
  'SERVES: s2 | m3',
  'NEW: working | Script outline | drafting',
  'NEW: working | Voice over | recording',
  'SERVES: s4 | m3',
  'SERVES: s5 | m3',
  'DONE: s4 | outline written',
  'DONE: s5 | voice recorded',
].join('\n')
const beside = (lines = ''): SessionStatus => ({
  ...after(withGoal(), lines ? `${DONE_WORK}\n${lines}` : DONE_WORK, 30),
  lastLookAt: 40,
})
const merged = (o: SessionStatus, asks: string[] = []) =>
  page(o, 50, {}, asks.map(askItem)).goal?.milestones.find(m => m.subject !== null) ?? null

test('an open milestone draws its one open subject named alike in its place, with its seen done subjects in their done fold under it, so the name draws once', () => {
  const p = page(beside(), 50)
  const m = p.goal?.milestones.find(x => x.subject !== null)

  expect(p.goal?.milestones.map(x => x.id)).toEqual(['m1', 'm2', 'm3'])
  expect(m).toMatchObject({ id: 'm3', name: 'Demo script', foldCount: 2, subject: { id: 's2' } })
  expect(m?.rows).toMatchObject([{ kind: 'done-fold', id: 'm3-done', depth: 1, text: '2 done' }])
  expect(statusListRows(p).filter(r => r.kind === 'subject' && r.name === 'Demo script')).toHaveLength(1)
  expect(m && milestoneRows(m, id => id === 'm3-done').map(r => r.id)).toEqual(['m3-done', 's4', 's5'])
})

test('a done milestone draws its one done subject named alike in its place beside its other done subjects, so the name draws once, and folds to one muted line once seen', () => {
  const o = beside('DONE: s2 | script recorded\nDONE: m3 | script approved')
  const milestone = (p: ReturnType<typeof page>) => p.goal?.milestones.find(x => x.id === 'm3')
  const fresh = milestone(page({ ...o, lastLookAt: 20 }, 50))
  const p = page(o, 50)
  const m = milestone(p)

  expect(fresh).toMatchObject({ name: 'Demo script', mark: '✓', foldId: null, subject: { id: 's2' } })
  expect(fresh?.text).not.toBeNull()
  expect(fresh?.rows[0]?.id).toBe('s4')
  expect(m).toMatchObject({ name: 'Demo script', text: null, isMuted: true, foldId: 'm3-done', subject: { id: 's2' } })
  expect(m && milestoneRows(m, () => false)).toEqual([])
  expect(statusListRows(p).filter(r => r.kind === 'subject' && r.name === 'Demo script')).toHaveLength(1)
  expect(m && milestoneRows(m, id => id === 'm3-done').map(r => r.id)).toEqual(['s4', 's5'])
  expect(
    merged(
      beside('NEW: done | Demo script review | reviewed\nSERVES: s6 | m3\nDONE: s2 | recorded\nDONE: m3 | approved'),
    ),
  ).toBeNull()
})

test('an open milestone over a done subject named alike draws that subject without its name while new, ahead of the named fold, and folds it into the done fold once seen, even alone', () => {
  const finished = (lines: string, look: number) => ({
    ...after(withGoal(), `SERVES: s2 | m3\nSERVES: s3 | m3\n${lines}`, 30),
    lastLookAt: look,
  })
  const rowsOf = (o: SessionStatus) => page(o, 50).goal?.milestones.find(m => m.id === 'm3')?.rows ?? []
  const fresh = page({ ...after(finished('DONE: s2 | script recorded', 20), DONE_WORK, 35), lastLookAt: 20 }, 50)
  const m = fresh.goal?.milestones.find(x => x.id === 'm3')

  expect(m).toMatchObject({ name: 'Demo script', subject: null })
  expect(m?.rows.find(r => r.id === 's2')).toMatchObject({ kind: 'subject', name: 'script recorded', text: null })
  expect(m?.rows.flatMap(r => (r.kind === 'fold' ? [r.text] : []))).toEqual(['Done: Voice over'])
  expect(statusListRows(fresh).filter(r => r.kind === 'subject' && r.name === 'Demo script')).toHaveLength(0)
  expect(rowsOf(finished('DONE: s2 | script recorded', 40))).toMatchObject([
    { kind: 'subject', id: 's3' },
    { kind: 'done-fold', id: 'm3-done', text: '1 done' },
  ])
  expect(rowsOf(finished('DONE: s2 | Demo script', 20)).map(r => r.id)).toEqual(['s3', 'm3-done'])
})

test('folding the merged row is saved by its id and hides its done fold, and the keys fold and unfold the row and reach the done fold while it shows', () => {
  const p = page(beside(), 50)
  const isFolded = (id: string) => id === 'm3'
  const foldKey = (collapsed: (id: string) => boolean) =>
    statusKeyRows(p, () => false, collapsed)
      .find(t => t.id === 'm3')
      ?.keys.find(k => k.press.action === 'toggle-collapse')?.label

  expect(statusListRows(p, isFolded).map(r => r.id)).not.toContain('m3-done')
  expect(statusKeyRows(p).map(t => t.id)).toEqual(['goal', 'm3', 'm3-done'])
  expect(statusKeyRows(p, () => false, isFolded).map(t => t.id)).toEqual(['goal', 'm3'])
  expect([foldKey(() => false), foldKey(isFolded)]).toEqual(['Fold', 'Unfold'])
  const session = emptySession()
  const withStatus = { ...session, ledger: { ...session.ledger, overview: beside() } }
  expect(collapsedRows(withCollapse(withStatus, 'm3', true, 50))).toEqual(['m3'])
})

test('an open milestone keeps the merged row beside a second open subject named otherwise, nested under it and with the tone of a question on it, and draws its own row again once its subject finishes before other work, a second subject named alike opens, or its own ask hangs on it through done work', () => {
  const other = merged(beside('SERVES: s3 | m3'))

  expect(other?.rows).toMatchObject([
    { kind: 'subject', id: 's3', depth: 1 },
    { kind: 'done-fold', id: 'm3-done', depth: 1 },
  ])
  expect(other?.foldCount).toBe(3)
  expect(other?.tone).toBeNull()
  const asked = merged(after(beside('SERVES: s3 | m3'), 'LINK: i1 | s3', 45, new Set(['i1'])), ['i1'])
  expect(asked).toMatchObject({ id: 'm3', tone: 'needsYou', subject: { id: 's2' } })
  expect(merged(beside('SERVES: s3 | m3\nDONE: s2 | script recorded'))).toBeNull()
  expect(merged(beside('NEW: queued | Demo script review | not started\nSERVES: s6 | m3'))).toBeNull()
  expect(merged(after(beside(), 'LINK: i1 | s4', 45, new Set(['i1'])), ['i1'])).toBeNull()
})

test('a question or task held through finished work stays actionable on the open milestone', () => {
  const working = after(withGoal(), 'SET: s2 | working | drafting\nSERVES: s2 | m3', 25)
  const askIds = new Set(['i1'])
  const held = after(working, 'DONE: m3 | script written\nDONE: s2 | draft ready\nLINK: i1 | s2', 30, askIds)
  expect(held.subjects.find(s => s.id === 's2')?.status).toBe('done')
  for (const [kind, tone, label] of [
    ['question', 'needsYou', 'View question'],
    ['task', 'tasks', 'View task'],
  ] as const) {
    const items = [{ ...askItem('i1'), kind }]
    const session = emptySession()
    const view = sessionView({ ...session, ledger: { ...session.ledger, overview: held, items } }, 40, 0, NO_HOLDS)
    expect(allRows(view).find(row => row.id === 'i1')?.holdsUpLine).toBe('Holds up Demo script')
    const p = page(held, 40, {}, items)
    const milestone = p.goal?.milestones.find(m => m.id === 'm3')
    expect(milestone).toMatchObject({ mark: '●', tone, subject: null })
    const askRows = statusListRows(p).filter(row => row.kind === 'ask' && row.ask.id === 'i1')
    expect(askRows.map(row => row.id)).toEqual(['m3-ask'])
    expect(statusKeyRows(p).find(row => row.id === 'm3-ask')?.keys).toMatchObject([
      { label, press: { action: 'show-ask', askId: 'i1' } },
    ])
  }

  const shared = after(
    held,
    'NEW: working | Script edits | in progress\nSERVES: Script edits | m3\nLINK: i1 | Script edits',
    45,
    askIds,
  )
  const rows = statusListRows(page(shared, 50, {}, [askItem('i1')]))
  expect(rows.filter(row => row.kind === 'ask' && row.ask.id === 'i1').map(row => row.id)).toEqual(['s4-ask'])
})

test('an ask linked through finished work uses an existing owner elsewhere or the first open milestone', () => {
  const ask = askItem('i1')
  const askIds = new Set([ask.id])
  const linked = after(
    withGoal(),
    'SERVES: s1 | m2\nSERVES: s2 | m3\nLINK: i1 | s2\nDONE: s2 | draft ready',
    30,
    askIds,
  )
  for (const [lines, owner, name] of [
    ['LINK: i1 | s1', 's1-ask', 'CSV import'],
    ['LINK: i1 | m2', 'm2-ask', 'Errors explained'],
    ['LINK: i1 | s1\nDONE: s1 | imported', 'm2-ask', 'Errors explained'],
  ] as const) {
    const overview = after(linked, lines, 40, askIds)
    const session = emptySession()
    const view = sessionView({ ...session, ledger: { ...session.ledger, overview, items: [ask] } }, 45, 0, NO_HOLDS)
    expect(allRows(view).find(row => row.id === ask.id)?.holdsUpLine).toBe(`Holds up ${name}`)
    const p = page(overview, 45, {}, [ask])
    expect(p.goal?.milestones.find(m => m.id === 'm3')?.tone).toBe('needsYou')
    const drawn = statusListRows(p).filter(row => row.kind === 'ask' && row.ask.id === ask.id)
    expect(drawn.map(row => row.id)).toEqual([owner])
  }
})

test('with no goal and one open subject, named alike, the head drops its title and keeps its description, and keeps its title beside a second open subject or with a title named otherwise', () => {
  const alone = after(
    null,
    'HEAD: Import | Making CSV import ready to demo\nNEW: working | CSV import | bad rows skipped',
    10,
  )

  expect(headPart(alone)).toMatchObject({ text: null, description: 'Making CSV import ready to demo' })
  expect(headPart(after(alone, 'NEW: queued | Demo script | not started', 20))).toMatchObject({ text: 'Import' })
  expect(headPart(after(alone, 'HEAD: CSV export | Writing rows out', 20))).toMatchObject({ text: 'CSV export' })
})

test('with no goal and no other open subject, the head drops a title that names a finished subject drawn as a row, and keeps it once that subject folds', () => {
  const finished = after(
    after(null, 'HEAD: Import | Making CSV import ready\nNEW: working | CSV import | bad rows skipped', 10),
    'DONE: s1 | bad rows skipped',
    20,
  )
  const second = after(
    after(finished, 'HEAD: Dark mode | Drawing the toggle\nNEW: working | Dark mode | toggle drawn', 30),
    'DONE: s2 | toggle drawn',
    40,
  )
  const working = after(second, 'NEW: working | Search | index built', 50)

  const title = (o: SessionStatus) => {
    const row = headPart(o)
    return row?.kind === 'part' ? row.text : null
  }

  expect([finished, second, working].map(title)).toEqual(['Import', null, null])
  expect(title({ ...second, lastLookAt: 45 })).toBe('Dark mode')
})

test('a head with no rows under it is left out once the goal is met, and while no goal is set unless it has a description', () => {
  const linked = after(withGoal(), 'SERVES: s1 | m2\nSERVES: s2 | m3\nDROP: s3 | not needed', 25)
  const met = after(linked, 'DONE: s1 | explained\nDONE: s2 | written\nDONE: m2 | explained\nDONE: m3 | written', 30)
  const seen = { ...met, lastLookAt: 40 }
  const described = { ...seen, head: { title: 'Import', description: 'Making CSV import ready to demo' } }

  expect(page(seen, 50)).toMatchObject({ isEmpty: false, rows: [], goal: { isMet: true } })
  expect(page(described, 50).rows).toEqual([])
  expect(page(after(null, 'HEAD: Import | Making CSV import ready to demo', 10), 20).rows).toMatchObject([
    { kind: 'part', id: 'head', text: 'Import', description: 'Making CSV import ready to demo' },
  ])
})
