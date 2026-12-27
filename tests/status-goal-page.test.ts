import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { IDLE_MARK, SUBJECT_MARKS } from '../core/view/help'
import { EMPTY } from '../core/domain/ledger'
import { collapsedRows, settledCollapses, withCollapse } from '../core/view/collapse'
import { allRows } from '../core/view/rows'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { withChild } from '../core/domain/status-children'
import { setTypedGoal } from '../core/domain/status-goal-ops'
import { statusKeyRows } from '../core/view/status-keys'
import { everyStatusRow, milestoneRows, shownMilestones, unfoldedRows } from '../core/view/status-folds'
import { MORE_OPEN_ID } from '../core/view/status-work-folds'
import { NO_HOLDS } from '../core/view/timing'
import type { SessionStatus } from '../types'
import { after, askItem, page, shape } from './status-helpers'

const START = [
  'HEAD: Import | Lining up the Friday demo',
  'NEW: working | CSV import | bad rows skipped',
  'NEW: queued | Error copy | not started',
  'NEW: working | Dark mode | toggle drawn',
  'NEW: queued | Logo refresh | not started',
].join('\n')
const GOAL = 'GOAL: Import ready to demo | done Parsing works; working Errors explained; queued Demo script'

const withGoal = (): SessionStatus => after(after(null, START, 10), GOAL, 20)

const linked = (): SessionStatus =>
  after(
    withGoal(),
    'SERVES: s1 | m2\nSERVES: s2 | m2\nSERVES: s3 | -\nSERVES: s4 | -\nLINK: i1 | s2',
    30,
    new Set(['i1']),
  )

test('a goal shows its open milestones as a path with its finished one after them, its Edit comes before its milestones in the order j and k move, and the head draws as its Now line', () => {
  const p = page(linked(), 40, {}, [askItem('i1')])

  expect(p.goal).toMatchObject({ label: 'Goal' })
  expect(p.goal?.milestones.map(m => m.place)).toEqual(['now', 'next'])
  expect(p.goal?.text).toBe('Import ready to demo')
  expect(p.goal?.now).toBe('Now: Lining up the Friday demo')
  expect(p.head).not.toBeNull()
  expect(p.goal?.milestones.map(m => `${m.mark} ${m.name}`)).toEqual(['◐ Errors explained', '○ Demo script'])
  expect(shape(p.rows)).toEqual(['2 more open ›', '✓ Parsing works'])
  expect(statusKeyRows(p).map(t => [t.id, t.keys.map(k => k.label)])).toEqual([
    ['goal', ['Edit', 'Remove']],
    ['m2', ['Fold']],
    ['s2-ask', ['View question']],
    ['more-open-work', ['2 more open']],
  ])
})

test('work that serves a milestone draws under it one step in, and open work the goal does not need sits behind one line that counts it, new or seen', () => {
  const seen = { ...linked(), lastLookAt: 35 }
  const changed = after(seen, 'SET: s4 | working | new logo drawn', 50, new Set(['i1']))
  const p = page(seen, 40, {}, [askItem('i1')])
  const isOpen = (id: string) => id === MORE_OPEN_ID

  expect(p.goal?.milestones.map(m => shape(m.rows))).toEqual([
    ['○ Error copy: not started', '└ ? Ask i1?', '◐ CSV import: bad rows skipped'],
    [],
  ])
  expect(shape(p.rows)).toEqual(['2 more open ›', '✓ Parsing works'])
  expect(shape(unfoldedRows(page(changed, 60, {}, [askItem('i1')]).rows, isOpen))).toEqual([
    '2 more open ›',
    '◐ Logo refresh: new logo drawn',
    '◐ Dark mode: toggle drawn',
    '✓ Parsing works',
  ])
  expect(unfoldedRows(p.rows, isOpen).map(r => r.depth)).toEqual([0, 0, 0, 0])
})

