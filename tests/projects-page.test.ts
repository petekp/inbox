import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { SessionSummary, SummaryPr, SummaryStep } from '../core/domain/session-tree'
import { projectsPage, stepsLeftText, type Project, type ProjectRow } from '../core/view/projects-page'
import { buildScopedView, type LiveTerminal } from '../core/view/scoped-view'
import { ask, damaged, helper, keyOf, session, terminal } from './scoped-sessions'

const HARBOR = 'tidehouse/harbor'
const ATLAS = 'tidehouse/atlas'

type Order = ReturnType<typeof projectsPage>['order']
const pageOf = (
  summaries: SessionSummary[],
  order: Order = [],
  o: Pick<Parameters<typeof projectsPage>[2] & object, 'isOpening' | 'alwaysShown' | 'isMoreShown'> & {
    unread?: string[]
    terminals?: LiveTerminal[]
    unreadable?: string[]
  } = {},
) =>
  projectsPage(
    buildScopedView({
      summaries,
      scope: { kind: 'all' },
      unreadSessionKeys: (o.unread ?? []).map(keyOf),
      terminals: o.terminals,
      degradedSources: (o.unreadable ?? []).map(damaged),
    }),
    order,
    o,
  )

const step = (id: string, state: SummaryStep['state'], name = id): SummaryStep => ({ id, name, state })
const pr = (number: number, needsYou: boolean): SummaryPr => ({
  ref: `tidehouse/harbor#${number}`,
  number,
  title: `PR ${number}`,
  status: '1 check failed',
  tone: 'error',
  isBranchOwner: true,
  updatedAt: number,
  actions: [],
  headSha: null,
  needsYou,
})

const wordOf = (r: ProjectRow) => (r.is === 'ask' ? r.row.ask.id : r.is === 'pr' ? r.row.pr.title : r.agent.title)
const projectIn = (projects: readonly Project[], name: string) => {
  const project = projects.find(p => p.name === name)
  if (!project) throw new Error('No project named ' + name)
  return project
}
const goalIn = (project: Project, name: string) => {
  const goal = project.goals.find(g => g.name === name)
  if (!goal) throw new Error('No goal of ' + name)
  return goal
}

