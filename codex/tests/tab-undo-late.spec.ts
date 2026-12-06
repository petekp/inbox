import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Window } from 'happy-dom'
import { undoRegrows } from './tab-undo-regrow'
import { FAINT_OPACITY } from '../../core/view/row-motion'

test('an Undo pressed once the settled form shows fades that form out from what it showed, holds the height until that form shows faint, then grows from rest with its panel faint and fades the panel in as the space nearly opens', context =>
  undoRegrows(context, 25))

test('openPanel turns back directly via turnBackFades without dropping to faint when leftShown > FAINT_OPACITY', async context => {
  const window = new Window()
  const framesCalled: Keyframe[][] = []
  const animate = window.HTMLElement.prototype.animate
  window.HTMLElement.prototype.animate = function (this: HTMLElement, ...args: Parameters<typeof animate>) {
    const anim = animate.apply(this, args)
    anim.finished.catch(() => {})
    if (Array.isArray(args[0])) framesCalled.push(args[0] as Keyframe[])
    return anim
  }
  const saved = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    getComputedStyle: globalThis.getComputedStyle,
    KeyframeEffect: globalThis.KeyframeEffect,
    performance: globalThis.performance,
    DEMO_BUTTON: (globalThis as { DEMO_BUTTON?: unknown }).DEMO_BUTTON,
    DEMO_RECORDING: (globalThis as { DEMO_RECORDING?: unknown }).DEMO_RECORDING,
  }
  context.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete (globalThis as Record<string, unknown>)[k]
      else Object.defineProperty(globalThis, k, { value: v, writable: true, configurable: true })
    }
    void window.happyDOM.close()
  })
  for (const [k, v] of Object.entries({
    window,
    document: window.document,
    HTMLElement: window.HTMLElement,
    getComputedStyle: window.getComputedStyle.bind(window),
    KeyframeEffect: window.KeyframeEffect,
    DEMO_BUTTON: false,
    DEMO_RECORDING: false,
  }))
    Object.defineProperty(globalThis, k, { value: v, writable: true, configurable: true })

  const { openPanel } = await import('../src/tab-panel-fade')
  const row = window.document.createElement('div')
  row.dataset.motion = 'i1'
  const panel = window.document.createElement('div')
  panel.className = 'panel'
  row.appendChild(panel)
  window.document.body.appendChild(row)
  openPanel(panel as unknown as HTMLElement, false, 0, 120, { x: 20, v: 0 }, FAINT_OPACITY + 0.25, false)
  assert.ok(framesCalled.length > 0)
  assert.equal(framesCalled[0]?.[0]?.opacity, FAINT_OPACITY + 0.25)
  assert.equal(framesCalled[0]?.at(-1)?.opacity, 1)
  assert.ok(!framesCalled.some(frames => frames.some(frame => frame.opacity === FAINT_OPACITY)))
})
