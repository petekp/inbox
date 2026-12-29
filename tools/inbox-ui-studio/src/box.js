import { $, el, page, shownValues } from './workspace.js'
import { Cell } from '../preview/cell.js'
const boxes = new Set()
const measured = new Set()
class Box {
  constructor(look, state, more = {}) {
    Object.assign(this, { look, state, width: 400, ...more })
    this.el = el('div', { className: 'box' })
    if (this.isStill) this.el.classList.add('still')
    this.el.style.width = this.width * this.scale + 'px'
    this.kept = {}
    boxes.add(this)
    this.el.addEventListener('pointerenter', () => this.wake())
    this.el.addEventListener('pointerleave', () => {
      this.leaves = performance.now() + 1500
    })
  }
  get scale() {
    return this.zoom ?? page.zoom
  }
  want() {
    return JSON.stringify([shownValues(), page.mode])
  }
  get isDue() {
    return !this.isGone && this.shown !== this.want()
  }
  async prepare(cell) {
    await cell.open(this.steps)
  }
  async draw({ fresh = false } = {}) {
    const want = this.want(),
      side = page.isBefore ? 'before' : 'after',
      kept = this.kept[side]
    if (fresh || kept?.want !== want) {
      const needsSource = !measured.has(this.look) && Object.keys(shownValues()).length > 0
      if (needsSource) {
        const source = new Cell({ look: this.look, state: this.state, mode: page.mode, probe: true })
        this.drawing = source
        source.el.classList.add('wait')
        this.el.append(source.el)
        try {
          await source.open([])
          if (!source.errors.length && !this.isGone) measured.add(this.look)
        } catch (error) {
          console.warn(this.look, error)
        } finally {
          source.close()
        }
        if (this.isGone) return
        if (want !== this.want()) return
      }
      const cell = new Cell({
        look: this.look,
        state: this.state,
        probe: page.isBefore,
        values: { ...shownValues() },
        mode: page.mode,
        width: this.width,
      })
      this.drawing = cell
      cell.el.classList.add('wait')
      this.el.append(cell.el)
      try {
        await this.prepare(cell)
      } catch (e) {
        cell.errors.push(String(e?.stack ?? e))
      }
      if (this.isGone || want !== this.want()) {
        cell.close()
        this.drawing = null
        return
      }
      if (cell.errors.length) console.warn(this.look, this.state.id, cell.errors[0])
      if (!cell.errors.length && !Object.keys(cell.values).length) measured.add(this.look)
      kept?.cell.close()
      this.kept[side] = { want, cell }
    }
    this.el.querySelector(':scope > .none')?.remove()
    const preview = this.kept[side]?.cell
    if (preview && (preview.errors.length || preview.missed.length)) {
      for (const { cell } of Object.values(this.kept)) cell.el.classList.add('wait')
      this.cell = null
      this.el.style.height = 'auto'
      this.el.append(
        el(
          'div',
          { className: 'none' },
          'Preview unavailable. ' + (preview.missed[0] ?? 'The app could not draw this state.'),
        ),
      )
      this.shown = want
      return
    }
    this.shown = want
    this.place(side)
    this.after?.()
  }
  place(side = this.side) {
    this.side = side
    const c = (this.cell = this.kept[side]?.cell)
    if (!c) return
    for (const k of Object.values(this.kept)) k.cell.el.classList.toggle('wait', k.cell !== c)
    const z = this.scale,
      h = Math.max(40, (c.height ?? 400) - (c.top ?? 0))
    c.el.style.transform = 'translateY(' + -(c.top ?? 0) * z + 'px) scale(' + z + ')'
    Object.assign(this.el.style, { width: this.width * z + 'px', height: Math.max(h, this.min ?? 0) * z + 'px' })
  }

  wake() {
    this.leaves = Infinity
    if (this.isLive || this.isStill) return
    this.isLive = true
    this.el.classList.add('live')
    let was = performance.now(),
      isBusy = false
    const step = async () => {
      if (this.isGone || performance.now() > this.leaves) {
        this.isLive = false
        this.el.classList.remove('live')
        if (this.el.contains(document.activeElement)) document.activeElement.blur()
        return
      }
      if (!isBusy && this.cell) {
        isBusy = true
        const now = performance.now(),
          c = this.cell
        try {
          await c.run(Math.min(100, now - was), 100)
          c.fit()
          this.place()
        } catch (error) {
          console.warn(error)
          this.leaves = 0
        }
        was = now
        isBusy = false
      }
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }
  close() {
    this.isGone = true
    boxes.delete(this)
    if (this.drawing && !Object.values(this.kept).some(k => k.cell === this.drawing)) this.drawing.close()
    for (const k of Object.values(this.kept)) k.cell.close()
    this.el.remove()
  }
}
let isDrawing = false
async function redraw(onSettled) {
  if (isDrawing) return
  isDrawing = true
  $('#stage').setAttribute('aria-busy', 'true')
  try {
    for (;;) {
      const due = [...boxes].filter(b => b.isDue)
      if (!due.length) break
      const near = b => {
        const r = b.el.getBoundingClientRect()
        return r.bottom > -200 && r.top < innerHeight + 200 ? 0 : 1
      }
      await due.sort((a, b) => near(a) - near(b))[0].draw()
      await new Promise(ok => setTimeout(ok))
    }
  } finally {
    isDrawing = false
    $('#stage').setAttribute('aria-busy', 'false')
  }
  onSettled()
}
const clear = () => {
  for (const b of [...boxes]) b.close()
  $('#stage').replaceChildren()
  $('#bar').replaceChildren()
}

export { Box, clear, redraw }
