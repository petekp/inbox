import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { FRAME_MS, HEIGHT_SETTLE_MS } from '../../core/view/springs'
import { demoOverview, goalOf, HOUR, openStatus, setOverview } from './status-tab-fixture'
import { inTab } from './tab-harness'

const NARROW_TAB = 202
const WRAPPED_LINE = 20
const TAB_CSS = new URL('../src/tab-css/', import.meta.url)

const goalText = () => {
  const el = document.querySelector<HTMLElement>('[data-motion="goal-text"]')
  if (!el) throw new Error('the Status draws no goal text')
  return el
}

const headMarginOf = (el: Element) => {
  const head = el.closest('.status-head.goal')
  if (!head) throw new Error('the goal text has no goal head')
  head.toggleAttribute('data-restyled')
  head.toggleAttribute('data-restyled')
  return getComputedStyle(head).marginRight
}

type GoalMoves = {
  flip: (isMet: boolean) => Promise<void>
  watch: (ms: number) => Promise<number[]>
  short: string[]
  isNarrowed: () => boolean
}

async function inNarrowStatus(context: TestContext, run: (moves: GoalMoves) => Promise<void>) {
  await inTab(async ({ window, state, moves, settle, after }) => {
    const style = window.document.createElement('style')
    style.textContent = readdirSync(TAB_CSS)
      .map(file => readFileSync(new URL(file, TAB_CSS), 'utf8'))
      .join('\n')
    window.document.head.appendChild(style)
    const countedHeight = window.HTMLElement.prototype.getBoundingClientRect
    let openMargin: string | null = null
    const isNarrowed = (el: HTMLElement) => openMargin !== null && headMarginOf(el) !== openMargin
    const textHeight = (el: HTMLElement) => countedHeight.call(el).height + (isNarrowed(el) ? WRAPPED_LINE : 0)
    window.HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const rect = countedHeight.call(this)
      if (!this.matches('[data-motion="goal-text"]')) return rect
      const held = parseFloat(this.style.height)
      return new window.DOMRect(0, 0, rect.width, Number.isNaN(held) ? textHeight(this) : held)
    }
    const boxHeight = (el: HTMLElement, at: number) => {
      const glide = moves.findLast(m => m.key === 'goal-text' && m.startsAt <= at)
      const frame = glide ? Math.floor((at - glide.startsAt) / FRAME_MS) : -1
      const glided = glide && frame < glide.heights.length ? glide.heights[frame] : undefined
      return glided ?? el.getBoundingClientRect().height
    }

    const now = Date.now()
    const overview = demoOverview(now)
    setOverview(state, { ...overview, lastLookAt: now })
    Object.defineProperty(document.body, 'clientWidth', { value: NARROW_TAB, configurable: true })
    const reread = await openStatus({}, settle, after)
    await after(2 * HEIGHT_SETTLE_MS)
    openMargin = headMarginOf(goalText())

    const short: string[] = []
    const started = Date.now()
    await run({
      short,
      isNarrowed: () => isNarrowed(goalText()),
      flip: async isMet => {
        setOverview(state, {
          ...overview,
          lastLookAt: now,
          goal: overview.goal ? { ...overview.goal, metAt: isMet ? now - HOUR : null } : null,
        })
        await reread()
        assert.equal(goalOf(state).isMet, isMet)
      },
      watch: async ms => {
        const boxes: number[] = []
        for (let t = 0; t < ms; t += FRAME_MS) {
          const el = goalText()
          const box = boxHeight(el, Date.now())
          const text = textHeight(el)
          if (box < text - 0.5) short.push(`${Date.now() - started} ms: box ${box.toFixed(1)} px, text ${text} px`)
          boxes.push(box)
          await after(FRAME_MS)
        }
        return boxes
      },
    })

    assert.equal(goalText().style.height, '')
  }, context)
}

test("in a narrow tab, the goal's text box is never shorter than its text while the goal is met, reopened, or flipped back as it slides, and keeps its space while it slides back", async context => {
  await inNarrowStatus(context, async ({ flip, watch, short, isNarrowed }) => {
    await flip(true)
    await watch(3 * HEIGHT_SETTLE_MS)
    assert.equal(isNarrowed(), true)
    await flip(false)
    await watch(3 * HEIGHT_SETTLE_MS)
    assert.equal(isNarrowed(), false)
    await flip(true)
    const sliding = await watch(HEIGHT_SETTLE_MS + 10 * FRAME_MS)
    await flip(false)
    const slidingBack = await watch(10 * FRAME_MS)
    assert.deepEqual(new Set(slidingBack), new Set([sliding.at(-1)]))
    await flip(true)
    await watch(4 * HEIGHT_SETTLE_MS)
    assert.equal(isNarrowed(), true)
    assert.deepEqual(short, [])
  })
})
