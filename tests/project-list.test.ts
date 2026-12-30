import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { SessionSummary, SummaryAsk, SummaryStep } from '../core/domain/session-tree'
import { projectList, type ListedProject, type ProjectList } from '../core/view/project-list'
import { askedBy, sessionOf, type PutAway } from '../core/view/put-away'
import { buildScopedView, type LiveTerminal } from '../core/view/scoped-view'
import { ask, helper, keyOf, session, terminal } from './scoped-sessions'

const step = (id: string, state: SummaryStep['state']): SummaryStep => ({ id, name: id, state })
const idle = (id: string, changes: Partial<SessionSummary> = {}) =>
  session(id, null, { repo: `tidehouse/${id}`, state: 'idle', ...changes })
const page = idle('page')

type Options = NonNullable<Parameters<typeof projectList>[2]> & { unread?: string[]; terminals?: LiveTerminal[] }
const listOf = (others: SessionSummary[], { unread = [], terminals, ...o }: Options = {}): ProjectList =>
  projectList(
    buildScopedView({
      summaries: [page, ...others],
      scope: { kind: 'all' },
      unreadSessionKeys: unread.map(keyOf),
      terminals,
    }),
    keyOf('page'),
    o,
  )

const statesOf = ({ projects }: ProjectList) => projects.map(p => [p.name, p.state])
const projectIn = ({ projects }: ProjectList, name: string): ListedProject => {
  const project = projects.find(p => p.name === name)
  if (!project) throw new Error('No project named ' + name)
  return project
}
const rowIn = (list: ProjectList, name: string) => {
  const { row } = projectIn(list, name)
  if (!row) throw new Error('Nothing waits in ' + name)
  return row
}
const putAwayOf = (list: ProjectList, name: string): PutAway => {
  const row = rowIn(list, name)
  return { id: row.id, sessionKey: sessionOf(row), asked: askedBy(row), at: 60 }
}

const asking = idle('asking', { asks: [ask('Which port?', 50)] })
const stopped = idle('stopped', { asks: [ask('It ran out of credit', 10, 'stop')] })
const working = idle('working', {
  state: 'running',
  isTurnRunning: true,
  steps: [step('Draw it', 'done'), step('Ship it', 'under-way'), step('Tell people', 'to-come')],
})
const finished = idle('finished', { steps: [step('Draw it', 'done'), step('Ship it', 'done')] })

