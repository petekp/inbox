import { beforeEach, expect, test } from 'bun:test'

import { RECORD_LIMITS } from '../../core/domain/field-limits'
import {
  LEAD,
  WORKER,
  type Agent,
  fileOf,
  found,
  goTo,
  keyOf,
  later,
  now,
  pathOf,
  startedAfresh,
  terminalOf,
  toAll,
} from './agents'
import { steps } from './counted-mod'
import { sessionFiles, setExtraTerminals } from './gpui-stand-in'
import { openCounted, type Panel } from './stopped-draws'

beforeEach(startedAfresh)

const MOST_STEPS = 2_350
const SETTLED_LATER_MS = 5_000
const MID_MOVE_MS = 30
const TABS = ['tab needsYou', 'tab findings', 'tab prs', 'tab overview', 'tab group']
const PLAIN = 'Which checkout should **ship** first, and for `whom`? '
const LONGEST = Object.fromEntries(
  Object.entries({
    ask: RECORD_LIMITS.ask,
    context: RECORD_LIMITS.context,
    recReason: RECORD_LIMITS.why,
    title: RECORD_LIMITS.title,
    detail: RECORD_LIMITS.detail,
  }).map(([field, most]) => [field, PLAIN.repeat(most).slice(0, most)]),
)

function stepsOfRows(panel: Panel): Map<string, number> {
  const { latest } = panel.panel.steps as unknown as { latest: { draws: Map<string, () => unknown> } }
  steps.isCounting = () => true

  return new Map(
    [...latest.draws].map(([key, draw]) => {
      steps.count = 0
      draw()
      return [key, steps.count]
    }),
  )
}

const atLimits = (file: string) =>
  JSON.stringify(JSON.parse(file, (field, value) => (value && LONGEST[field]) || value))

async function openedOver(nested: number, isLongest = false): Promise<Panel> {
  const panel = await openCounted()
  const under: Agent[] = Array.from({ length: nested }, (_, i) => ({ ...WORKER, address: `t${i + 20}`, id: `s-${i}` }))
  const parentOf = (i: number) => (i % 3 === 0 ? LEAD : (under[i - 1] ?? LEAD))
  for (const a of [LEAD, ...under])
    sessionFiles.set(pathOf(a), isLongest ? atLimits(fileOf(a, now())) : fileOf(a, now()))
  const terminals = under.map((a, i) => {
    const { labels, ...terminal } = terminalOf(a)
    return { ...terminal, labels: { ...labels, 'fleet.parent': keyOf(parentOf(i)) } }
  })
  setExtraTerminals([terminalOf(LEAD), ...terminals])
  await goTo(panel, LEAD)

  return panel
}

async function shown(panel: Panel): Promise<void> {
  panel.paint()
  await panel.settle()
  panel.paint()
}

async function eachPage(panel: Panel): Promise<[string, number][]> {
  const counts: [string, number][] = []
  const count = (page: string) =>
    counts.push(...[...stepsOfRows(panel)].map(([key, of]): [string, number] => [`${page}: ${key}`, of]))
  const turns = [
    ...TABS.map(tab => [tab, () => panel.click(found(panel.paint(), tab))] as const),
    ['All', () => toAll(panel)] as const,
  ]
  for (const [page, turn] of turns) {
    turn()
    await shown(panel)
    count(page)
    panel.press('w')
    later(MID_MOVE_MS)
    panel.paint()
    count(`${page} mid-move`)
    later(SETTLED_LATER_MS)
    await shown(panel)
    count(`${page} opened`)
  }
  panel.press('?')
  await shown(panel)
  count('Help')

  return counts
}

function mostOfEachKind(counts: [string, number][]): Map<string, number> {
  const most = new Map<string, number>()
  for (const [row, count] of counts) {
    const kind = row.replace(/s-\d+/, 'any session')
    most.set(kind, Math.max(most.get(kind) ?? 0, count))
  }

  return most
}

for (const [texts, isLongest] of [
  ['ordinary texts', false],
  ['texts as long as they may be', true],
] as const)
  test(`no row of any page with ${texts} comes near the steps Herdr stops a draw at`, async () => {
    const counts = await eachPage(await openedOver(12, isLongest))
    expect(counts.filter(([, count]) => count > MOST_STEPS)).toEqual([])
  })

test('a row costs the same steps under twice as many sessions', async () => {
  const few = mostOfEachKind(await eachPage(await openedOver(12)))
  const many = mostOfEachKind(await eachPage(await openedOver(24)))
  const grown = [...many].filter(([kind, count]) => count > (few.get(kind) ?? 0) + 20)
  expect(grown).toEqual([])
})
