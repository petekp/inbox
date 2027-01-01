import { expect, test } from 'bun:test'

import { NOTHING_ANSWERS } from '../../core/domain/goal-result'
import { demoSession } from '../../core/view/demo'
import type { GoalResult } from '../../types'
import type { Block } from '../src/blocks'
import { tabBlocks } from '../src/draw'
import { drawOuts, resultLine } from '../src/out'
import type { Picture } from '../src/point-pictures'
import { ResultPictures } from '../src/result-pictures'
import { AGENT, NOW, demoScreen, sentOut, uiOn } from './fixtures'

const SHOT = { path: '/work/app/shots/paint.png', width: 1280, height: 800 }

function screenOf(result: GoalResult | null, metAt: number | null = NOW - 8000) {
  const s = demoSession(NOW, AGENT)
  const { overview } = s.ledger
  if (!overview?.goal) throw new Error('the demo has no goal')
  const goal = { ...overview.goal, metAt, ...(result ? { result } : {}) }

  return demoScreen({ ...s, ledger: { ...s.ledger, overview: { ...overview, goal } } })
}

const made = (fields: Partial<GoalResult> = {}): GoalResult => ({
  open: 'http://localhost:5173/',
  picture: SHOT,
  at: NOW - 9000,
  ...fields,
})
const blocksOf = (result: GoalResult | null, metAt?: number | null) =>
  tabBlocks(screenOf(result, metAt), uiOn('overview'))
const resultIn = (blocks: Block[]) => {
  const found = blocks.find(b => b.kind === 'result')

  return found?.kind === 'result' ? found : null
}

function pictures(copied: Picture | { problem: string } = { path: 'inbox/a.png', small: '', size: null, edge: null }) {
  const copies: (number | undefined)[] = []
  const results = new ResultPictures({
    isDue: (_path, _machine, _now, givenAt) => !copies.includes(givenAt),
    shownOf: (_path, _machine, givenAt) => (copies.includes(givenAt) ? copied : null),
    copy: async (_path, _machine, givenAt) => void copies.push(givenAt),
  })
  const check = async (result: GoalResult) => {
    const tasks: Promise<void>[] = []
    let draws = 0
    const cx = { notify: () => void (draws += 1) }
    const spawn = (body: (c: typeof cx) => Promise<void>) => void tasks.push(body(cx))
    results.check({ view: screenOf(result).view, machine: null }, { spawn }, NOW)
    await Promise.all(tasks)

    return draws
  }

  return { results, check }
}

test('what a met goal made stands right under the goal, and a goal still under way or with nothing made shows none', () => {
  const blocks = blocksOf(made())
  const at = blocks.findIndex(b => b.kind === 'result')

  expect(blocks.slice(0, at).every(b => b.kind === 'heading' || b.kind === 'note')).toBe(true)
  expect(resultIn(blocks)?.buttons[0].label).toBe('Open')
  expect(resultIn(blocksOf(made(), null))).toBeNull()
  expect(resultIn(blocksOf(null))).toBeNull()
})

test('a picture holds its size until its copy is there, and is copied again when the agent gives it again', async () => {
  const { results, check } = pictures()
  const drawn = (result: GoalResult) => resultIn(results.drawnIn(blocksOf(result), null))?.picture

  expect(drawn(made())).toEqual({ ...SHOT, copy: null })
  expect(await check(made())).toBe(1)
  expect(drawn(made())).toEqual({ ...SHOT, copy: 'inbox/a.png' })
  expect(await check(made())).toBe(0)

  const again = made({ at: NOW - 1000 })
  expect(drawn(again)?.copy).toBeNull()
  expect(await check(again)).toBe(1)
})

test('a picture whose file is gone leaves the button alone', async () => {
  const { results, check } = pictures({ problem: 'the file is missing' })
  await check(made())
  const shown = resultIn(results.drawnIn(blocksOf(made()), null))

  expect(shown?.picture).toBeNull()
  expect(shown?.buttons[0].label).toBe('Open')
})

test('where only the picture can open, its button waits for the copy, and a picture whose file is gone offers nothing', async () => {
  const onlyPicture = (blocks: Block[]) =>
    blocks.map(b => (b.kind === 'result' ? { ...b, opens: 'picture' as const } : b))
  const there = pictures()
  const drawn = () => resultIn(there.results.drawnIn(onlyPicture(blocksOf(made())), null))
  expect(drawn()?.buttons[0].isOut).toBe(true)
  await there.check(made())
  expect(drawn()?.buttons[0].isOut).toBe(false)

  const gone = pictures({ problem: 'the file is missing' })
  await gone.check(made())
  expect(resultIn(gone.results.drawnIn(onlyPicture(blocksOf(made())), null))).toBeNull()
})

test('the button says an open is under way, then how it ended when no host took the press', () => {
  const blocks = blocksOf(made())
  const open = resultIn(blocks)?.buttons[0].does
  if (open?.is !== 'press') throw new Error('the result has no press')
  const out = sentOut('goal-result', 'open-result', 'Open', 'local', open.effects)
  expect(resultIn(drawOuts(blocks, [out], {}))?.buttons[0]).toMatchObject({ label: 'Opening…', isOut: true })

  const part = { kind: 'open' as const, name: 'localhost:5173', isCommand: false }
  const ended = (error: string | null) => {
    const state = error === null ? ('done' as const) : ('failed' as const)
    const line = resultLine({ state, at: NOW, parts: [{ ...part, error }] }, null)
    return resultIn(drawOuts(blocks, [], { 'goal-result': line }))
  }
  expect(ended(null)).toMatchObject({ buttons: [{ label: '✓ Opened', isOut: false }], note: null })
  const silent = ended(NOTHING_ANSWERS)
  expect(silent?.buttons[0]).toMatchObject({ label: 'Open', isOut: false })
  expect(silent?.note?.tone).toBe('error')
  expect(silent?.note?.text).toContain(NOTHING_ANSWERS)
})
