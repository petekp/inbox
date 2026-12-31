import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { SessionSummary, SummaryAsk } from '../core/domain/session-tree'
import { projectList, type ListedProject, type ProjectList } from '../core/view/project-list'
import { askedBy, sessionOf, type PutAway } from '../core/view/put-away'
import { buildScopedView, type LiveTerminal } from '../core/view/scoped-view'
import { ask, helper, keyOf, session, terminal } from './scoped-sessions'

const idle = (id: string, changes: Partial<SessionSummary> = {}) =>
  session(id, null, { repo: `tidehouse/${id}`, state: 'idle', ...changes })

type Options = NonNullable<Parameters<typeof projectList>[2]> & {
  unread?: string[]
  terminals?: LiveTerminal[]
  page?: SessionSummary
}
const listOf = (
  others: SessionSummary[],
  { unread = [], terminals, page = idle('page'), ...o }: Options = {},
): ProjectList =>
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

const namesOf = ({ projects }: ProjectList) => projects.map(p => p.name)
const projectIn = ({ projects }: ProjectList, name: string): ListedProject => {
  const project = projects.find(p => p.name === name)
  if (!project) throw new Error('No project named ' + name)
  return project
}
const putAwayOf = (list: ProjectList, name: string): PutAway => {
  const { row } = projectIn(list, name)
  return { id: row.id, sessionKey: sessionOf(row), asked: askedBy(row), at: 60 }
}

const asking = idle('asking', { asks: [ask('Which port?', 50)] })
const stopped = idle('stopped', { asks: [ask('It ran out of credit', 10, 'stop')] })