test('while milestones are open, finished milestones and unseen finished work sit behind one line after all open work, which counts what was dropped apart', () => {
  const seen = { ...linked(), lastLookAt: 35 }
  const finished = after(seen, 'DONE: s1 | import ships', 50, new Set(['i1']))
  const more = after(
    seen,
    ['NEW: working | Parser | x', 'NEW: working | Icons | x', 'SERVES: s5 | m2', 'SERVES: s6 | -'].join('\n'),
    40,
    new Set(['i1']),
  )
  const closed = [
    'DROP: s6 | not needed',
    'DONE: s1 | import ships',
    'DONE: s5 | parses',
    'DONE: s3 | toggle ships',
  ].reduce((o, line, n) => after(o, line, 46 + 2 * n, new Set(['i1'])), more)
  const pageOf = (o: SessionStatus) => page(o, 80, {}, [askItem('i1')])
  const openRows = (o: SessionStatus) => shape(unfoldedRows(pageOf(o).rows, id => id === 'finished-work'))

  expect(pageOf(finished).goal?.milestones.map(m => shape(m.rows))).toEqual([
    ['○ Error copy: not started', '└ ? Ask i1?'],
    [],
  ])
  expect(openRows(finished)).toEqual(['2 more open ›', '2 done ›', '✓ Parsing works', '✓ CSV import: import ships'])
  expect(shape(pageOf({ ...finished, lastLookAt: 70 }).rows)).toEqual(['2 more open ›', '✓ Parsing works'])
  expect(openRows(closed)).toEqual([
    '○ Logo refresh: not started',
    '4 done, 1 dropped ›',
    '✓ Parsing works',
    '✓ Dark mode: toggle ships',
    '✓ Parser: parses',
    '✓ CSV import: import ships',
    '✗ Icons: not needed',
  ])
})

test('open work the goal does not need shows as rows while the goal has no milestones, and without a goal nothing splits', () => {
  const unlinked = { ...after(withGoal(), 'SERVES: s1 | m2', 30), lastLookAt: 5 }
  const typed = { ...setTypedGoal(after(null, START, 10), 'Ship 2.6', 15), serves: { s3: 'none' }, lastLookAt: 5 }
  const noGoal = { ...after(null, START, 10), serves: { s3: 'none' }, lastLookAt: 25 }

  expect(shape(page(unlinked, 40).goal?.milestones[0]?.rows ?? [])).toEqual(['◐ CSV import: bad rows skipped'])
  expect(shape(page(unlinked, 40).rows)).toEqual(['3 more open ›', '✓ Parsing works'])
  expect(shape(page(typed, 20).rows)).toEqual([
    '◐ CSV import: bad rows skipped',
    '○ Error copy: not started',
    '○ Logo refresh: not started',
    '◐ Dark mode: toggle drawn',
  ])
  expect(
    page(noGoal, 30)
      .rows.filter(r => r.kind === 'part')
      .map(r => r.id),
  ).toEqual(['head'])
})

test('work outside the goal that waits on the person stays a row above the folds, with its ask under it', () => {
  const held = after(
    after(
      withGoal(),
      'SERVES: s1 | m2\nSERVES: s3 | m2\nSERVES: s4 | -\nLINK: i1 | s4\nLINK: i2 | s2',
      30,
      new Set(['i1', 'i2']),
    ),
    'NEW: queued | Release notes | not started\nNEW: queued | Sticker sheet | not started\nSERVES: s6 | -',
    32,
    new Set(['i1', 'i2']),
  )
  const looked = { ...held, lastLookAt: 40 }

  expect(shape(page(looked, 45, {}, [askItem('i1'), askItem('i2')]).rows)).toEqual([
    '○ Error copy: not started',
    '└ ? Ask i2?',
    '○ Logo refresh: not started',
    '└ ? Ask i1?',
    '2 more open ›',
    '✓ Parsing works',
  ])
  expect(shape(page(looked, 45).rows)).toEqual(['4 more open ›', '✓ Parsing works'])
})

test('running work draws with the open milestone its subject serves, also when the subject is done, and running work linked to no subject sits behind the line that counts open work', () => {
  const MIN = 60_000
  let o = after(after(withGoal(), 'SERVES: s1 | m2\nSERVES: s2 | m2', 30), 'DONE: s1 | bad rows skipped', 31)
  for (const ref of ['review', 'loose'])
    o = withChild(
      o,
      { ref, kind: 'subagent', name: `Check ${ref}`, startedAt: 32, endedAt: null, lastActivityAt: 10 * MIN },
      10 * MIN,
    )
  const p = page({ ...after(o, 'LINK: c1 | s1', 33), lastLookAt: 40 }, 10 * MIN)
  const m2 = p.goal?.milestones.find(m => m.id === 'm2')
  const listed = shape(unfoldedRows(p.rows, id => id === MORE_OPEN_ID))

  expect(m2?.rows.filter(r => r.kind === 'child')).toMatchObject([{ name: 'Check review', depth: 1, branch: null }])
  expect(listed).toContain('● Check loose')
  expect(listed).not.toContain('● Check review')
})

