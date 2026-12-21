import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { FRAME_MS, HEIGHT_SETTLE_MS } from '../../core/view/springs'
import { demoOverview, goalOf, HOUR, openStatus, setOverview } from './done-fold-fixture'
import { inTab } from './tab-harness'

const NARROW_TAB = 202
const WRAPPED_LINE = 20
const TAB_CSS = new URL('../src/tab-css/', import.meta.url)

const goalText = () => {
  const el = document.querySelector<HTMLElement>('[data-motion="goal-text"]')
  if (!el) throw new Error('the Status draws no goal text')
  return el
}

const headPadOf = (el: Element) => {
  const head = el.closest('.status-head.goal')
  if (!head) throw new Error('the goal text has no goal head')
  head.toggleAttribute('data-restyled')
  head.toggleAttribute('data-restyled')
  return getComputedStyle(head).paddingRight
}

test("in a narrow tab, the goal's text box is never shorter than its text while a met goal moves to the text column", async context => {
  await inTab(async ({ window, state, moves, settle, after }) => {
    const style = window.document.createElement('style')
    style.textContent = readdirSync(TAB_CSS)
      .map(file => readFileSync(new URL(file, TAB_CSS), 'utf8'))
      .join('\n')
    window.document.head.appendChild(style)
    const countedHeight = window.HTMLElement.prototype.getBoundingClientRect
    let openPad: string | null = null
    const isNarrowed = (el: HTMLElement) => openPad !== null && headPadOf(el) !== openPad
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
    openPad = headPadOf(goalText())

    setOverview(state, {
      ...overview,
      lastLookAt: now,
      goal: overview.goal ? { ...overview.goal, metAt: now - HOUR } : null,
    })
    await reread()
    assert.equal(goalOf(state).isMet, true)
    const short: string[] = []
    for (let t = 0; t <= 3 * HEIGHT_SETTLE_MS; t += FRAME_MS) {
      const el = goalText()
      const box = boxHeight(el, Date.now())
      const text = textHeight(el)
      if (box < text - 0.5) short.push(`${t} ms: box ${box.toFixed(1)} px, text ${text} px`)
      await after(FRAME_MS)
    }

    assert.equal(isNarrowed(goalText()), true)
    assert.deepEqual(short, [])
  }, context)
})
