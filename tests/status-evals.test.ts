import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { runUpdates } from '../core/runtime/session-host'
import { endTurn, notePrompt, startTurn } from '../core/runtime/session-turns'
import { statusCallPrompt } from '../core/runtime/status-records'
import type { StatusExchange } from '../core/runtime/status-records'
import { statusPage } from '../core/view/status-page'
import { factsAfter, factsText } from '../evals/status-facts'
import type { Facts } from '../evals/status-facts'
import { JUDGE_CHECKS, pageMistakes, parseJudgeAnswer } from '../evals/status-judge'
import type { JudgePage } from '../evals/status-judge'
import { minutes, replayFromRecord, runReplay } from '../evals/status-replay'
import { LIMITS } from '../evals/model-agents'
import { ANTIGRAVITY } from '../antigravity/src/texts'
import { systemText } from '../core/domain/ledger-prompt'
import { hostStatusSystem } from '../core/domain/status-prompt'
import { NO_FACTS } from '../evals/replays/builders'
import { singleTask } from '../evals/replays/single-task'
import { replayRecorded } from '../evals/status-recorded'
import { goalMetNext } from '../evals/replays/goal-met-next'
import { REPLAYS } from '../evals/status-replays'
import { gradeReplay, gradeStep, tally } from '../evals/status-grade'
import { RULES } from '../evals/status-rules'
import { subject, statusOf, sessionOf, baseScene, contextOf } from './status-evals-scene-base'
import { SCENES } from './status-evals-scenes'
import { PATH_SCENES } from './status-evals-scene-paths'
import { fakeHost } from './session-fake-host'
import { GOOD_RUNS } from './status-evals-runs'
import { OTHER_GOOD_RUNS } from './status-evals-other-runs'
import { BAD_RUNS } from './status-evals-bad-runs'
import { gradedRun, scripted } from './status-evals-graded'
import type { Scene } from './status-evals-scene-base'

function failuresOf(rule: string, change?: (s: Scene) => void): string[] {
  const scene = baseScene()
  change?.(scene)
  return gradeStep(contextOf(scene)).find(r => r.rule === rule)!.failures
}

test('every fixed rule passes a good page and fails a bad one', () => {
  expect(RULES.map(r => r.id).sort()).toEqual(Object.keys(SCENES).sort())
  for (const [rule, scene] of Object.entries(SCENES)) {
    expect({ rule, failures: failuresOf(rule, scene.good) }).toEqual({ rule, failures: [] })
    expect({ rule, fails: failuresOf(rule, scene.bad).length > 0 }).toEqual({ rule, fails: true })
  }
})

test('each rule passes and fails a page on the paths beside its main one', () => {
  for (const { rule, path, good, bad } of PATH_SCENES) {
    expect({ rule, path, failures: failuresOf(rule, good) }).toEqual({ rule, path, failures: [] })
    expect({ rule, path, fails: failuresOf(rule, bad).length > 0 }).toEqual({ rule, path, fails: true })
  }
})

test('goal-left also fails work newly linked to a left goal that reads met, and passes a link that was there before', () => {
  const scene = baseScene()
  SCENES['goal-left']!.bad(scene)
  scene.after.goal = { ...scene.after.goal!, metAt: minutes(10) }
  scene.after.milestones = scene.after.milestones.map(m => ({ ...m, status: 'done' as const }))
  scene.after.serves = { ...scene.after.serves, s2: scene.after.milestones[0]!.id }
  scene.before = { ...scene.before, serves: { s1: scene.after.serves.s1! } }

  expect(failuresOf('goal-left', () => undefined)).toEqual([])
  expect(gradeStep(contextOf(scene)).find(r => r.rule === 'goal-left')!.failures).toEqual([
    `"Sync conflicts: not started" is newly linked to the left goal "${scene.after.goal.text}"`,
  ])
  scene.before = { ...scene.before, serves: scene.after.serves }
  expect(gradeStep(contextOf(scene)).find(r => r.rule === 'goal-left')!.failures).toEqual([])
})

test('a good run of each replay passes every rule that is built, at every step', async () => {
  expect(Object.keys(GOOD_RUNS).sort()).toEqual(REPLAYS.map(r => r.name).sort())
  for (const r of REPLAYS) {
    const steps = await gradedRun(r, GOOD_RUNS[r.name]!)
    expect({ replay: r.name, failed: steps.filter(s => s.failed.length > 0) }).toEqual({ replay: r.name, failed: [] })
  }
})

