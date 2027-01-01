import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { inferredGoal } from '../core/domain/status-inferred-goal'
import type { ToolFiles } from '../core/domain/tool-files'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { recorded } from '../core/runtime/session-presses'
import { upgradeSession } from '../core/view/session-files'
import { askAndWriteStatus, readForStatus } from '../core/runtime/status-records'
import type { StatusExchange } from '../core/runtime/status-records'
import type { Exchange, Session } from '../types'
import { fakeHost } from './session-fake-host'
import { holding, statusOf } from './set-milestones-world'
import { MIN } from './status-helpers'

const PAGE = 'http://localhost:5173/?scene=paint'
const SHOT = '/work/shots/paint.png'
const COPIED = { path: '/data/pictures/paint.png', size: { width: 1520, height: 856 } }

const files = (
  paths: string[] = [],
  pictures: ToolFiles['pictures'] = new Map([[SHOT, COPIED]]),
  inFinder: string[] = [],
): ToolFiles => ({ paths: new Set(paths), inFinder: new Set(inFinder), pictures })

const give = (s: Session, args: Record<string, unknown>, now: number, found: ToolFiles = files()) =>
  recorded(CLAUDE_CODE, s, 'set_milestones', args, now, TOOL_FIELDS, null, [], [], found)

const DONE = [
  { name: 'Brush', status: 'done' },
  { name: 'Paper', status: 'done' },
]

const met = (args: Record<string, unknown>) =>
  give(holding(null), { goal: 'Postcards can be painted', milestones: DONE, ...args }, MIN)

const madeBy = (s: Session) => statusOf(s).goal?.result ?? null

const nextResult = (s: Session) =>
  inferredGoal({ ...statusOf(s), lastReplyCallReadAt: 0 }, 'Postcards can be printed', [], 3 * MIN, false).goal?.result

test('a met goal keeps the address and the copied picture its agent gives, through a save and a load', () => {
  const { state, result } = met({ open: PAGE, picture: SHOT })
  const made = { open: PAGE, picture: { path: COPIED.path, width: 1520, height: 856 }, at: MIN }

  expect(madeBy(state)).toEqual(made)
  expect(result).toContain(PAGE)
  expect(madeBy(upgradeSession(JSON.parse(JSON.stringify(state))))).toEqual(made)
})

test('an address with no host, or a path with nothing at it, changes nothing and says what to give', () => {
  const s = met({}).state
  for (const open of ['?scene=paint', 'localhost', '/work/gone.html']) {
    const refused = give(s, { open }, 2 * MIN)
    expect(madeBy(refused.state)).toBeNull()
    expect(refused.result).toContain('Give open as')
  }
  expect(madeBy(give(s, { open: '/work/card.html' }, 2 * MIN, files(['/work/card.html'])).state)?.open).toBe(
    '/work/card.html',
  )
})

test('a picture that could not be copied leaves the address to open and tells the agent why', () => {
  const { state, result } = met({ open: PAGE, picture: SHOT })
  const without = give(state, { picture: SHOT }, 2 * MIN, files([], new Map([[SHOT, { problem: 'it is 30 MB' }]])))

  expect(result).not.toContain('No picture')
  expect(madeBy(without.state)).toMatchObject({ open: PAGE, picture: null })
  expect(without.result).toContain('No picture: it is 30 MB')
})

test('the same page on another port keeps its picture, and another page does not', () => {
  const s = met({ open: PAGE, picture: SHOT }).state

  expect(madeBy(give(s, { open: 'http://localhost:5174/?scene=paint' }, 2 * MIN).state)?.picture?.path).toBe(
    COPIED.path,
  )
  expect(madeBy(give(s, { open: 'http://localhost:5173/?scene=print' }, 2 * MIN).state)?.picture).toBeNull()

  const site = met({ open: 'https://cards.example/', picture: SHOT }).state
  expect(madeBy(give(site, { open: 'https://stamps.example/' }, 2 * MIN).state)?.picture).toBeNull()
})

test('a new goal starts with nothing to open', () => {
  const s = met({ open: PAGE, picture: SHOT }).state
  const next = give(s, { goal: 'Postcards can be printed', milestones: [{ name: 'Ink' }, { name: 'Tray' }] }, 2 * MIN)

  expect(madeBy(next.state)).toBeNull()
})

test('a new goal given with a picture alone is refused, so its button never opens what the goal before it made', () => {
  const s = met({ open: PAGE, picture: SHOT }).state
  const milestones = [{ name: 'Ink' }, { name: 'Tray' }]
  const next = give(s, { goal: 'Postcards can be printed', milestones, picture: SHOT }, 2 * MIN)

  expect(next.result).toContain('give open as well')
  expect(statusOf(next.state)).toEqual(statusOf(s))

  const printed = give(s, { goal: 'Postcards can be printed', milestones, open: PAGE }, 2 * MIN)
  expect(madeBy(printed.state)).toMatchObject({ open: PAGE, picture: null })
})