describe('projects-page', () => {
  test('shows each project once, with the rows of the sessions a coordinator runs under its goal', () => {
    const { projects } = pageOf([
      session('Harbor', null, { repo: HARBOR, goal: 'Owners book online', asks: [ask('open', 10)] }),
      session('Deposits', 'Harbor', { repo: HARBOR, asks: [ask('deposit', 20)] }),
      session('Welcome', null, { repo: ATLAS, goal: 'Welcome people', asks: [ask('pictures', 30)] }),
      session('Search', null, { repo: ATLAS, goal: 'Search offline' }),
      session('Scratch', null, { goal: 'Try a thing' }),
    ])

    expect(projects.map(p => [p.name, p.isOpen, p.goals.map(g => g.name)])).toEqual([
      ['atlas', true, ['Welcome', 'Search']],
      ['harbor', true, ['Harbor']],
      ['Scratch', false, ['Scratch']],
    ])
    expect(goalIn(projectIn(projects, 'harbor'), 'Harbor').rows.map(wordOf)).toEqual(['open', 'deposit'])
  })

  test('gives a coordinator of another repository a project of its own, with what its sessions ask', () => {
    const { projects } = pageOf([
      session('Lead', null, { repo: HARBOR, asks: [ask('open', 10)] }),
      session('Atlas lead', 'Lead', { repo: ATLAS, hasCoordinatorLabel: true }),
      session('Coast', 'Atlas lead', { repo: ATLAS, asks: [ask('coast', 20)] }),
    ])

    expect(projects.map(p => [p.name, p.goals.map(g => [g.name, g.rows.map(wordOf)])])).toEqual([
      ['atlas', [['Atlas lead', ['coast']]]],
      ['harbor', [['Lead', ['open']]]],
    ])
  })

  test('names the repository owner only where two projects share a name', () => {
    const { projects } = pageOf([
      session('One', null, { repo: 'northpier/website' }),
      session('Two', null, { repo: 'group/tidehouse/website' }),
      session('Three', null, { repo: ATLAS }),
    ])

    expect(projects.map(p => [p.name, p.owner]).sort()).toEqual([
      ['atlas', null],
      ['website', 'group/tidehouse'],
      ['website', 'northpier'],
    ])
  })

  test('puts a session whose summary has no repository with the others in its folder', () => {
    const { projects } = pageOf([
      session('New', null, { repo: ATLAS, project: '/code/atlas' }),
      session('Older', null, { project: '/code/atlas' }),
    ])

    expect(projects.map(p => p.name)).toEqual(['atlas'])
  })

  test('says which step a row holds up, from the ask or from the helper that leads to its session', () => {
    const { projects } = pageOf(
      [
        session('Harbor', null, {
          repo: HARBOR,
          steps: [step('m1', 'done'), step('m2', 'under-way', 'Take deposits'), step('m3', 'to-come', 'Let owners in')],
          asks: [{ ...ask('open', 10), steps: ['m3'] }],
          delegates: [{ ...helper('deposits', 'working'), step: 'm2', since: 5, endedAt: null }],
        }),
        session('Deposits', 'Harbor', { asks: [ask('before', 1)] }),
        session('Bank form', 'Deposits', { asks: [ask('bill', 20)] }),
      ],
      [],
      { terminals: [terminal('deposits', 'Deposits', false)] },
    )
    const rows = projectIn(projects, 'harbor').goals.flatMap(g => [...g.rows, ...g.more])

    expect(Object.fromEntries(rows.map(r => [wordOf(r), r.under]))).toEqual({
      open: 'Holds up: Let owners in',
      before: null,
      bill: 'Holds up: Take deposits',
    })
  })

  test('marks a held step in the bar and leaves it out of the steps under way', () => {
    const { projects } = pageOf([
      session('Harbor', null, {
        repo: HARBOR,
        steps: [step('m1', 'done'), step('m2', 'under-way'), step('m3', 'under-way'), step('m4', 'to-come')],
        asks: [
          { ...ask('deposit', 10), steps: ['m2'] },
          { ...ask('form', 5, 'task'), steps: ['m4'] },
        ],
      }),
    ])
    const goal = goalIn(projectIn(projects, 'harbor'), 'Harbor')

    expect(goal.bar?.segments).toEqual([
      { state: 'done', tone: null },
      { state: 'under-way', tone: 'needsYou' },
      { state: 'under-way', tone: null },
      { state: 'to-come', tone: 'tasks' },
    ])
    expect(goal.underWay.map(s => s.name)).toEqual(['m3'])
    expect(goal.left.map(s => s.id)).toEqual(['m2', 'm3', 'm4'])
  })

  test('says of each step under way whether its own work runs, and of an older summary whether its session works', () => {
    const { projects } = pageOf(
      [
        session('Harbor', null, {
          repo: HARBOR,
          steps: [
            { ...step('m1', 'under-way'), isRunning: true },
            { ...step('m2', 'under-way'), isRunning: false },
            { ...step('m3', 'under-way'), isRunning: false },
            step('m4', 'under-way'),
          ],
          delegates: [
            { ...helper('one', 'blocked'), step: 'm2' },
            { ...helper('two', 'finished'), step: 'm3' },
          ],
          isTurnRunning: true,
        }),
        session('One', 'Harbor', { repo: HARBOR }),
      ],
      [],
      { terminals: [terminal('one', 'One', false)] },
    )
    const { underWay } = goalIn(projectIn(projects, 'harbor'), 'Harbor')

    expect(underWay.map(s => [s.step, s.isRunning])).toEqual([
      ['m1', true],
      ['m2', true],
      ['m3', false],
      ['m4', true],
    ])
  })

  test('a stop holds up every step under way in its session except one a helper still works on', () => {
    const { projects } = pageOf([
      session('Harbor', null, {
        repo: HARBOR,
        steps: [step('m1', 'under-way'), step('m2', 'under-way'), step('m3', 'under-way'), step('m4', 'to-come')],
        asks: [ask('stopped', 10, 'stop')],
        delegates: [
          { ...helper('one', 'working'), step: 'm2' },
          { ...helper('two', 'finished'), step: 'm3' },
        ],
      }),
    ])
    const goal = goalIn(projectIn(projects, 'harbor'), 'Harbor')

    expect(goal.rows.map(r => r.under)).toEqual(['Holds up: m1, m3'])
    expect(goal.underWay.map(s => s.name)).toEqual(['m2'])
    expect(goal.bar?.segments.map(s => s.tone)).toEqual(['needsYou', null, 'needsYou', null])
  })

  test('lists only the steps left that no line on the page names', () => {
    const steps = [step('m1', 'done'), step('m2', 'under-way'), step('m3', 'to-come'), step('m4', 'to-come')]
    const goalWith = (o: Partial<SessionSummary>) =>
      goalIn(projectIn(pageOf([session('Harbor', null, { repo: HARBOR, steps, ...o })]).projects, 'harbor'), 'Harbor')
    const asks = ['a', 'b', 'c', 'd'].map((id, i) => ({ ...ask(id, 50 - i), steps: id === 'd' ? ['m4'] : ['m3'] }))

    expect(stepsLeftText(goalWith({ asks }), false)).toBe('Also left: m4')
    expect(stepsLeftText(goalWith({ asks }), true)).toBeNull()
    expect(stepsLeftText(goalWith({ steps: [step('m3', 'to-come')] }), false)).toBe('Left: m3')
  })

  test('keeps the rows past three behind one line, except one with an open reply while that line is closed', () => {
    const asks = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ask(id, 50 - i))
    const summaries = [session('Harbor', null, { repo: HARBOR, asks })]
    const first = goalIn(projectIn(pageOf(summaries).projects, 'harbor'), 'Harbor')
    const last = first.more.at(-1)
    if (!last) throw new Error('No row past the limit')
    const typingWhile = (isMoreShown: boolean) => {
      const { projects } = pageOf(summaries, [], { alwaysShown: new Set([last.id]), isMoreShown: () => isMoreShown })
      return goalIn(projectIn(projects, 'harbor'), 'Harbor')
    }
    const typing = typingWhile(false)

    expect([first.rows.map(wordOf), first.more.map(wordOf)]).toEqual([
      ['a', 'b', 'c'],
      ['d', 'e'],
    ])
    expect([typing.rows.map(wordOf), typing.more.map(wordOf)]).toEqual([['a', 'b', 'c', 'e'], ['d']])
    expect(typingWhile(true).more.map(wordOf)).toEqual(['d', 'e'])
  })

  test('puts what stops a session first, then questions, then tasks, then PRs that need the person', () => {
    const { projects } = pageOf([
      session('Harbor', null, {
        repo: HARBOR,
        asks: [ask('form', 40, 'task'), ask('name', 30), ask('allow', 1, 'permission')],
        prs: [pr(1, true), pr(2, false)],
      }),
    ])
    const goal = goalIn(projectIn(projects, 'harbor'), 'Harbor')

    expect([...goal.rows, ...goal.more].map(wordOf)).toEqual(['allow', 'name', 'form', 'PR 1'])
  })

  test('sorts by need as the person comes, holds that order while they stay, and keeps an answered project open', () => {
    const waiting = [
      session('Atlas', null, { repo: ATLAS, asks: [ask('coast', 10)] }),
      session('Harbor', null, { repo: HARBOR, asks: [ask('open', 5)] }),
    ]
    const answered = [
      session('Atlas', null, { repo: ATLAS, state: 'idle' }),
      session('Harbor', null, { repo: HARBOR, asks: [ask('open', 5), ask('bill', 50)] }),
    ]
    const arrived = pageOf(waiting, [], { isOpening: true })
    const stayed = pageOf(answered, arrived.order)
    const cameBack = pageOf(answered, stayed.order, { isOpening: true })

    expect([arrived, stayed, cameBack].map(p => p.projects.map(x => [x.name, x.isOpen]))).toEqual([
      [
        ['atlas', true],
        ['harbor', true],
      ],
      [
        ['atlas', true],
        ['harbor', true],
      ],
      [
        ['harbor', true],
        ['atlas', false],
      ],
    ])
  })

  test('puts idle sessions of an open project behind the quiet line, and unread ones in no project', () => {
    const page = pageOf(
      [
        session('Welcome', null, { repo: ATLAS, asks: [ask('pictures', 30)] }),
        session('Search', null, { repo: ATLAS, state: 'idle' }),
        session('Later', null, { repo: ATLAS }),
      ],
      [],
      { unread: ['Later'] },
    )
    const project = projectIn(page.projects, 'atlas')

    expect([project.goals.map(g => g.name), project.quiet.map(g => g.name)]).toEqual([['Welcome'], ['Search']])
    expect(page.unreadSessions).toBe(1)
  })

  test('keeps every row it has shown in its goal until the person comes again', () => {
    const asks = [1, 2, 3, 4, 5].map(n => ask(`i${n}`, 50 - n))
    const shownWith = (order: Order, ids: string[], isOpening = false) => {
      const own = asks.filter(a => ids.includes(a.id))
      const page = pageOf([session('Harbor', null, { repo: HARBOR, asks: own })], order, { isOpening })
      const goal = goalIn(projectIn(page.projects, 'harbor'), 'Harbor')
      return { order: page.order, rows: goal.rows.map(wordOf), more: goal.more.map(wordOf) }
    }
    const first = shownWith([], ['i1', 'i2', 'i3', 'i4'], true)
    const answered = shownWith(first.order, ['i2', 'i3', 'i4'])
    const undone = shownWith(answered.order, ['i1', 'i2', 'i3', 'i4'])
    const asked = shownWith(answered.order, ['i2', 'i3', 'i4', 'i5'])
    const cameBack = shownWith(asked.order, ['i2', 'i3', 'i4', 'i5'], true)

    expect(first).toMatchObject({ rows: ['i1', 'i2', 'i3'], more: ['i4'] })
    expect(answered).toMatchObject({ rows: ['i2', 'i3', 'i4'], more: [] })
    expect(undone).toMatchObject({ rows: ['i1', 'i2', 'i3', 'i4'], more: [] })
    expect(asked).toMatchObject({ rows: ['i5', 'i2', 'i3', 'i4'], more: [] })
    expect(cameBack).toMatchObject({ rows: ['i2', 'i3', 'i4'], more: ['i5'] })
  })

  test('leaves a row under the open line when one above it goes', () => {
    const asks = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ask(id, 50 - i))
    const openWith = (order: Order, left: typeof asks) => {
      const page = pageOf([session('Harbor', null, { repo: HARBOR, asks: left })], order, { isMoreShown: () => true })
      return { order: page.order, goal: goalIn(projectIn(page.projects, 'harbor'), 'Harbor') }
    }
    const { goal } = openWith(openWith([], asks).order, asks.slice(1))

    expect([goal.rows.map(wordOf), goal.more.map(wordOf)]).toEqual([
      ['b', 'c'],
      ['d', 'e'],
    ])
  })

  test('says what a waiting helper holds up by its own session, also when another session has a helper of that name', () => {
    const { projects } = pageOf(
      [
        session('Lead', null, {
          repo: HARBOR,
          steps: [step('m1', 'under-way', 'Checkout'), step('m2', 'under-way', 'Search')],
          delegates: [
            { ...helper('reviewer', 'working'), step: 'm1' },
            { ...helper('search', 'working'), step: 'm2' },
          ],
        }),
        session('Search', 'Lead', { repo: HARBOR }),
        session('Checkout review', 'Lead', { repo: HARBOR }),
        session('Search review', 'Search', { repo: HARBOR }),
      ],
      [],
      {
        terminals: [
          terminal('search', 'Search', false),
          terminal('reviewer', 'Checkout review', false),
          terminal('reviewer', 'Search review', true),
        ],
      },
    )

    expect(goalIn(projectIn(projects, 'harbor'), 'Lead').rows.map(r => r.under)).toEqual(['Holds up: Search'])
  })

  test('names the session of each stopped turn when its project has several', () => {
    const stopped = { repo: HARBOR, asks: [ask('stopped', 10, 'stop')] }
    const { projects } = pageOf([
      session('Lead', null, { repo: HARBOR }),
      session('Deposits', 'Lead', stopped),
      session('Reminders', 'Lead', stopped),
      session('Scratch', null, { ...stopped, repo: ATLAS }),
    ])
    const underOf = (project: string, goal: string) => goalIn(projectIn(projects, project), goal).rows.map(r => r.under)

    expect(underOf('harbor', 'Lead').sort()).toEqual(['Deposits', 'Reminders'])
    expect(underOf('atlas', 'Scratch')).toEqual([null])
  })

  test('puts a session that finishes behind the quiet line only once the person comes again', () => {
    const withSearch = (state: SessionSummary['state'], order: Order, isOpening = false) => {
      const asking = session('Welcome', null, { repo: ATLAS, asks: [ask('pictures', 30)] })
      const page = pageOf([asking, session('Search', null, { repo: ATLAS, state })], order, { isOpening })
      const { goals, quiet } = projectIn(page.projects, 'atlas')
      return { order: page.order, goals: goals.map(g => g.name), quiet: quiet.map(g => g.name) }
    }
    const working = withSearch('running', [], true)
    const finished = withSearch('idle', working.order)
    const cameBack = withSearch('idle', finished.order, true)
    const startedAgain = withSearch('running', cameBack.order)

    expect(working).toMatchObject({ goals: ['Welcome', 'Search'], quiet: [] })
    expect(finished).toMatchObject({ goals: ['Welcome', 'Search'], quiet: [] })
    expect(cameBack).toMatchObject({ goals: ['Welcome'], quiet: ['Search'] })
    expect(startedAgain).toMatchObject({ goals: ['Welcome'], quiet: ['Search'] })
  })

  test('notes a session that does not answer, or cannot be read, on its own project only', () => {
    const { projects } = pageOf(
      [
        session('Harbor', null, { repo: HARBOR, state: 'unreachable' }),
        session('Atlas', null, { repo: ATLAS, state: 'idle' }),
        session('Scratch', null, { state: 'idle' }),
      ],
      [],
      { unreadable: ['Scratch'] },
    )

    expect(Object.fromEntries(projects.map(p => [p.name, [p.now.text, p.now.unread]]))).toEqual({
      harbor: [null, 'unreachable'],
      atlas: ['Idle', null],
      Scratch: [null, "can't be read"],
    })
  })

  test('names a helper that does not answer, and not the coordinator that does', () => {
    const { projects } = pageOf([
      session('Harbor', null, { repo: HARBOR, goal: 'Owners book', hasCoordinatorLabel: true, asks: [ask('i1', 5)] }),
      session('Tides', 'Harbor', { repo: HARBOR, state: 'unreachable' }),
    ])

    expect(projects.map(p => [p.now.unread, ...p.goals.map(g => g.unread)])).toEqual([
      ['unreachable: Tides', 'unreachable: Tides'],
    ])
  })
})