test('a queued milestone draws as worked on once work that serves it is working, and as waiting once that work waits outside, keeping where it stands', () => {
  const served = after(withGoal(), 'SERVES: s4 | m3\nSET: m3 | queued | after the logo\nWAS: m3 | a slide deck', 30)
  const looked = { ...served, lastLookAt: 35 }
  const demo = (o: SessionStatus) => page(o, 60).goal?.milestones.find(m => m.id === 'm3')

  expect(demo(served)).toMatchObject({ mark: SUBJECT_MARKS.queued.mark })
  expect(demo(after(looked, 'SET: s4 | working | logo drawn', 50))).toMatchObject({
    mark: IDLE_MARK.mark,
    text: 'after the logo',
    was: null,
  })
  expect(demo(after(looked, 'SET: s4 | waits-on-other | with the designer', 50))).toMatchObject({
    mark: SUBJECT_MARKS['waits-on-other'].mark,
  })
  expect(
    demo(after(looked, 'SET: s4 | working | logo drawn\nSET: m3 | queued | script after the logo', 50)),
  ).toMatchObject({
    mark: IDLE_MARK.mark,
    text: 'script after the logo',
  })
})

test('a typed goal waits for its milestones, and a goal whose milestones are all done reads met with a done check and its head heading the work still open', () => {
  const typed = setTypedGoal(linked(), 'Ship 2.6 with import', 45)
  const met = after(linked(), 'DONE: m2 | explained\nDONE: m3 | written', 50)

  expect(page(typed, 46).goal).toMatchObject({
    label: 'Goal',
    was: 'Import ready to demo',
    milestones: [],
  })
  expect(page(met, 55).goal).toMatchObject({
    label: 'Goal met',
    isMet: true,
    now: null,
    mark: { mark: SUBJECT_MARKS.done.mark, tone: 'success' },
  })
  expect(shape(page(met, 55).rows).slice(0, 3)).toEqual(['3 done ›', '== Import', '◐ CSV import: bad rows skipped'])
  expect(page(linked(), 40).rows.some(r => r.kind === 'part')).toBe(false)
  expect(page(linked(), 40).goal).toMatchObject({ mark: null, milestonesLine: null })
  expect(
    statusKeyRows(page(met, 55))
      .find(t => t.id === 'goal')
      ?.keys.map(k => k.label),
  ).toEqual(['Set a goal', 'Remove'])
})

test('a met goal keeps its milestones drawn while work under them is open or held', () => {
  const met = after(linked(), 'DONE: m2 | explained\nDONE: m3 | written', 50, new Set(['i1']))
  const held = page(met, 55, {}, [askItem('i1')])

  expect(held.goal?.milestonesLine).toBeNull()
  expect(
    statusKeyRows(held)
      .find(t => t.id === 's2-ask')
      ?.keys.map(k => k.label),
  ).toEqual(['View question'])
})

test('a met goal keeps its milestones behind the fold of finished work until the person has seen a delegate under them finish, then names them in one line, and a delegate that waits on the person stays a row', () => {
  const met = after(linked(), 'DONE: m2 | explained\nDONE: m3 | written\nDONE: s1 | parsed\nDONE: s2 | explained', 50)
  const delegate = (endedAt: number | null, delegateState: 'blocked' | 'finished') =>
    after(
      withChild(
        met,
        {
          ref: 'review',
          kind: 'subagent',
          name: 'Review bot',
          startedAt: 52,
          endedAt,
          lastActivityAt: 53,
          delegateState,
        },
        54,
      ),
      'LINK: c1 | s1',
      54,
    )
  const waiting = page(delegate(null, 'blocked'), 55)
  const finished = { ...delegate(54, 'finished'), lastLookAt: 53 }

  expect(waiting.goal?.milestonesLine).toBeNull()
  expect(shape(waiting.rows)).toContain('◆ Review bot')
  expect(shape(page(finished, 55).rows)[0]).toBe('4 done ›')
  expect(shape(everyStatusRow(page(finished, 55)))).toContain('✓ Review bot')
  expect(page(finished, 55).goal?.milestonesLine).toBeNull()
  expect(page({ ...finished, lastLookAt: 55 }, 56).goal?.milestonesLine).not.toBeNull()
})