describe('projectList', () => {
  test('lists what waits, then the stopped, the working, the quiet and the finished, each with what it says', () => {
    const list = listOf([finished, idle('quiet'), working, stopped, asking])

    expect(statesOf(list).filter(([name]) => name !== 'page')).toEqual([
      ['asking', 'asks'],
      ['stopped', 'stopped'],
      ['working', 'working'],
      ['quiet', 'idle'],
      ['finished', 'done'],
    ])
    expect(list.projects.filter(p => p.isOneLine).map(p => p.name)).toEqual(
      list.projects.filter(p => p.isQuiet).map(p => p.name),
    )
    expect(projectIn(list, 'asking')).toMatchObject({ words: 'Which port?', isOneLine: false, line: null })
    expect(projectIn(list, 'stopped').words).toBe('It ran out of credit')
    expect(projectIn(list, 'working')).toMatchObject({
      words: 'Ship it',
      line: { steps: ['done', 'under-way', 'to-come'], isReached: false },
      label: 'working, working: Ship it',
    })
    expect(projectIn(list, 'finished')).toMatchObject({ line: { isReached: true }, label: 'finished, finished' })
  })

  test('shows the goal of the coordinator, and without one the goal of the session that worked last', () => {
    const repo = 'tidehouse/harbor'
    const lead = session('lead', null, { repo, steps: [step('Open', 'done'), step('Close', 'to-come')] })
    const run = session('run', 'lead', { repo, writtenAt: 9_000, steps: [step('Paint', 'done')] })
    const early = session('early', null, { repo, steps: [step('Sand', 'to-come')] })
    const late = session('late', null, { repo, writtenAt: 5_000, steps: [step('Paint', 'done')] })

    expect(projectIn(listOf([lead, run]), 'harbor')).toMatchObject({
      opens: keyOf('lead'),
      line: { steps: ['done', 'to-come'] },
    })
    expect(projectIn(listOf([early, late]), 'harbor')).toMatchObject({
      opens: keyOf('late'),
      line: { steps: ['done'] },
    })
  })

  test('keeps the goal of one of two working sessions as the other saves, until it stops', () => {
    const repo = 'tidehouse/harbor'
    const at = (id: string, writtenAt: number, isTurnRunning = true) =>
      session(id, null, { repo, writtenAt, isTurnRunning, state: isTurnRunning ? 'running' : 'idle' })
    const first = listOf([at('one', 6_000), at('two', 5_000)])
    const opensOf = (...both: SessionSummary[]) => projectIn(listOf(both, { last: first.projects }), 'harbor').opens

    expect(projectIn(first, 'harbor').opens).toBe(keyOf('one'))
    expect(opensOf(at('one', 6_000), at('two', 9_000))).toBe(keyOf('one'))
    expect(opensOf(at('one', 6_000, false), at('two', 9_000))).toBe(keyOf('two'))
  })

  test('says the step of a session that works, on the line of an idle coordinator’s goal', () => {
    const repo = 'tidehouse/harbor'
    const works = { repo, state: 'running', isTurnRunning: true } as const
    const steps = [step('Paint', 'under-way'), step('Launch', 'to-come')]
    const lead = session('lead', null, { repo, state: 'idle', hasCoordinatorLabel: true, steps })
    const other = session('other', null, works)
    const run = session('run', 'lead', { ...works, steps: [step('Sand', 'under-way')] })
    const line = { steps: ['under-way', 'to-come'], isReached: false }
    const harborWith = (...sessions: SessionSummary[]) => projectIn(listOf(sessions), 'harbor')

    expect(harborWith(lead, other)).toMatchObject({ state: 'working', words: 'Working', line })
    expect(harborWith(lead, other, run)).toMatchObject({ state: 'working', words: 'Sand', line })
    expect(harborWith({ ...lead, ...works }, other, run)).toMatchObject({ words: 'Paint', line })
  })

  test('says that a project can’t be reached', () => {
    expect(projectIn(listOf([idle('away', { state: 'unreachable' })]), 'away')).toMatchObject({
      words: 'unreachable',
      isOneLine: false,
      isQuiet: true,
    })
  })

  test('is empty while the person has no other project', () => {
    expect(listOf([]).projects).toEqual([])
  })

  test('keeps each project’s place, form and row while the person stays, and sorts them afresh when they come back', () => {
    const later = (o: Partial<SessionSummary>) => idle('second', o)
    const first = listOf([asking, later({}), working])
    const last = first.projects
    const more = { asks: [ask('Older question', 1), ask('Which port?', 50)] }
    const others = [idle('asking', more), later({ asks: [ask('Which color?', 5)] }), working]
    const kept = listOf(others, { last })
    const afresh = listOf(others, { last, isSorting: true })

    expect(kept.projects.map(p => p.name)).toEqual(first.projects.map(p => p.name))
    expect(rowIn(kept, 'asking').id).toBe(rowIn(first, 'asking').id)
    expect(projectIn(kept, 'second')).toMatchObject({ state: 'asks', isQuiet: true, isOneLine: true })
    expect(projectIn(afresh, 'second')).toMatchObject({ state: 'asks', isQuiet: false, isOneLine: false })
    expect(
      afresh.projects
        .map(p => p.name)
        .slice(0, 2)
        .sort(),
    ).toEqual(['asking', 'second'])
  })

  test('adds a new project after every other while the person stays, also one that asks, and sorts it in later', () => {
    const { projects: last } = listOf([working, idle('quiet')])
    const sessions = [working, idle('quiet'), asking]
    const names = (list: ProjectList) => list.projects.map(p => p.name)

    expect(names(listOf(sessions, { last }))).toEqual([...last.map(p => p.name), 'asking'])
    expect(names(listOf(sessions, { last, isSorting: true }))[0]).toBe('asking')
  })

  test('keeps a project whose last session ended in its place and form until the person comes back', () => {
    const { projects: last } = listOf([asking, working, idle('quiet')])
    const ended = { ...working, state: 'ended' } as const
    const kept = listOf([asking, ended, idle('quiet')], { last })
    const without = listOf([asking, idle('quiet')], { last: kept.projects })

    expect(projectIn(kept, 'working')).toMatchObject({ words: 'Ended', opens: null, row: null, isOneLine: false })
    for (const list of [kept, without]) expect(list.projects.map(p => p.name)).toEqual(last.map(p => p.name))
    expect(
      listOf([asking, idle('quiet')], { last: without.projects, isSorting: true }).projects.map(p => p.name),
    ).not.toContain('working')
  })

  test('sorts afresh once more than ten projects have ended, unless a row is in use', () => {
    const listWith = (count: number, inUse?: ReadonlySet<string>) => {
      const ending = Array.from({ length: count }, (_, n) => idle(`ending-${n}`))
      const { projects: last } = listOf([working, ...ending])
      return listOf([working, asking], { last, inUse }).projects.map(p => p.name)
    }

    expect(listWith(10)).toHaveLength(13)
    expect(listWith(11)).toEqual(['asking', 'working', 'page'])
    expect(listWith(11, new Set(['a-row']))).toHaveLength(14)
  })

  test('puts a session whose repository is known only later in the place it had, or with its project', () => {
    const started = idle('started', { repo: null })
    const { projects: last } = listOf([working, started])
    const names = (sessions: SessionSummary[]) => listOf(sessions, { last }).projects.map(p => p.name)

    expect(last).toHaveLength(3)
    expect(names([working, idle('started')])).toEqual(
      last.map(p => (p.opens === keyOf('started') ? 'started' : p.name)),
    )
    expect(names([working, idle('started', { repo: 'tidehouse/working' })]).sort()).toEqual(['page', 'working'])
  })

  test('opens a question in place in a project that showed only its name', () => {
    const { projects: last } = listOf([idle('second'), working])
    const others = [idle('second', { asks: [ask('Which color?', 5)] }), working]
    const { id } = rowIn(listOf(others, { last }), 'second')
    const opened = listOf(others, { last, inUse: new Set([id]) })

    expect(projectIn(opened, 'second')).toMatchObject({ isOneLine: false, isQuiet: true })
    expect(projectIn(listOf(others, { last: opened.projects }), 'second').isOneLine).toBe(false)
  })

  test('shows a question before an agent that waits in its terminal, and both before a stop', () => {
    const delegates = [{ ...helper('Docs', 'working'), ref: 'docs' }]
    const wordsWith = (...asks: SummaryAsk[]) =>
      projectIn(
        listOf([idle('starter', { delegates, asks })], { terminals: [terminal('docs', null, true)] }),
        'starter',
      ).words
    const stop = ask('It ran out of credit', 1, 'stop')

    expect(wordsWith(stop, ask('Which port?', 50))).toBe('Which port?')
    expect(wordsWith(stop)).toBe('Docs waits in its terminal')
  })

  test('changes only the project whose step finished', () => {
    const before = listOf([asking, working, idle('quiet')])
    const done = {
      ...working,
      steps: [step('Draw it', 'done'), step('Ship it', 'done'), step('Tell people', 'under-way')],
    }
    const after = listOf([asking, done, idle('quiet')], { last: before.projects })

    expect(after.projects.map(p => p.name)).toEqual(before.projects.map(p => p.name))
    const changed = after.projects.filter((p, n) => JSON.stringify(p) !== JSON.stringify(before.projects[n]))
    expect(changed.map(p => [p.name, p.words])).toEqual([['working', 'Tell people']])
  })

  test('offers no question of a session that ended or can’t be reached, unless the person uses it', () => {
    const waiting = { asks: [ask('Which port?', 20)] }
    const { id } = rowIn(listOf([idle('away', waiting)]), 'away')
    const gone = [idle('ended', { ...waiting, state: 'ended' }), idle('away', { ...waiting, state: 'unreachable' })]

    expect(listOf(gone).projects.filter(p => p.row !== null)).toEqual([])
    expect(rowIn(listOf(gone, { inUse: new Set([id]) }), 'away').id).toBe(id)
  })

  test('passes over a question put away until it asks something else, and drops it once it is gone', () => {
    const asked = ask('Which port?', 20)
    const first = (row: SummaryAsk) => [idle('first', { asks: [row] })]
    const putAway = [putAwayOf(listOf(first(asked)), 'first')]
    const after = (row: SummaryAsk) => projectIn(listOf(first(row), { putAway }), 'first').row

    expect(after(asked)).toBe(null)
    expect(after({ ...asked, at: 10, rowVersion: 'v2' })).toBe(null)
    expect(after({ ...asked, options: ['3000', '8080'] })).not.toBe(null)
    expect(listOf(first(asked), { putAway }).gone).toEqual([])
    expect(listOf([idle('first')], { putAway }).gone).toEqual(putAway.map(p => p.id))
    expect(listOf([idle('first')], { putAway, unread: ['first'] }).gone).toEqual([])
  })

  test('shows a new permission prompt with the same words as the one put away', () => {
    const prompt = (at: number) => [idle('first', { asks: [{ ...ask('Allow npm test?', at, 'permission') }] })]
    const putAway = [putAwayOf(listOf(prompt(20)), 'first')]

    expect(projectIn(listOf(prompt(20), { putAway }), 'first').row).toBe(null)
    expect(projectIn(listOf(prompt(40), { putAway }), 'first').row).not.toBe(null)
  })

  test('shows an agent put away again once it stops again', () => {
    const waits = (summary: string, stateSince: number, putAway: PutAway[] = []) =>
      listOf([idle('starter', { delegates: [{ ...helper('Docs', 'working'), summary, ref: 'docs' }] })], {
        putAway,
        terminals: [{ ...terminal('docs', null, true), stateSince }],
      })
    const putAway = [putAwayOf(waits('Writes the guide', 20), 'starter')]

    expect(projectIn(waits('Writes the last page', 20, putAway), 'starter').row).toBe(null)
    expect(projectIn(waits('Writes the guide', 40, putAway), 'starter').row).not.toBe(null)
  })
})