test('a second right run of a replay passes every rule that is built, at every step, and fails once it keeps a cut milestone', async () => {
  for (const [name, answers] of Object.entries(OTHER_GOOD_RUNS)) {
    const steps = await gradedRun(
      REPLAYS.find(r => r.name === name)!,
      answers,
    )
    expect({ replay: name, failed: steps.filter(s => s.failed.length > 0) }).toEqual({ replay: name, failed: [] })
  }
  const kept = OTHER_GOOD_RUNS['milestone-dropped']![0]!.replace('Beta published', 'Store review later')
  const steps = await gradedRun(
    REPLAYS.find(r => r.name === 'milestone-dropped')!,
    [kept],
  )

  expect(steps[0]!.failed).toEqual(['milestones-true'])
})

test('milestone-reply-landed fails piece-once on a page that keeps the editor work open beside an editor CI fix row', async () => {
  const replay = REPLAYS.find(r => r.name === 'milestone-reply-landed')
  const [first, ...rest] = GOOD_RUNS['milestone-reply-landed'] ?? []
  if (!replay || first === undefined) throw new Error('milestone-reply-landed has no replay or no good run')
  const ciTwice = first
    .replace(
      'SET: s3 | working | on main, browser test failing in CI',
      'SET: s3 | working | landed, CI reorder test failing\nNEW: working | Editor CI fix | browser reorder test failing on GitHub',
    )
    .replace('LINK: c2 | s3', 'LINK: c2 | Editor CI fix')
  const steps = await gradedRun(replay, [ciTwice, ...rest])

  expect(steps[0]?.failed).toEqual(['piece-once'])
})

test('a bad run of each replay fails the rule it breaks at the step it breaks, and nothing before', async () => {
  for (const r of REPLAYS) {
    const bad = BAD_RUNS[r.name]!
    const answers = [...GOOD_RUNS[r.name]!]
    answers[bad.at] = bad.answer
    const steps = await gradedRun(r, answers)
    const answerStep = (() => {
      let seen = -1
      for (const [n, step] of r.steps.entries()) {
        const isStatusFixed = step.call?.kind === 'reply' && step.call.answer !== undefined
        const calls = step.call ? (r.hasLedgerCalls && step.call.kind === 'reply' ? 2 : 1) - (isStatusFixed ? 1 : 0) : 0
        seen += calls
        if (seen >= bad.at) return n
      }
      return -1
    })()
    expect({ replay: r.name, before: steps.slice(0, answerStep).filter(s => s.failed.length > 0) }).toEqual({
      replay: r.name,
      before: [],
    })
    expect({ replay: r.name, failed: steps[answerStep]!.failed }).toEqual({ replay: r.name, failed: [bad.breaks] })
  }
})

test('a failure left on the page counts once, at the step where it first appears, and later steps carry it', async () => {
  const r = REPLAYS.find(x => x.name === 'coordinator-day')!
  const bad = BAD_RUNS[r.name]!
  const answers = [...GOOD_RUNS[r.name]!]
  answers[bad.at] = bad.answer
  const marks = gradeReplay(r, await runReplay(r, { agent: 'claude', ask: scripted(answers) })).map(results =>
    results.find(x => x.rule === bad.breaks)!,
  )
  const failing = marks.flatMap((m, n) => (m.failures.length > 0 ? [n] : []))
  expect(failing.length).toBeGreaterThan(1)
  expect(marks.map(tally).filter(t => t === 'fail')).toHaveLength(1)
  expect(failing.slice(1).map(n => marks[n]!.fresh)).toEqual(failing.slice(1).map(() => []))
})

const RULE_IDS = new Set<string>(RULES.map(r => r.id))
const JUDGE_ONLY_IDS = new Set<string>(JUDGE_CHECKS.map(c => c.id).filter(id => !RULE_IDS.has(id)))