test('a met goal keeps its milestones and their finished work behind one line until the person looks, then names its milestones in one line with no key, until a new milestone or a new finish draws them again', () => {
  const met = after(linked(), 'DONE: m2 | explained\nDONE: m3 | written', 50)
  const fresh = page(after(met, 'DONE: s1 | parsed\nDONE: s2 | explained', 51), 55)
  const looked = { ...after(met, 'DONE: s1 | parsed\nDONE: s2 | explained', 51), lastLookAt: 56 }
  const seen = page(looked, 57)

  expect(fresh.goal?.milestonesLine).toBeNull()
  expect(shownMilestones(fresh.goal)).toEqual([])
  expect(shape(fresh.rows)[0]).toBe('5 done ›')
  expect(everyStatusRow(fresh).map(r => r.id)).toEqual(expect.arrayContaining(['m1', 'm2', 'm3', 's1', 's2']))
  expect(seen.goal?.milestonesLine).toBe('Parsing works, Errors explained, +1 more')
  expect(shownMilestones(seen.goal)).toEqual([])
  expect(statusKeyRows(seen).map(t => t.id)).toEqual(['goal'])

  const added = after(looked, 'MILESTONE: queued | Docs written | not started', 60)
  expect(page(added, 61).goal?.milestonesLine).toBeNull()
  const finished = after(looked, 'NEW: done | Release notes | written\nSERVES: s5 | m3', 60)
  expect(page(finished, 61).goal?.milestonesLine).toBeNull()
  expect(page({ ...finished, lastLookAt: 62 }, 63).goal?.milestonesLine).not.toBeNull()
})

test('a met goal keeps its milestones behind one line while one dropped since the last look is listed, then names the rest in one line once the person looks', () => {
  const finished = after(linked(), 'DONE: s1 | parsed\nDONE: s2 | explained', 40)
  const dropped = after({ ...finished, lastLookAt: 45 }, 'DONE: m2 | explained\nDROP: m3 | cut', 50)
  const looked = { ...dropped, lastLookAt: 55 }

  expect(shape(page(dropped, 52).rows)[0]).toBe('2 done, 1 dropped ›')
  expect(shape(everyStatusRow(page(dropped, 52)))).toContain('✗ Demo script: cut')
  expect(page(dropped, 52).goal?.milestonesLine).toBeNull()
  expect(page(looked, 56).goal?.milestonesLine).toBe('Parsing works, Errors explained')
})

test('an ask linked to a milestone names it as what it holds up, and a milestone shows its was line only once it changed after the goal was set and since the last look', () => {
  const o = { ...after(withGoal(), 'LINK: i1 | m3', 30, new Set(['i1'])), lastLookAt: 15 }
  const held = { ...emptySession(), ledger: { ...EMPTY, items: [askItem('i1')], overview: o } }
  const view = sessionView(held, 40, 0, NO_HOLDS)
  const wasOf = (x: SessionStatus) => page(x, 60, {}, [askItem('i1')]).goal?.milestones.map(m => m.was)

  expect(allRows(view).find(r => r.id === 'i1')?.holdsUpLine).toBe('Holds up Demo script')
  expect(wasOf({ ...after(withGoal(), 'WAS: m2 | demo by hand', 20), lastLookAt: 15 })).toEqual([null, null])
  const changed = after(o, 'WAS: m2 | demo by hand', 50, new Set(['i1']))
  expect(wasOf(changed)).toEqual(['demo by hand', null])
  expect(wasOf({ ...changed, lastLookAt: 55 })).toEqual([null, null])
})

const withDelegate = (o: SessionStatus, delegateState: 'working' | 'blocked') =>
  after(
    withChild(
      o,
      {
        ref: 'review',
        kind: 'subagent',
        name: 'Review bot',
        startedAt: 32,
        endedAt: null,
        lastActivityAt: 33,
        delegateState,
      },
      34,
    ),
    'LINK: c1 | s1',
    34,
    new Set(['i1']),
  )
const asked = [askItem('i1')]
const sessionOf = (status: SessionStatus, items = asked) => ({
  ...emptySession(),
  ledger: { ...EMPTY, overview: status, items },
})
const foldPress = (id: string) => ({ action: 'toggle-collapse', id })

