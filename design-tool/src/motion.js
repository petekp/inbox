import { $, el, page, stateOf, picker, canvasWidth } from './workspace.js'
import { APPS, Cell } from '../preview/cell.js'
import { Box } from './box.js'
const MOVES = [
  { id: 'answer', name: 'Answer a question', state: 'q-sending', click: 'Bring it back' },
  { id: 'dismiss', name: 'Dismiss a question', state: 'q-dismiss', click: 'Dismiss' },
  {
    id: 'open',
    name: 'Open a folded row',
    state: 'q-list',
    click: 'Show glances while you are walking or driving?',
    track: /^Show glances while you are walking or driving\?$/,
  },
  { id: 'done', name: 'Mark a task done', state: 't-done', click: 'Done' },
]
const LONG = 1200
const STEP = 16

export function drawMotion({ render }) {
  const mv = MOVES.find(m => m.id === page.move),
    st = { ...stateOf(mv.state), steps: [] },
    mine = { runs: [], curves: {}, playing: 0 }
  const playButton = el(
    'button',
    { type: 'button', className: 'play', title: 'Play or pause (Space)', onclick: () => play() },
    'Play',
  )

  $('#bar').append(
    picker(
      'Action',
      MOVES.map(move => [move.id, move.name]),
      mv.id,
      move => {
        page.move = move
        render()
      },
    ),
    playButton,
    picker(
      'Speed',
      [
        [1, '1×'],
        [0.25, '0.25×'],
        [0.1, '0.1×'],
      ],
      page.speed,
      speed => {
        page.speed = Number(speed)
      },
    ),
  )
  const out = el('output'),
    scrub = el('input', { type: 'range', className: 'scrub', min: 0, max: LONG, step: STEP }),
    chart = el('div'),
    row = el('div', { className: 'grid' })
  scrub.setAttribute('aria-label', 'Time in the move, in ms')
  const width = Math.min(400, canvasWidth())
  row.style.gridTemplateColumns = 'repeat(auto-fit,' + width + 'px)'
  $('#stage').append(
    el(
      'p',
      { className: 'legend' },
      mv.track ? 'Row movement' : 'Movement below the row',
      el('span', { className: 'key herdr' }, 'Herdr'),
      el('span', { className: 'key codex' }, 'Codex'),
      el('span', { className: 'key base' }, 'Before'),
      out,
    ),
    chart,
    scrub,
    row,
  )
  const press = c => {
    const d = c.find(mv.click)
    if (d) c.click(d)
    else out.textContent = 'Move unavailable in ' + APPS[c.look].name
  }
  const advance = async (cell, time) => {
    if (cell.elapsed === 0 && time > 0) press(cell)
    while (cell.elapsed < time && !cell.closed) {
      const next = Math.min(cell.elapsed + STEP, time)
      await cell.run(next - cell.elapsed)
      cell.elapsed = next
    }
  }

  class MotionBox extends Box {
    async prepare(cell) {
      await cell.open([], { manualTime: true })
      if (this.isGone || cell.errors.length) return
      cell.elapsed = 0
      await advance(cell, page.t)
    }
    async draw() {
      await this.seeking
      if (this.isGone) return
      await super.draw({ fresh: true })
      if (this.isGone || !this.cell || this.isDue) return
      this.seek()
      measureCurves(this).catch(error => {
        if (!this.isGone) out.textContent = error.message
      })
    }
    seek() {
      if (this.seeking || this.isDue || !this.cell || this.cell.elapsed === page.t) return
      this.seeking = this.followTime()
        .catch(error => {
          if (!this.isGone) out.textContent = error.message
        })
        .finally(() => {
          this.seeking = null
        })
    }
    async followTime() {
      const focused = document.activeElement
      try {
        while (!this.isGone && !this.isDue && this.cell && this.cell.elapsed !== page.t) {
          const delta = page.t - this.cell.elapsed
          const jump = paused && delta > STEP
          if (delta < 0 || jump) await super.draw({ fresh: true })
          else await advance(this.cell, page.t)
        }
      } finally {
        if (this.el.contains(document.activeElement)) {
          document.activeElement.blur()
          focused?.focus?.({ preventScroll: true })
        }
      }
    }
  }

  const curve = async (b, side, values) => {
    const key = b.want()
    const c = new Cell({ look: b.look, state: st, probe: true, values: { ...values }, mode: page.mode })
    const isFrame = b.look === 'codex'
    c.el.classList.add('wait')
    b.el.append(c.el)
    try {
      await c.open([], { manualTime: true })
      if (b.isGone || b.want() !== key) return
      const under = [...c.root.querySelectorAll('*')]
          .filter(
            d =>
              d.getClientRects().length &&
              (
                mv.track ??
                /^(No open tasks|Check the glances outdoors in bright sun|Show glances while you are walking or driving\?|What should the wake word be for the agent\?|Snoozed glances come back after a restart)$/
              ).test(d.textContent.trim()),
          )
          .at(-1),
        y = () =>
          under?.isConnected
            ? isFrame
              ? under.getBoundingClientRect().top
              : (under.getBoundingClientRect().top - c.el.getBoundingClientRect().top) /
                (c.el.getBoundingClientRect().height / c.el.offsetHeight)
            : NaN
      const ys = [y()]
      c.elapsed = 0
      while (c.elapsed < LONG && !b.isGone && b.want() === key) {
        await advance(c, c.elapsed + STEP)
        ys.push(y())
      }
      if (b.isGone || b.want() !== key) return
      const k = (mine.curves[b.look] ??= {})
      k[side] = ys
      if (!Object.keys(page.values).length) k.before = k.after = ys
      plot()
    } finally {
      c.close()
    }
  }
  const measureCurves = async b => {
    if (b.theme !== page.mode) {
      delete mine.curves[b.look]
      b.theme = page.mode
    }
    const empty = !Object.keys(page.values).length
    const series = mine.curves[b.look]
    if (!series?.before || empty) await curve(b, 'before', {})
    if (!b.isGone && b.shown === b.want() && !page.isBefore && !empty) await curve(b, 'after', page.values)
    if (!b.isGone) plot()
  }
  const NS = 'http://www.w3.org/2000/svg',
    svgEl = (tag, a) => {
      const d = document.createElementNS(NS, tag)
      for (const [k, v] of Object.entries(a)) d.setAttribute(k, v)
      return d
    }
  const plot = () => {
    const all = Object.values(mine.curves).flatMap(c => Object.values(c)),
      far = ys => ys.map(y => y - ys[0]),
      lo = Math.min(0, ...all.flatMap(ys => far(ys).filter(Number.isFinite))),
      hi = Math.max(0, ...all.flatMap(ys => far(ys).filter(Number.isFinite))),
      span = Math.max(1, hi - lo),
      svg = svgEl('svg', { class: 'time', viewBox: '0 0 1000 200', preserveAspectRatio: 'none' })
    const line = (ys, stroke, dash) =>
      svg.append(
        svgEl('polyline', {
          points: far(ys)
            .map((y, i) =>
              Number.isFinite(y) ? ((i * STEP) / LONG) * 1000 + ',' + (12 + ((y - lo) / span) * 176).toFixed(1) : '',
            )
            .join(' '),
          fill: 'none',
          stroke,
          'stroke-width': 2,
          'stroke-dasharray': dash,
          'vector-effect': 'non-scaling-stroke',
        }),
      )
    for (const [l, c] of Object.entries(mine.curves)) {
      const dash = l === 'codex' ? '6 4' : 'none'
      if (c.before) line(c.before, 'var(--sub)', dash)
      if (c.after && !page.isBefore) line(c.after, 'var(--accent)', dash)
    }
    svg.append(
      svgEl('line', {
        id: 'now',
        y1: 0,
        y2: 200,
        stroke: 'var(--ink)',
        'stroke-width': 2,
        'vector-effect': 'non-scaling-stroke',
      }),
    )
    chart.replaceChildren(svg)
    mark()
  }
  const mark = () => {
    const at = chart.querySelector('#now')
    if (at) for (const k of ['x1', 'x2']) at.setAttribute(k, (page.t / LONG) * 1000)
    scrub.value = page.t
    scrub.style.setProperty('--position', (100 * page.t) / LONG + '%')
    out.textContent = Math.round(page.t) + ' ms'
  }
  const go = t => {
    page.t = t
    mark()
    for (const b of mine.runs) b.seek()
  }
  for (const l of ['herdr', 'codex']) {
    const b = new MotionBox(l, st, { isStill: true, zoom: width / 400, min: 330 })
    mine.runs.push(b)
    row.append(el('figure', {}, el('figcaption', {}, el('span', { title: APPS[l].truth }, APPS[l].name)), b.el))
  }
  scrub.addEventListener('input', () => {
    mine.playing++
    paused = true
    playButton.textContent = 'Play'
    go(scrub.valueAsNumber)
  })
  let paused = true
  const play = () => {
    const run = ++mine.playing
    if (!paused) {
      paused = true
      playButton.textContent = 'Play'
      return
    }
    paused = false
    playButton.textContent = 'Pause'
    let was = performance.now()
    if (page.t >= LONG) go(0)
    const step = n => {
      if (!row.isConnected || run !== mine.playing) return
      const t = Math.min(LONG, page.t + Math.max(0, n - was) * page.speed)
      was = n
      go(t)
      if (t < LONG) requestAnimationFrame(step)
      else {
        paused = true
        playButton.textContent = 'Play'
      }
    }
    requestAnimationFrame(step)
  }
  mark()
  return play
}