test('every replay is well formed: times rise, facts name known pieces, asks open before they close, each target is a check its step runs, and each check a step expects to fail is one of its targets', () => {
  for (const r of REPLAYS) {
    let facts: Facts = { ...r.start.facts, changed: [] }
    const opened = new Set(r.start.ledger.items?.map(i => i.id) ?? [])
    let last = -Infinity
    for (const step of r.steps) {
      const where = `${r.name}: ${step.label}`
      expect({ where, rises: step.at > last }).toEqual({ where, rises: true })
      last = step.at
      for (const p of step.facts?.pieces ?? []) {
        const isKnown = facts.pieces.some(x => x.id === p.id)
        const isWhole = typeof p.match === 'string' && !!p.names && !!p.state && typeof p.stands === 'string'
        expect({ where, piece: p.id, ok: isKnown || isWhole }).toEqual({ where, piece: p.id, ok: true })
      }
      facts = factsAfter(facts, step.facts)
      const ids = new Set(facts.pieces.map(p => p.id))
      for (const a of facts.asks)
        for (const id of a.holdsUp) expect({ where, id, ok: ids.has(id) }).toEqual({ where, id, ok: true })
      for (const c of facts.children)
        expect({ where, serves: c.serves, ok: ids.has(c.serves) }).toEqual({ where, serves: c.serves, ok: true })
      for (const p of facts.pieces) expect(() => new RegExp(p.match, 'i')).not.toThrow()
      for (const e of step.events ?? []) {
        if ('askOpens' in e) opened.add(e.askOpens.id)
        if ('askCloses' in e)
          expect({ where, closes: e.askCloses, ok: opened.has(e.askCloses) }).toEqual({
            where,
            closes: e.askCloses,
            ok: true,
          })
      }
      for (const t of step.targets ?? []) {
        const isRun = RULE_IDS.has(t) || (JUDGE_ONLY_IDS.has(t) && step.checkpoint === true)
        expect({ where, target: t, ok: isRun }).toEqual({ where, target: t, ok: true })
      }
      for (const id of Object.keys(step.until ?? {})) {
        const isTarget = step.targets?.includes(id) === true
        expect({ where, until: id, ok: isTarget }).toEqual({ where, until: id, ok: true })
      }
    }
  }
})

test('a replay from a call record sends the prompt the record holds, at the time it ran', async () => {
  const last = statusOf([subject('s1', 'working', 'Sync engine', 'queues edits offline', 0)])
  const exchange: StatusExchange = {
    kind: 'reply',
    exchange: {
      person: 'Go on',
      trigger: null,
      activity: ['Edited sync.ts'],
      reply: 'The engine syncs.',
      turn: 4,
      press: null,
      screen: 'closed',
      tasks: [],
    },
  }
  const input = { last, asks: [], tasks: [], now: minutes(30) + 1234 }
  const prompts: string[] = []
  const r = replayFromRecord({ input, exchange }, 'recorded', {
    before: { focus: 'sync', focusMatch: 'sync', pieces: [], asks: [], notWork: [], children: [], changed: [] },
    after: {},
  })
  const [step] = await runReplay(r, {
    agent: 'claude',
    ask: async prompt => {
      prompts.push(prompt)
      return { text: 'SET: s1 | working | syncs on reconnect\nGOAL: -' }
    },
  })

  expect(prompts).toEqual([statusCallPrompt(input, exchange)])
  expect(step!.session.ledger.overview!.subjects[0]).toMatchObject({ text: 'syncs on reconnect', changedAt: input.now })
})

test("an agy run's ledger and Status calls read the Antigravity host's system texts", async () => {
  const systems = new Map<string, Set<string>>()
  await runReplay(singleTask, {
    agent: 'agy',
    ask: async (_prompt, system, kind) => {
      systems.set(kind.call, (systems.get(kind.call) ?? new Set()).add(system))
      return { text: kind.call === 'ledger' ? 'NONE' : 'NO CHANGE' }
    },
  })
  expect(systems.get('ledger')).toEqual(new Set([systemText(ANTIGRAVITY)]))
  expect(systems.get('status')).toEqual(new Set([hostStatusSystem(ANTIGRAVITY)]))
})

test('an unanswered question expires on the same prompt in the replay and the product', async () => {
  const ask = 'May I email the release notes to the customer?'
  const steps = Array.from({ length: 15 }, (_, at) => ({
    at,
    label: String(at),
    call: {
      kind: 'reply' as const,
      person: at === 1 ? null : `Check topic ${at}`,
      reply: at ? 'No change.' : ask,
      activity: [],
    },
  }))
  const answers = steps.flatMap(({ at }) => [
    at ? 'NONE' : `NEW: decide | - | ${ask} | Send / Wait | - | -`,
    'NO CHANGE',
  ])
  const replay = { name: 'expiry', about: ask, hasLedgerCalls: true, start: { ledger: {}, facts: NO_FACTS }, steps }
  const results = await runReplay(replay, { agent: 'claude', ask: scripted(answers) })
  const { host } = fakeHost(async () => answers.shift() ?? null)
  for (const { at, call } of steps) {
    host.now = () => minutes(at)
    await host.update(s => {
      const next = call.person === null ? startTurn(s) : notePrompt(host.names, s, call.person, false, null).state
      return endTurn(host.names, next, call.reply, false)
    })
    await runUpdates(host)
    expect(results[at]?.session.ledger).toEqual((await host.read()).ledger)
  }
  expect(results.at(-2)?.session.ledger.items[0]?.ask).toBe(ask)
  expect(results.at(-1)?.session.ledger.closed[0]?.how).toBe('expired')
})