test('a milestone or a subject with rows under it folds by its name, which hides its rows from the list and from j and k', () => {
  const o = withDelegate(linked(), 'working')
  const p = page(o, 40, {}, asked)
  const m2 = p.goal?.milestones.find(m => m.id === 'm2')
  const s1 = m2?.rows.find(r => r.id === 's1')
  const folded = new Set(['m2', 's1'])
  const isCollapsed = (id: string) => folded.has(id)

  expect(m2?.foldCount).toBe(2)
  expect(s1).toMatchObject({ kind: 'subject', foldCount: 1 })
  expect(milestoneRows(m2!, isCollapsed)).toEqual([])
  expect(
    unfoldedRows(
      m2!.rows,
      () => false,
      id => id === 's1',
    ).map(r => r.id),
  ).toEqual(['s2', 's2-ask', 's1'])
  expect(statusKeyRows(p).map(t => t.id)).toEqual(['goal', 'm2', 's2-ask', 's1', MORE_OPEN_ID])
  expect(statusKeyRows(p, () => false, isCollapsed).map(t => [t.id, t.keys.map(k => k.press)])).toEqual([
    ['goal', [{ action: 'type-goal', text: 'Import ready to demo' }, { action: 'remove-goal' }]],
    ['m2', [foldPress('m2')]],
    [MORE_OPEN_ID, [{ action: 'toggle-fold', foldId: MORE_OPEN_ID }]],
  ])
})

test('a parent’s fold opens once something new under it waits on the person, and stays open after it stops waiting', () => {
  const o = withDelegate(linked(), 'working')
  const blocked = withDelegate(linked(), 'blocked')
  const askedAgain = after(o, 'LINK: i2 | s1', 45, new Set(['i1', 'i2']))
  const collapsed = withCollapse(withCollapse(sessionOf(o), 'm2', true, 41), 's1', true, 41)

  expect(collapsedRows(collapsed).sort()).toEqual(['m2', 's1'])
  expect(collapsedRows({ ...collapsed, ledger: sessionOf(blocked).ledger })).toEqual([])
  const reopened = settledCollapses({ ...collapsed, ledger: sessionOf(askedAgain, [...asked, askItem('i2')]).ledger })
  expect(collapsedRows(reopened)).toEqual(['s1'])
  expect(collapsedRows({ ...reopened, ledger: sessionOf(o).ledger })).toEqual(['s1'])
})

test('a fold made while a delegate waits opens when that delegate waits again, and goes once its subject has no work under it', () => {
  const blocked = withDelegate(linked(), 'blocked')
  const working = withDelegate(linked(), 'working')
  const folded = withCollapse(sessionOf(blocked), 's1', true, 41)
  expect(collapsedRows(folded)).toEqual(['s1'])
  const unblocked = settledCollapses({ ...folded, ledger: sessionOf(working).ledger })
  expect(collapsedRows(unblocked)).toEqual(['s1'])
  expect(collapsedRows({ ...unblocked, ledger: sessionOf(blocked).ledger })).toEqual([])
  expect(settledCollapses({ ...folded, ledger: sessionOf(linked()).ledger }).collapsed).toEqual({})
})

test('every milestone with work under it folds by its name before it is done: the one under way, the next and one under Later', () => {
  const goal =
    'GOAL: Import ready to demo | done Parsing works; working Errors explained; queued Demo script; queued Docs written'
  const o = after(
    after(after(null, START, 10), goal, 20),
    'SERVES: s1 | m2\nSERVES: s2 | m3\nSERVES: s4 | m4\nSERVES: s3 | -',
    30,
  )
  const p = page(o, 40)
  const open = (p.goal?.milestones ?? []).filter(m => m.mark !== '✓')
  const folded = new Set(open.map(m => m.id))
  const targets = statusKeyRows(
    p,
    () => false,
    id => folded.has(id),
  )

  expect(open.map(m => [m.place, m.foldCount > 0])).toEqual([
    ['now', true],
    ['next', true],
    ['later', true],
  ])
  for (const m of open) {
    expect(milestoneRows(m, id => folded.has(id))).toEqual([])
    expect(targets.find(t => t.id === m.id)?.keys.map(k => k.press)).toContainEqual(foldPress(m.id))
  }
})
