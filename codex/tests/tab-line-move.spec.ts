import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { TestContext } from 'node:test'
import { Window } from 'happy-dom'
import { LEAVE_FADE_MS, LINE_MOVE_MS } from '../../core/view/row-motion'
import type { RowState } from '../../core/view/row-motion'
import { FRAME_MS } from '../../core/view/springs'

const window = new Window()
window.document.body.innerHTML = '<div id="app"></div>'
type Call = { el: HTMLElement; frames: Keyframe[]; pseudo: string | null; anim: Animation }
const calls: Call[] = []
const animate = window.HTMLElement.prototype.animate
window.HTMLElement.prototype.animate = function (this: HTMLElement, ...args: Parameters<typeof animate>) {
  const anim = animate.apply(this, args)
  anim.finished.catch(() => {})
  const [frames, options] = args
  const pseudo = typeof options === 'object' ? ((options as { pseudoElement?: string }).pseudoElement ?? null) : null
  calls.push({
    el: this,
    frames: Array.isArray(frames) ? (frames as Keyframe[]) : [],
    pseudo,
    anim: anim as unknown as Animation,
  })
  return anim
}
const boxes = new WeakMap<object, { top: number; height: number }>()
const restTops = new WeakMap<object, number>()
let isAtRest = false
const settling = {
  effect: { getComputedTiming: () => ({ endTime: 1 }) },
  get currentTime() {
    return isAtRest ? 1 : 0
  },
  set currentTime(time: number) {
    isAtRest = time === 1
  },
}
Object.defineProperty(window.document, 'getAnimations', { value: () => [settling], configurable: true })
window.HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
  const box = boxes.get(this) ?? { top: 0, height: 0 }
  const shift = parseFloat(String(this.style.translate ?? '').split(' ')[1] ?? '') || 0
  const top = (isAtRest ? restTops.get(this) : undefined) ?? box.top
  return new window.DOMRect(0, top + shift, 300, box.height)
}
const media = window.matchMedia('(prefers-reduced-motion: reduce)')
Object.defineProperty(media, 'matches', { get: () => false })
Object.defineProperty(window, 'setTimeout', { value: (run: () => void, ms: number) => globalThis.setTimeout(run, ms) })
Object.defineProperty(window, 'clearTimeout', { value: (id: number) => globalThis.clearTimeout(id) })
for (const [key, value] of Object.entries({
  window,
  document: window.document,
  Event: window.Event,
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  KeyframeEffect: window.KeyframeEffect,
  ResizeObserver: window.ResizeObserver,
  sessionStorage: window.sessionStorage,
  navigator: window.navigator,
  matchMedia: () => media,
  getComputedStyle: window.getComputedStyle.bind(window),
  requestAnimationFrame: (run: (now: number) => void) => globalThis.setTimeout(() => run(Date.now()), 16),
  DEMO_BUTTON: false,
  DEMO_RECORDING: false,
}))
  Object.defineProperty(globalThis, key, { value, writable: true, configurable: true })
after(() => window.happyDOM.close())

const lastShown = (el: HTMLElement, pseudo: string | null = null): number | null => {
  const live = calls.filter(
    c => c.el === el && c.pseudo === pseudo && c.anim.playState !== 'idle' && c.frames.some(f => 'opacity' in f),
  )
  const last = live.at(-1)?.frames.at(-1)
  return last === undefined ? null : Number(last.opacity)
}

type Line = { key: string; state: RowState | null; top: number; height?: number; isParent?: boolean; restTop?: number }

async function onPage(context: TestContext, lines: Line[], pageClass = 'status-page') {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 })
  const realNow = performance.now
  performance.now = () => Date.now()
  context.after(() => {
    performance.now = realNow
  })
  const { drawnRows, root } = await import('../src/tab-state')
  const { moveLines } = await import('../src/tab-line-move')
  const { showConnectors } = await import('../src/tab-connectors')
  drawnRows.clear()
  calls.length = 0
  root.innerHTML = ''
  const page = document.createElement('main')
  page.className = pageClass
  const list = document.createElement('div')
  list.className = 'list'
  page.appendChild(list)
  root.appendChild(page)
  const els = new Map<string, HTMLElement>()
  for (const line of lines) {
    const el = document.createElement('div')
    el.className = line.isParent ? 'row has-children connector-entering' : 'row'
    el.dataset.motion = line.key
    list.appendChild(el)
    boxes.set(el, { top: line.top, height: line.height ?? 40 })
    if (line.restTop !== undefined) restTops.set(el, line.restTop)
    els.set(line.key, el)
    if (line.state) drawnRows.set(line.key, { track: { state: line.state, since: Date.now(), hasOpenForm: false } })
  }
  const all = [...els.values()]
  const row = (key: string) => {
    const el = els.get(key)
    if (!el) throw new Error(`no row ${key}`)
    return el
  }
  const draw = (changed: string[]) => {
    moveLines(all, new Set(changed), 0)
    showConnectors()
  }
  const copy = () => document.querySelector<HTMLElement>('body > .status-page .list > *')
  const after = (ms: number) => context.mock.timers.tick(ms)
  const carry = (key: string, top: number) => boxes.set(row(key), { top, height: 40 })
  const turn = (key: string, state: RowState) =>
    drawnRows.set(key, { track: { state, since: Date.now(), hasOpenForm: false } })
  const fadeOut = (key: string) => {
    row(key).animate([{ opacity: 1 }, { opacity: 0 }], { duration: LEAVE_FADE_MS, fill: 'forwards' })
    row(key).style.opacity = '0'
  }
  context.after(() => context.mock.timers.tick(LINE_MOVE_MS + 1_000))
  return { row, draw, copy, after, carry, turn, fadeOut }
}