test('the next goal the Status call sets takes what came after the goal before it was met, and nothing older', () => {
  expect(nextResult(met({ open: PAGE }).state)).toBeUndefined()
  expect(nextResult(give(met({}).state, { open: PAGE }, 2 * MIN).state)?.open).toBe(PAGE)
})

test('a met goal’s page given again on another port stays with it, and a new picture of it is the next goal’s', () => {
  const s = met({ open: PAGE, picture: SHOT }).state
  const moved = 'http://localhost:5174/?scene=paint'
  const again = give(s, { open: moved }, 2 * MIN).state

  expect(madeBy(again)?.open).toBe(moved)
  expect(nextResult(again)).toBeUndefined()
  expect(nextResult(give(again, { open: PAGE }, 2 * MIN + 1).state)).toBeUndefined()
  expect(nextResult(upgradeSession(JSON.parse(JSON.stringify(again))))).toBeUndefined()
  expect(nextResult(give(again, { open: PAGE, picture: SHOT }, 2 * MIN + 1).state)?.open).toBe(PAGE)
})

test('more work on a met goal’s page, given at the same address, is the next goal’s', () => {
  const again = give(met({ open: PAGE, picture: SHOT }).state, { open: PAGE }, 2 * MIN).state

  expect(nextResult(again)?.open).toBe(PAGE)
  expect(nextResult(upgradeSession(JSON.parse(JSON.stringify(again))))?.open).toBe(PAGE)
})

const EXCHANGE: Exchange = {
  person: 'go',
  trigger: null,
  activity: [],
  reply: 'Printed.',
  turn: 0,
  press: null,
  screen: '',
  tasks: [],
}

async function afterStatusCalls(start: Session, calls: { kind: 'reply' | 'mid-turn'; answer: string }[]) {
  let clock = 3 * MIN
  const { host: fake } = fakeHost(async () => null)
  const host = { ...fake, now: async () => (clock += 1) }
  await host.update(() => start)
  const exchanges: Record<'reply' | 'mid-turn', StatusExchange> = {
    reply: { kind: 'reply', exchange: EXCHANGE },
    'mid-turn': { kind: 'mid-turn', turn: { person: 'go', trigger: null, activity: ['printed a card'] } },
  }
  for (const { kind, answer } of calls) {
    const read = await readForStatus(host)
    const call = { exchange: exchanges[kind], ask: async () => answer }
    await askAndWriteStatus(host, read, call, [], read.s.presence.turnsApplied)
  }

  return statusOf(await host.read())
}

const NAMES_NOTHING = { kind: 'mid-turn', answer: 'NEW: working | Print style | drawn' } as const
const NAMES_GOAL = { kind: 'reply', answer: 'GOAL: Postcards can be printed | done Ink; done Tray' } as const

test('a Status call during the turn leaves the page of a goal that is not named yet for the call after the reply', async () => {
  const given = give(holding(null), { open: PAGE }, 2 * MIN).state
  const named = await afterStatusCalls(given, [NAMES_NOTHING, NAMES_GOAL])

  expect(named.goal).toMatchObject({ text: 'Postcards can be printed', result: { open: PAGE } })
  const dropped = await afterStatusCalls(given, [{ ...NAMES_NOTHING, kind: 'reply' }])
  expect(dropped.resultWaiting).toBeUndefined()
})

test('a Status call during the turn leaves the page given after a goal was met for the goal the next reply names', async () => {
  const given = give(met({}).state, { open: PAGE }, 2 * MIN).state
  const named = await afterStatusCalls(given, [NAMES_NOTHING, NAMES_GOAL])

  expect(named.goal).toMatchObject({ text: 'Postcards can be printed', result: { open: PAGE } })
})

test('an app the agent gives is told apart as one that Finder shows, and a page given after it is not', () => {
  const app = '/work/Postcards.app'
  const { state, result } = met({})
  const shown = give(state, { open: app }, 2 * MIN, files([app], undefined, [app]))

  expect(result).not.toContain('Finder')
  expect(shown.result).toContain(`shows ${app} in Finder`)
  expect(madeBy(upgradeSession(JSON.parse(JSON.stringify(shown.state))))?.isShownInFinder).toBe(true)
  expect(madeBy(give(shown.state, { open: PAGE }, 3 * MIN).state)?.isShownInFinder).toBeUndefined()
})

test('an address that grows past the limit once written out is refused, not lost at the next load', () => {
  const s = met({}).state
  for (const open of ['https://cards.example/' + 'é'.repeat(900), 'file:///work/a%0Ab.png'])
    expect(madeBy(give(s, { open }, 2 * MIN, files(['/work/a\nb.png'])).state)).toBeNull()
})