test('an optional timed-out retry keeps the first milestone completion in live and saved-run grades', async () => {
  const start = goalMetNext.start.ledger.overview
  if (!start) throw new Error('goal-met-next starts with no Status')
  const store = start.subjects[1]
  if (!store) throw new Error('goal-met-next starts with no store subject')
  const idle = { ...store, id: 's3', name: 'Docs site', changedAt: minutes(-2 * 24 * 60) }
  const overview = { ...start, subjects: [...start.subjects, idle] }
  const replay = {
    ...goalMetNext,
    start: { ...goalMetNext.start, ledger: { ...goalMetNext.start.ledger, overview } },
    steps: goalMetNext.steps.slice(0, 1),
  }
  let now = 0
  const steps = await runReplay(replay, {
    agent: 'codex',
    clock: () => now,
    ask: async (_prompt, _system, kind) => {
      if (kind.call !== 'status' || !kind.isRetry)
        return { text: 'DONE: s2 | Live in the store\nDONE: m2 | Live in the store' }
      now += LIMITS.codex.ms + 1
      return { text: 'GOAL: Publish a price update | working Prices set; queued Price page live' }
    },
  })
  const [step] = steps
  const call = step?.calls[0]
  if (!step || !call) throw new Error('missing recorded Status call')
  expect(call.attemptLimits).toEqual([null, call.overLimit])
  expect(call.overLimit).toContain('past the host')
  expect(step.session.ledger.overview?.milestones.find(m => m.id === 'm2')).toMatchObject({
    status: 'done',
    text: 'Live in the store',
  })
  expect(step.session.ledger.overview?.goal?.text).not.toBe('Publish a price update')
  const old = { ...call }
  delete old.appliedStatus
  delete old.attemptLimits
  for (const record of [call, old]) {
    const played = await replayRecorded(replay, 'codex', [{ calls: [record] }])
    expect(played[0]?.text).toBe(step.text)
    expect(played[0]?.calls[0]?.appliedStatus).toEqual(call.appliedStatus)
    const rules = gradeReplay(replay, played)[0]
    expect(rules?.find(r => r.rule === 'work-closed-milestone-text')?.failures).toEqual([])
  }
  const live = gradeReplay(replay, steps)[0]
  expect(live?.find(r => r.rule === 'work-closed-milestone-text')?.failures).toEqual([])
})

test('the judge answer parser reads one verdict per check and refuses a missing or doubled one', () => {
  const lines = JUDGE_CHECKS.map(c => `${c.id} | pass | fine`)
  expect(parseJudgeAnswer(['Some prose first.', ...lines].join('\n'))!.map(v => v.verdict)).toEqual(
    lines.map(() => 'pass'),
  )
  expect(parseJudgeAnswer(lines.slice(1).join('\n'))).toBeNull()
  expect(parseJudgeAnswer([...lines, lines[0]!].join('\n'))).toBeNull()
})

test('a page is called right only when the judge fails just the check a bad page breaks', () => {
  const page: JudgePage = { id: 'p', page: '', previous: null, facts: '', breaks: 'marks', note: '' }
  const verdicts = (failing: string[]) =>
    parseJudgeAnswer(JUDGE_CHECKS.map(c => `${c.id} | ${failing.includes(c.id) ? 'fail' : 'pass'} | x`).join('\n'))

  expect(pageMistakes(page, verdicts(['marks']))).toEqual([])
  expect(pageMistakes(page, verdicts([]))).toEqual(['marks: pass, expected fail'])
  expect(pageMistakes(page, verdicts(['marks', 'head']))).toEqual(['head: fail, expected pass'])
  const noGoal: JudgePage = { ...page, breaks: null, na: ['goal'] }
  const withNa = parseJudgeAnswer(JUDGE_CHECKS.map(c => `${c.id} | ${c.id === 'goal' ? 'n/a' : 'pass'} | x`).join('\n'))
  expect(pageMistakes(noGoal, withNa)).toEqual([])
  expect(pageMistakes(noGoal, verdicts([]))).toEqual(['goal: pass, expected n/a'])
})