const undo: Line[] = [
  { key: 'goal-s1', state: 'entering', top: 100, height: 60 },
  { key: 'goal-m2', state: null, top: 170 },
  { key: 'goal-m3', state: 'entering', top: 220 },
  { key: 'folded-steps-done-s3', state: 'leaving', top: 300 },
  { key: 'folded-steps-done-s1', state: 'leaving', top: 400, height: 46 },
]
const all = undo.map(line => line.key)

test('Undo fades back in the rows its glide crosses as the glide starts, and a row that leaves stays out', async context => {
  const page = await onPage(context, undo)
  page.fadeOut('folded-steps-done-s3')
  page.draw(all)
  assert.equal(lastShown(page.row('goal-m3')), 0)
  page.after(LEAVE_FADE_MS)
  assert.ok(page.copy() !== null, 'the line still glides')
  assert.equal(lastShown(page.row('goal-m3')), 1)
  assert.equal(lastShown(page.row('goal-m2')), 1)
  page.after(LINE_MOVE_MS + 200)
  assert.equal(lastShown(page.row('folded-steps-done-s3')), 0)
})

for (const [when, ms] of [
  ['before a glide starts', LEAVE_FADE_MS / 2],
  ['while a line glides', LEAVE_FADE_MS + LINE_MOVE_MS / 3],
] as const) {
  test(`a draw at rest ${when} shows every row where it rests, and nothing moves after it`, async context => {
    const page = await onPage(context, undo)
    const { endLineMoves } = await import('../src/tab-line-move')
    page.draw(all)
    page.after(ms)
    assert.ok(page.copy() !== null, 'the line does not glide')
    endLineMoves()
    const drawn = calls.length
    const isResting = () =>
      assert.ok(
        all.every(key => lastShown(page.row(key)) !== 0 && page.row(key).style.visibility === ''),
        'a row is still held',
      )
    assert.ok(page.copy() === null, 'a copy of the line still shows')
    isResting()
    page.after(LEAVE_FADE_MS + LINE_MOVE_MS + 200)
    isResting()
    assert.equal(calls.length, drawn)
  })
}

test('rows held for a distant slide show at once in a draw at rest, and a later hold keeps its full time', async context => {
  const page = await onPage(context, [
    { key: 'status-a', state: 'entering', top: 400, restTop: 100 },
    { key: 'status-b', state: null, top: 460, restTop: 160 },
  ])
  const { endLineMoves } = await import('../src/tab-line-move')
  page.draw(['status-a'])
  assert.equal(lastShown(page.row('status-a')), 0)
  endLineMoves()
  assert.equal(lastShown(page.row('status-a')), null)
  page.after(LINE_MOVE_MS / 2)
  page.draw(['status-a'])
  page.after(LINE_MOVE_MS / 2 + 50)
  assert.equal(lastShown(page.row('status-a')), 0)
  page.after(LINE_MOVE_MS / 2)
  assert.equal(lastShown(page.row('status-a')), 1)
})

const fadeOut = (el: HTMLElement) => {
  const fade = calls.findLast(c => c.el === el && c.anim.playState !== 'idle')
  if (!fade) throw new Error('Expected the milestone to be fading out')
  return fade
}

test('a draw before the glide starts leaves the rows it crosses fading out from where they were', async context => {
  const page = await onPage(context, undo)
  page.draw(all)
  const first = fadeOut(page.row('goal-m2'))
  const startedAt = first.anim.startTime
  page.after(LEAVE_FADE_MS / 3)
  page.draw([])
  const fade = fadeOut(page.row('goal-m2'))
  assert.notEqual(fade.anim, first.anim)
  assert.equal(Number(fade.frames[0]?.opacity), 1)
  assert.equal(Number(fade.frames.at(-1)?.opacity), 0)
  assert.equal(fade.anim.startTime, startedAt)
})

