import { expect, test } from 'bun:test'

import { NEXT_FRAME_MS } from '../src/block-glide'
import type { RowMotion } from '../src/block-motion'
import type { Block, RowBlock } from '../src/blocks'
import { tabBlocks } from '../src/draw'
import { Heights, panelId, restId, titleId } from '../src/heights'
import { moveRows } from '../src/motion'
import { NO_TRACKS, type Tracks } from '../src/tracks'
import { NOW, demoScreen, uiOn } from './fixtures'

const LISTS = 60
const DRAWS = 40

function randomFrom(seed: number) {
  let state = seed
  const next = () => (state = (state * 1_664_525 + 1_013_904_223) % 2 ** 32) / 2 ** 32
  const isOnce = (chance: number) => next() < chance
  const below = (count: number) => Math.floor(next() * count)
  const pick = <T>(items: readonly T[]): T => {
    const item = items[below(items.length)]
    if (item === undefined) throw new Error('nothing to pick from')
    return item
  }
  return { isOnce, below, pick }
}

type Random = ReturnType<typeof randomFrom>

const PAGES = (['needsYou', 'prs', 'overview', 'findings'] as const).flatMap(tab =>
  [null, 'd11', 'd13', 'f1'].map(selected =>
    tabBlocks(demoScreen(), uiOn(tab, { selected, unfolded: ['question', 'task', 'pr'] })),
  ),
)

const ROW_CHANGES: ((r: RowBlock) => Partial<RowBlock>)[] = [
  r => ({ title: `${r.title} more words` }),
  r => ({ isSelected: !r.isSelected }),
  r => ({ settled: r.settled ? null : { label: 'Closed', tone: null, tint: 'done', at: 1 } }),
  r => ({ feedback: r.feedback ? null : { text: 'Discussing…', tone: null, source: null } }),
  r => ({ field: r.field ? null : { rowId: r.id, buttons: [] } }),
  r => ({ depth: (r.depth + 1) % 3 }),
]

function changed(b: Block, random: Random): Block {
  if (random.isOnce(0.4)) return random.pick(PAGES.flat().filter(other => other.id === b.id))
  if (b.kind === 'row') return { ...b, ...random.pick(ROW_CHANGES)(b) }
  if (b.kind === 'fold') return { ...b, total: (b.total ?? 0) + 1 }
  if (b.kind === 'pr') return { ...b, warning: b.warning ? null : 'Stopped' }
  return b
}

function changedList(list: readonly Block[], gone: Block[], random: Random): Block[] {
  const next = [...list]
  const at = random.below(next.length)
  const how = random.pick(['leave', 'come', 'move', 'change', 'change'])
  if (how === 'leave' && next.length > 5) gone.push(...next.splice(at, 1 + random.below(4)))
  if (how === 'come') next.splice(at, 0, ...gone.splice(0, 1 + random.below(3)))
  if (how === 'move') next.splice(random.below(next.length), 0, ...next.splice(at, 1))
  if (how === 'change') return next.map((b, i) => (i === at ? changed(b, random) : b))
  return next
}

const withStartedFields = (motion: ReadonlyMap<string, RowMotion>, now: number) =>
  [...motion].map(([id, m]) => [id, m.field && m.field.startsAt <= now ? { ...m, field: 'started' } : m])

class Look {
  readonly heights = new Heights()
  private tracks: Tracks = NO_TRACKS

  constructor(private readonly forgetsRest: boolean) {}

  draw(blocks: Block[], now: number, how: { isFirst: boolean; isInput: boolean; isForming: boolean }) {
    this.heights.startDraw()
    const known = structuredClone(this.heights)
    const last = this.forgetsRest ? { ...this.tracks, resting: new Map() } : this.tracks
    const { isFirst, isInput, isForming } = how
    const drawn = moveRows(blocks, last, now, isFirst, isInput, this.heights, new Set(), isForming)
    this.tracks = drawn.tracks
    const { rows, order } = drawn.tracks
    return {
      nextAt: drawn.nextAt,
      openAtRest: drawn.blocks.filter(b => b.kind === 'row' && b.isSelected && drawn.tracks.resting.has(b.id)).length,
      resting: drawn.tracks.resting.size,
      shown: {
        known,
        blocks: drawn.blocks,
        rows,
        order,
        motion: withStartedFields(drawn.motion, now),
        nextAt: drawn.nextAt,
      },
    }
  }
}

test('a list that skips the rows at rest draws, wakes and forgets sizes as one that steps every row', () => {
  let rested = 0
  let openRested = 0
  let formingRested = 0
  for (let seed = 1; seed <= LISTS; seed += 1) {
    const random = randomFrom(seed)
    const skipping = new Look(false)
    const stepping = new Look(true)
    const gone: Block[] = []
    let list = random.pick(PAGES)
    let now = NOW
    let nextAt: number | null = null
    const formingDraws = 1 + random.below(6)
    for (let draw = 0; draw < DRAWS; draw += 1) {
      if (random.isOnce(0.5)) list = changedList(list, gone, random)
      const isDueNext = nextAt !== null && random.isOnce(0.5)
      now = isDueNext && nextAt !== null ? nextAt : now + random.pick([NEXT_FRAME_MS, 45, 120, 5_000])
      const isFirst = draw === 0
      const how = { isFirst, isInput: random.isOnce(0.25), isForming: draw < formingDraws || random.isOnce(0.1) }
      const skipped = skipping.draw(list, now, how)
      const stepped = stepping.draw(list, now, how)
      expect({ seed, draw, ...skipped.shown }).toEqual({ seed, draw, ...stepped.shown })
      rested += skipped.resting
      openRested += skipped.openAtRest
      if (how.isForming) formingRested += skipped.resting
      nextAt = skipped.nextAt

      const blocks = skipped.shown.blocks
      const measured = random.isOnce(0.6) ? blocks.filter(() => random.isOnce(0.4)) : []
      for (const { id } of blocks)
        for (const key of [id, titleId(id), restId(id), panelId(id)]) {
          const size = { width: random.pick([300, 300, 200]), height: random.pick([18, 18.3, 36, 60]) }
          for (const { heights } of [skipping, stepping]) {
            heights.drawn(key)
            if (measured.some(b => b.id === id)) heights.measure(key, size, 1)
          }
        }
    }
  }
  expect(rested).toBeGreaterThan(1_000)
  expect(openRested).toBeGreaterThan(50)
  expect(formingRested).toBeGreaterThan(500)
})