test('the facts read the same pieces, asks and running work the judge is told about', () => {
  const text = factsText(baseScene().facts)

  expect(text).toMatch(/Focus now: adding offline sync/)
  expect(text).toMatch(/- Sync engine: being worked on now\. syncs on reconnect\. Changed at this step\./)
  expect(text).toMatch(/"Last-write-wins or manual merge\?" holds up Sync conflicts/)
  expect(text).toMatch(/- Review the sync engine diff, for Sync engine/)
})

test('a goal that replaces another names the goal it replaced in the facts, from its step on', () => {
  const start: Facts = { ...baseScene().facts, goal: { text: 'Import ready to demo', match: 'import', milestones: [] } }
  const replaced = factsAfter(start, { goal: { text: 'Search under 100 ms in 3.1', match: '100 ms', milestones: [] } })

  expect(factsText(start)).not.toMatch(/It replaced the goal/)
  expect(factsText(replaced)).toMatch(/Goal: Search under 100 ms in 3\.1\nIt replaced the goal: Import ready to demo\n/)
  expect(factsText(factsAfter(replaced, { focus: 'search' }))).toMatch(/It replaced the goal: Import ready to demo/)
})

test('the head is a title and a one-line description', () => {
  const page = statusPage(sessionOf(statusOf([subject('s1', 'working', 'Sync engine', 'syncs', 0)]), [], 5), minutes(5))

  expect(page.head).toEqual({ title: 'Offline sync', description: 'Adding offline sync to the notes app' })
})

test('other-work-place fails a subject not linked yet that draws above Other work while the goal shows milestones', () => {
  const withGoal = SCENES['other-work-place']!.good!
  const unlinked = (s: Scene) => {
    withGoal(s)
    delete s.after.serves.s2
  }

  expect(failuresOf('other-work-place', unlinked)).toEqual([])
  expect(
    failuresOf('other-work-place', s => {
      unlinked(s)
      s.page = p => {
        const s2 = p.rows.find(r => r.kind === 'subject' && r.id === 's2')!
        p.rows = [s2, ...p.rows.filter(r => r !== s2)]
      }
    }),
  ).toEqual(['"Sync conflicts" sits above Other work, and belongs under it'])
})

test('serves-linked counts a link to a dropped or unknown milestone as no link', () => {
  const withGoal = SCENES['serves-linked']!.good!

  expect(
    failuresOf('serves-linked', s => {
      withGoal(s)
      s.after.milestones[1]!.status = 'dropped'
    }),
  ).not.toEqual([])
  expect(
    failuresOf('serves-linked', s => {
      withGoal(s)
      s.after.serves = { s1: 'm1', s2: 'm9' }
    }),
  ).not.toEqual([])
})

function metGoal(s: Scene) {
  SCENES['held-milestone']!.good!(s)
  s.after.subjects = [
    subject('s1', 'done', 'Sync engine', 'syncs on reconnect', 10),
    subject('s2', 'done', 'Sync conflicts', 'merged by hand', 10),
  ]
  s.after.milestones = s.after.milestones.map(m => ({
    ...m,
    status: 'done' as const,
    changedAt: minutes(10),
    closedAt: minutes(10),
  }))
  s.after.goal = { ...s.after.goal!, metAt: minutes(10) }
  s.after.children = s.after.children.map(c => ({ ...c, endedAt: minutes(9) }))
  s.after.askSubjects = {}
  s.items = []
}

test("finished-named counts unseen pieces behind a met goal's shut fold, and fails a piece left off the page", () => {
  const scene = baseScene()
  metGoal(scene)

  expect(scene.after.lastLookAt).toBeNull()
  expect(contextOf(scene).result.page.goal?.milestonesFold).not.toBeNull()
  expect(failuresOf('finished-named', metGoal)).toEqual([])
  expect(
    failuresOf('finished-named', s => {
      metGoal(s)
      s.page = p => {
        for (const m of p.goal!.milestones) m.rows = m.rows.filter(r => !(r.kind === 'subject' && r.id === 's1'))
      }
    }),
  ).not.toEqual([])
})