test('a fade out a later draw cancelled starts again from the time it first started', async context => {
  const page = await onPage(context, undo)
  page.draw(all)
  const first = fadeOut(page.row('goal-m2'))
  const startedAt = first.anim.startTime
  page.after(LEAVE_FADE_MS / 2)
  first.anim.cancel()
  page.draw([])
  const fade = fadeOut(page.row('goal-m2'))
  assert.notEqual(fade.anim, first.anim)
  assert.equal(fade.anim.startTime, startedAt)
})

test('a row faded out of the way of the glide fades where it is drawn while the layout moves under it', async context => {
  const page = await onPage(context, undo)
  page.draw(all)
  page.carry('goal-m2', 400)
  page.after(FRAME_MS * 2)
  assert.equal(lastShown(page.row('goal-m2')), 0)
  assert.equal(page.row('goal-m2').getBoundingClientRect().top, 170)
  page.after(LEAVE_FADE_MS)
  assert.equal(lastShown(page.row('goal-m2')), 1)
  assert.equal(page.row('goal-m2').getBoundingClientRect().top, 400)
})

test('a draw while the line glides leaves the rows shown at the glide start in sight', async context => {
  const page = await onPage(context, undo)
  page.draw(all)
  page.after(LEAVE_FADE_MS + 30)
  page.draw([])
  assert.equal(lastShown(page.row('goal-m3')), 1)
  assert.equal(lastShown(page.row('goal-m2')), 1)
})

test("the gliding copy's height goes from the leaving row's to the entering row's, so the lines under it stay joined", async context => {
  const page = await onPage(context, undo)
  page.draw(all)
  page.after(LEAVE_FADE_MS + LINE_MOVE_MS / 3)
  const height = parseFloat(page.copy()?.style.height ?? '')
  assert.ok(height > 46 && height < 60, `copy height ${height}`)
})

test('a connector waits out of sight with the held row it joins, again when a later draw holds that row again, and until a gliding row it joins lands', async context => {
  const page = await onPage(context, [
    { key: 'goal-s1', state: null, top: 100, isParent: true },
    { key: 'goal-s1-i1', state: 'entering', top: 150 },
    { key: 'goal-m2', state: null, top: 200, isParent: true },
    { key: 'goal-s2', state: 'entering', top: 250 },
    { key: 'folded-steps-done-s2', state: 'leaving', top: 400 },
  ])
  const connector = (key: string) => lastShown(page.row(key), '::before')
  page.draw(['goal-s1-i1'])
  assert.equal(connector('goal-s1'), 1)
  for (const restTop of [500, 900]) {
    restTops.set(page.row('goal-s1-i1'), restTop)
    page.draw(['goal-s1-i1'])
    assert.equal(connector('goal-s1'), 0)
    page.after(LINE_MOVE_MS + 10)
    assert.equal(connector('goal-s1'), 1)
  }

  page.draw(['goal-s2', 'folded-steps-done-s2'])
  page.after(LEAVE_FADE_MS)
  assert.equal(connector('goal-m2'), 0)
  page.after(LINE_MOVE_MS + 200)
  assert.equal(connector('goal-m2'), 1)
})

test('a line turned back during its glide starts from where its copy is drawn, with its height, and glides back at once', async context => {
  const remove: Line[] = [
    { key: 'goal-s1', state: 'leaving', top: 100, height: 60 },
    { key: 'folded-steps-done-s1', state: 'entering', top: 400, height: 46 },
  ]
  const page = await onPage(context, remove)
  const { drawnRows } = await import('../src/tab-state')
  const keys = remove.map(line => line.key)
  page.draw(keys)
  page.after(LEAVE_FADE_MS + LINE_MOVE_MS / 4)
  const top = parseFloat(page.copy()?.style.top ?? '')
  const height = parseFloat(page.copy()?.style.height ?? '')
  assert.ok(top > 100 && top < 400, `copy top ${top}`)
  drawnRows.set('goal-s1', { track: { state: 'entering', since: Date.now(), hasOpenForm: false } })
  drawnRows.set('folded-steps-done-s1', { track: { state: 'leaving', since: Date.now(), hasOpenForm: false } })
  page.draw(keys)
  assert.equal(parseFloat(page.copy()?.style.top ?? ''), top)
  assert.equal(parseFloat(page.copy()?.style.height ?? ''), height)
  page.after(FRAME_MS * 3)
  const back = parseFloat(page.copy()?.style.top ?? '')
  assert.ok(back < top, `the turned-back copy holds at ${back} three frames after the turn`)
})