describe('projectList', () => {
  test('lists the projects that need the person, a question before a stopped agent, and no other', () => {
    const working = idle('working', { state: 'running', isTurnRunning: true })
    const own = idle('page', { asks: [ask('Which color?', 5)] })
    const list = listOf([idle('quiet'), working, stopped, asking], { page: own })

    expect(list.projects.map(({ name, words, label }) => [name, words, label])).toEqual([
      ['asking', 'Which port?', 'asking, asks: Which port?'],
      ['stopped', 'It ran out of credit', 'stopped, stopped: It ran out of credit'],
    ])
  })

  test('names two projects of one name with their owners', () => {
    const asks = [ask('Which port?', 50)]
    const list = listOf([
      session('one', null, { repo: 'tidehouse/harbor', asks }),
      session('two', null, { repo: 'northpier/harbor', asks }),
      asking,
    ])

    expect(namesOf(list).sort()).toEqual(['asking', 'northpier/harbor', 'tidehouse/harbor'])
  })

  test('keeps each project’s place and row while the person stays, and sorts them afresh when they come back', () => {
    const { projects: last } = listOf([stopped, idle('second')])
    const others = [stopped, idle('second', { asks: [ask('Which color?', 5)] })]
    const kept = listOf(others, { last })
    const older = { asks: [ask('Older question', 1), ask('Which color?', 5)] }

    expect(namesOf(kept)).toEqual(['stopped', 'second'])
    expect(namesOf(listOf(others, { last: kept.projects, isSorting: true }))).toEqual(['second', 'stopped'])
    expect(projectIn(listOf([stopped, idle('second', older)], { last: kept.projects }), 'second').row.id).toBe(
      projectIn(kept, 'second').row.id,
    )
  })

  test('keeps the place of a project whose question was settled elsewhere, with nothing to press, until it asks again', () => {
    const { projects: last } = listOf([asking, stopped])
    const settled = listOf([idle('asking'), stopped], { last })
    const without = listOf([stopped], { last: settled.projects })
    const again = listOf([idle('asking', { asks: [ask('Which color?', 90)] }), stopped], { last: without.projects })

    for (const list of [settled, without]) {
      expect(namesOf(list)).toEqual(['asking', 'stopped'])
      expect(projectIn(list, 'asking')).toMatchObject({ words: 'Nothing needed now', isOver: true })
    }
    expect(projectIn(again, 'asking')).toMatchObject({ words: 'Which color?', isOver: false })
    expect(namesOf(listOf([idle('asking'), stopped], { last, isSorting: true }))).toEqual(['stopped'])
  })

  test('drops a project whose question the person put away', () => {
    const list = listOf([asking, stopped])
    const putAway = [putAwayOf(list, 'asking')]

    expect(namesOf(listOf([asking, stopped], { last: list.projects, putAway }))).toEqual(['stopped'])
  })

  test('is empty once nothing waits in any project', () => {
    const { projects: last } = listOf([asking])

    expect(listOf([idle('asking')], { last }).projects).toEqual([])
    expect(listOf([idle('quiet')]).projects).toEqual([])
  })

  test('sorts afresh once more than ten projects need nothing any more, unless a row is in use', () => {
    const listWith = (count: number, inUse?: ReadonlySet<string>) => {
      const over = Array.from({ length: count }, (_, n) => idle(`over-${n}`, { asks: [ask('Which port?', n)] }))
      const { projects: last } = listOf([stopped, ...over])
      return namesOf(listOf([stopped, asking], { last, inUse }))
    }

    expect(listWith(10)).toHaveLength(12)
    expect(listWith(11)).toEqual(['asking', 'stopped'])
    expect(listWith(11, new Set(['a-row']))).toHaveLength(13)
  })

  test('puts a session whose repository is known only later in the place it had', () => {
    const asks = [ask('Which color?', 5)]
    const { projects: last } = listOf([idle('started', { repo: null, asks }), stopped])

    expect(namesOf(listOf([idle('started', { asks }), stopped], { last }))).toEqual(['started', 'stopped'])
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

  test('keeps the line of the only project that waits while its session can’t be read', () => {
    const { projects: last } = listOf([asking])
    const lost = listOf([{ ...asking, state: 'unreachable' }], { last })
    const unread = listOf([asking], { last, unread: ['asking'] })

    expect(lost.projects).toMatchObject([{ name: 'asking', words: 'unreachable', isOver: true }])
    expect(unread.projects).toMatchObject([{ name: 'asking', words: "can't be read", isOver: true }])
    expect(listOf([asking], { last: lost.projects }).projects).toMatchObject([{ words: 'Which port?', isOver: false }])
    expect(listOf([idle('asking')], { last: lost.projects }).projects).toEqual([])
  })

  test('lets a settled project go when its session can no longer be read', () => {
    const { projects } = listOf([asking, stopped])
    const { projects: last } = listOf([idle('asking'), stopped], { last: projects })
    const away = idle('asking', { state: 'unreachable' })

    expect(projectIn(listOf([away, stopped], { last }), 'asking').words).toBe('Nothing needed now')
    expect(listOf([away, idle('stopped')], { last }).projects).toEqual([])
  })

  test('lists a helper with no session of its own that the page’s session started, and none of what it asks itself', () => {
    const page = idle('page', {
      delegates: [{ ...helper('Docs', 'working'), ref: 'docs' }],
      asks: [ask('Which color?', 5)],
    })
    const terminals = [terminal('docs', null, true)]

    expect(listOf([], { page, terminals }).projects).toMatchObject([
      { name: 'page', words: 'Docs waits in its terminal', isOver: false },
    ])
  })

  test('leaves out a question that is with its agent, unless the person uses its row', () => {
    const { projects: last } = listOf([asking, stopped])
    const { id } = projectIn(listOf([asking]), 'asking').row
    const answered = idle('asking', { asks: [{ ...ask('Which port?', 50), isWithAgent: true }] })

    expect(namesOf(listOf([answered, stopped]))).toEqual(['stopped'])
    expect(projectIn(listOf([answered, stopped], { last }), 'asking').isOver).toBe(true)
    const used = listOf([answered, stopped], { last, inUse: new Set([id]) })
    expect(projectIn(used, 'asking').isOver).toBe(false)
    expect(namesOf(listOf([answered, stopped], { last: used.projects }))).toEqual(['stopped'])
  })

  test('offers no question of a session that ended or can’t be reached, unless the person uses it', () => {
    const waiting = { asks: [ask('Which port?', 20)] }
    const { id } = projectIn(listOf([idle('away', waiting)]), 'away').row
    const gone = [idle('ended', { ...waiting, state: 'ended' }), idle('away', { ...waiting, state: 'unreachable' })]

    expect(listOf(gone).projects).toEqual([])
    expect(projectIn(listOf(gone, { inUse: new Set([id]) }), 'away').row.id).toBe(id)
  })

  test('passes over a question put away until it asks something else, and drops it once it is gone', () => {
    const asked = ask('Which port?', 20)
    const first = (row: SummaryAsk) => [idle('first', { asks: [row] })]
    const putAway = [putAwayOf(listOf(first(asked)), 'first')]
    const after = (row: SummaryAsk) => namesOf(listOf(first(row), { putAway }))

    expect(after(asked)).toEqual([])
    expect(after({ ...asked, at: 10, rowVersion: 'v2' })).toEqual([])
    expect(after({ ...asked, options: ['3000', '8080'] })).toEqual(['first'])
    expect(listOf(first(asked), { putAway }).gone).toEqual([])
    expect(listOf([idle('first')], { putAway }).gone).toEqual(putAway.map(p => p.id))
    expect(listOf([idle('first')], { putAway, unread: ['first'] }).gone).toEqual([])
  })

  test('shows a new permission prompt with the same words as the one put away', () => {
    const prompt = (at: number) => [idle('first', { asks: [{ ...ask('Allow npm test?', at, 'permission') }] })]
    const putAway = [putAwayOf(listOf(prompt(20)), 'first')]

    expect(namesOf(listOf(prompt(20), { putAway }))).toEqual([])
    expect(namesOf(listOf(prompt(40), { putAway }))).toEqual(['first'])
  })

  test('shows an agent put away again once it stops again', () => {
    const waits = (summary: string, stateSince: number, putAway: PutAway[] = []) =>
      listOf([idle('starter', { delegates: [{ ...helper('Docs', 'working'), summary, ref: 'docs' }] })], {
        putAway,
        terminals: [{ ...terminal('docs', null, true), stateSince }],
      })
    const putAway = [putAwayOf(waits('Writes the guide', 20), 'starter')]

    expect(namesOf(waits('Writes the last page', 20, putAway))).toEqual([])
    expect(namesOf(waits('Writes the guide', 40, putAway))).toEqual(['starter'])
  })
})