test('a line turned back keeps gliding when a line at rest would cross it', async context => {
  const remove: Line[] = [
    { key: 'goal-a', state: 'leaving', top: 100 },
    { key: 'goal-b', state: 'leaving', top: 160 },
    { key: 'folded-steps-done-b', state: 'entering', top: 250 },
    { key: 'folded-steps-done-a', state: 'entering', top: 460 },
  ]
  const page = await onPage(context, remove)
  const { drawnRows } = await import('../src/tab-state')
  const keys = remove.map(line => line.key)
  const copies = () => Array.from(document.querySelectorAll<HTMLElement>('body > .status-page .list > *'))
  page.draw(keys)
  page.after(LEAVE_FADE_MS + LINE_MOVE_MS / 5)
  const tops = copies().map(copy => copy.style.top)
  assert.equal(tops.length, 1)
  for (const [key, state] of [
    ['goal-a', 'entering'],
    ['goal-b', 'entering'],
    ['folded-steps-done-a', 'leaving'],
    ['folded-steps-done-b', 'leaving'],
  ] as const) {
    drawnRows.set(key, { track: { state, since: Date.now(), hasOpenForm: false } })
  }
  page.draw(keys)
  assert.deepEqual(
    copies().map(copy => copy.style.top),
    tops,
  )
})

test('a shown row that leaves while the layout carries it far fades where it is drawn', async context => {
  const page = await onPage(context, [{ key: 'status-head', state: 'leaving', top: 140, restTop: 440 }])
  page.draw(['status-head'])
  page.carry('status-head', 300)
  page.after(FRAME_MS * 2)
  assert.equal(page.row('status-head').getBoundingClientRect().top, 140)
  page.fadeOut('status-head')
  page.after(FRAME_MS * 2)
  assert.equal(page.row('status-head').getBoundingClientRect().top, 300)
})

test('a row kept where it is drawn that a draw turns back fades out there before it shows where it rests', async context => {
  const page = await onPage(context, [{ key: 'status-head', state: 'leaving', top: 140, restTop: 440 }])
  page.draw(['status-head'])
  page.carry('status-head', 300)
  page.after(FRAME_MS * 2)
  page.turn('status-head', 'entering')
  page.draw(['status-head'])
  page.after(FRAME_MS * 2)
  assert.equal(page.row('status-head').getBoundingClientRect().top, 140)
  assert.equal(lastShown(page.row('status-head')), 0)
})

const enteringFar: Line[] = [{ key: 'row-a', state: 'entering', top: 100, restTop: 300 }]

test('a row that enters far from where it rests is held out of sight on the Status page', async context => {
  const { row, draw } = await onPage(context, enteringFar)
  draw(['row-a'])
  assert.equal(lastShown(row('row-a')), 0)
})

test('a row that enters far from where it rests on another tab is not held, so it fades in as its space opens', async context => {
  const { row, draw } = await onPage(context, enteringFar, 'asks-page')
  draw(['row-a'])
  assert.equal(lastShown(row('row-a')), null)
})

test('turning back a last active move keeps cleared rows held until the next move starts, and clears non-entering rows from their current opacity', async context => {
  const pair: Line[] = [
    { key: 'goal-s1', state: 'leaving', top: 100 },
    { key: 'folded-steps-done-s1', state: 'entering', top: 300 },
    { key: 'status-other', state: 'open', top: 200 },
  ]
  const page = await onPage(context, pair)
  const { drawnRows } = await import('../src/tab-state')
  const { isHeldRow } = await import('../src/tab-line-holds')
  page.row('status-other').style.opacity = '0.4'
  page.row('status-other').animate([{ opacity: 0.4 }, { opacity: 0.4 }], { duration: 1000, fill: 'forwards' })
  page.draw(pair.map(line => line.key))
  assert.equal(isHeldRow(page.row('status-other')), true)
  const clearCall = calls.findLast(c => c.el === page.row('status-other') && c.frames.some(f => 'opacity' in f))
  assert.equal(Number(clearCall?.frames[0]?.opacity), 0.4)
  page.after(LEAVE_FADE_MS + LINE_MOVE_MS / 4)
  drawnRows.set('goal-s1', { track: { state: 'entering', since: Date.now(), hasOpenForm: false } })
  drawnRows.set('folded-steps-done-s1', { track: { state: 'leaving', since: Date.now(), hasOpenForm: false } })
  const animCountBeforeTurn = calls.length
  page.draw(pair.map(line => line.key))
  const restoredDuringTurn = calls
    .slice(animCountBeforeTurn)
    .filter(c => c.el === page.row('status-other') && Number(c.frames.at(-1)?.opacity) === 1)
  assert.equal(restoredDuringTurn.length, 0)
  assert.equal(isHeldRow(page.row('status-other')), true)
})
