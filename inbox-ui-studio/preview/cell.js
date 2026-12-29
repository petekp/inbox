import { Clock, load, openCodex } from './host.js'
const HERDR = {
  dark: {
    foreground: '#eeeeef',
    background: '#22252a',
    raised: '#2b3036',
    border: '#373a3f',
    input: '#4a5159',
    hover: '#ffffff14',
    selected: '#ffffff1a',
    solid: '#eeeeef',
    solid_foreground: '#22252a',
    muted: '#9c9ea1',
    done: '#82c1ff',
    ansi1: '#ff6b80',
    ansi2: '#7ecd8f',
    ansi3: '#ffae42',
    ansi4: '#82c1ff',
    ansi5: '#cab0ff',
    ansi6: '#8cc8c0',
    typography: { mono: 'Menlo' },
  },
  light: {
    foreground: '#1f2328',
    background: '#ffffff',
    raised: '#f3f4f6',
    border: '#d5d9de',
    input: '#c3c8ce',
    hover: '#0000000d',
    selected: '#00000012',
    solid: '#1f2328',
    solid_foreground: '#ffffff',
    muted: '#5f6872',
    done: '#0a63c9',
    ansi1: '#c4283c',
    ansi2: '#1a7f37',
    ansi3: '#9a6700',
    ansi4: '#0a63c9',
    ansi5: '#7a3fd1',
    ansi6: '#1b7c83',
    typography: { mono: 'Menlo' },
  },
}
export const APPS = {
  herdr: {
    name: 'Herdr',
    bundle: 'herdr',
    truth: 'Herdr draws its panel with simulated controls, fonts, colors and springs.',
  },
  codex: {
    name: 'Codex',
    truth: "The real page. Its colors come from the repo's test page. Antigravity's side pane uses this page too.",
  },
  desktop: {
    name: 'Claude desktop',
    bundle: 'pane',
    truth: "The Inbox's own rows, laid out by a stand-in. Buttons, fields and colors are copies.",
  },
  terminal: {
    name: 'Claude Code',
    bundle: 'pane',
    truth: "The Inbox's own rows on a drawn grid. Theme colors are a copy. Your terminal picks the font.",
  },
  omp: { name: 'omp', bundle: 'omp', truth: "The panel's own code, line for line. Theme colors are a copy." },
  exact: { name: 'iPhone and web', truth: 'This dark screenshot stays the same when you edit a value.' },
}
export const LIVE = ['herdr', 'codex', 'desktop', 'terminal', 'omp']
const breathe = () =>
  new Promise(ok => {
    const c = new MessageChannel()
    c.port1.onmessage = () => {
      c.port1.close()
      ok()
    }
    c.port2.postMessage(0)
  })
const norm = t => t.replace(/\s+/g, ' ').trim()
export const BASE = Date.UTC(2026, 10, 10, 12)
export class Cell {
  constructor({ look, state, values = {}, mode = 'dark', width = 400, probe = false, paintRoles }) {
    Object.assign(this, { look, state, values, mode, width, probe, paintRoles })
    this.errors = []
    this.missed = []
    this.el = document.createElement('div')
    this.el.className = 'app app-' + look + ' ' + mode
    this.el.style.width = width + 'px'
    this.el.style.height = '1500px'
  }
  async open(steps = this.state.steps ?? [], { manualTime = false } = {}) {
    const had = document.activeElement,
      { look, state, values, mode, el } = this,
      clock = (this.clock = new Clock(BASE))
    if (look === 'codex') {
      this.stage = openCodex(el, { probe: this.probe, values, clock, mode, patch: state.patch, manualTime })
      this.host = this.stage.host
      await this.stage.started
      if (this.closed) return this
      if (!this.stage.doc) throw new Error(this.host.errors[0] ?? 'Codex did not load.')
      this.anims = new Map()
    } else {
      this.host = load(APPS[look].bundle, {
        probe: this.probe,
        clock,
        values,
        theme: this.paintRoles ? { ...HERDR[mode], ...this.paintRoles.herdr } : HERDR[mode],
        extra: { themeName: mode, isLight: mode === 'light', paintRoles: this.paintRoles },
      })
      if (state.patch) this.host.session = state.patch(this.host.demo())
      this.stage = this.host.open(el, { look })
      await this.stage.started
    }
    this.errors = this.host.errors
    if (this.closed) return this
    await this.run(look === 'herdr' ? 900 : 200, 50)
    if (state.tab && (state.tab !== 'needsYou' || look === 'codex' || look === 'omp' || look === 'herdr'))
      await this.act({ tab: state.tab })
    for (const s of steps) await this.act(s)
    // An app may take the keyboard when it opens a text field. The page keeps it.
    if (el.contains(document.activeElement) && !el.contains(had)) {
      document.activeElement.blur()
      had?.focus?.({ preventScroll: true })
    }
    this.fit()
    return this
  }
  get doc() {
    return this.stage.doc ?? this.el.ownerDocument
  }
  get root() {
    return this.look === 'codex' ? this.stage.doc.body : this.el
  }

  async run(ms, step = 16) {
    const end = this.clock.now() + ms
    while (this.clock.now() < end && !this.closed) {
      this.clock.to(Math.min(end, this.clock.now() + step))
      try {
        this.stage.frame()
      } catch (e) {
        this.errors.push(String(e?.stack ?? e))
        return
      }
      await breathe()
      if (this.stage.drawn) await this.stage.drawn
      if (this.look === 'codex') this.pose()
    }
    if (this.look !== 'codex') {
      this.stage.frame()
      if (this.stage.drawn) await this.stage.drawn
    }
  }
  pose() {
    const now = this.clock.now()
    for (const a of this.stage.doc.getAnimations()) {
      let from = this.anims.get(a)
      if (from === undefined) {
        from = now
        this.anims.set(a, from)
        a.pause()
      }
      const t = now - from,
        end = a.effect.getComputedTiming().endTime
      try {
        if (Number.isFinite(end) && t >= end) a.finish()
        else a.currentTime = t
      } catch {}
    }
  }
  find(label) {
    const want = [].concat(label),
      is = d => {
        const label = d.getAttribute('aria-label') ?? ''
        const name = this.look === 'terminal' ? label.replace(/^\d+\)\s+/, '') : label
        const text = norm(d.textContent).replace(/^[a-z0-9]: /, '')
        return want.some(
          w => name === w || text === w || text === w + ' (recommended)' || name === w + ' (recommended)',
        )
      }
    let at = null
    for (const d of this.root.querySelectorAll('*'))
      if (
        d.getClientRects().length &&
        d.tagName !== 'STYLE' &&
        d.tagName !== 'SCRIPT' &&
        (at ? at.contains(d) : true) &&
        is(d)
      )
        at = d
    return at
  }
  fire(d, type, more = {}) {
    const r = d.isConnected ? (this.box = d.getBoundingClientRect()) : this.box
    if (type.startsWith('pointer') && this.look !== 'codex') d = this.within ?? d
    const W = d.ownerDocument.defaultView,
      C = type.startsWith('pointer') ? W.PointerEvent : W.MouseEvent
    d.dispatchEvent(
      new C(type, {
        bubbles: !/enter|leave/.test(type),
        cancelable: true,
        composed: true,
        view: W,
        button: 0,
        clientX: r.left + r.width / 2,
        clientY: r.top + r.height / 2,
        pointerType: 'mouse',
        ...more,
      }),
    )
  }
  force(d, what) {
    const isAll = this.look === 'codex'
    for (let x = d; x && x !== this.root && x.nodeType === 1; x = x.parentElement) {
      x.dataset.force = isAll || x === d || x.firstElementChild === d ? what : 'hover'
    }
    for (const x of d.querySelectorAll('*')) x.dataset.force = what
  }
  async act(s) {
    const TAB = { overview: ['Status', '1'], needsYou: ['Asks', '2'], findings: ['Finds', '3'], prs: ['PRs', '4'] }
    if (s.tab) {
      if (this.look === 'omp') this.stage.key(TAB[s.tab][1])
      else if (this.look === 'codex') this.host.stage.dispatch([{ type: 'show-tab', tab: s.tab }])
      else {
        const [n] = TAB[s.tab]
        const all = [...this.root.querySelectorAll('*')].filter(
            x =>
              x.getClientRects().length &&
              (this.look === 'herdr'
                ? x.__ev?.click && norm(x.textContent).startsWith(n) && norm(x.textContent).length < 24
                : new RegExp('^' + n + '\\s*\\d*$').test(norm(x.textContent))),
          ),
          d = this.look === 'herdr' ? all[0] : all.at(-1)
        if (d) this.click(d)
        else this.missed.push(n)
      }
      return this.run(900, 50)
    }
    if (s.wait) return this.run(s.wait, s.step ?? 50)
    if (s.session) {
      const next = s.session(this.host.session ?? this.host.demo())
      this.host.session = next
      if (this.look === 'herdr') this.host.fileChanged?.()
      else if (this.look === 'codex') this.host.setSession(next)
      else if (this.look === 'omp') this.stage.setSession(next)
      else this.stage.setDemo(next)
      return this.run(s.for ?? 700, 50)
    }
    if (this.look === 'omp') {
      if (s.type) for (const ch of s.type) this.stage.key(ch === ' ' ? 'space' : ch, ch)
      else if (s.omp) for (const k of [].concat(s.omp)) this.stage.key(k, k)
      else if (s.click || s.hover || s.hold) this.missed.push('omp takes keys only')
      return this.run(100, 50)
    }
    if (s.type) {
      const f = this.root.querySelector('textarea,input')
      if (!f) {
        this.missed.push('field')
        return
      }
      f.value = s.type
      f.dispatchEvent(new f.ownerDocument.defaultView.Event('input', { bubbles: true }))
      return this.run(400, 50)
    }
    const label = s.click ?? s.hover ?? s.hold,
      d = this.find(label)
    if (!d) {
      this.missed.push(String(label))
      return
    }
    if (s.click) {
      this.click(d)
      return this.run(s.for ?? 900, s.step ?? 50)
    }
    this.within = d.closest('[data-client]')
    for (const t of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove'])
      this.fire(d, t)
    if (s.hold) {
      this.fire(d, 'pointerdown', { buttons: 1 })
      this.fire(d, 'mousedown', { buttons: 1 })
    }
    this.force(d, s.hold ? 'hover active' : 'hover')
    return this.run(400, 50)
  }
  click(d) {
    this.within = d.closest('[data-client]')
    if (this.within) this.fire(d, 'pointerenter')
    for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) this.fire(d, t)
  }

  fit() {
    if (this.closed) return
    const look = this.look
    const R = this.look === 'codex' ? { top: 0, height: 1 } : this.el.getBoundingClientRect(),
      z = this.look === 'codex' ? 1 : R.width / this.width || 1
    let bottom = 60,
      top = 0
    if (look === 'codex')
      for (const d of [this.stage.doc.scrollingElement, ...this.root.querySelectorAll('*')])
        if (d?.scrollTop) d.scrollTop = 0
    for (const d of this.root.querySelectorAll('*')) {
      if (d.tagName === 'STYLE' || d.tagName === 'SCRIPT') continue
      const leaf =
        (!d.children.length && (d.textContent.trim() || d.tagName === 'IMG' || d.tagName === 'TEXTAREA')) ||
        d.tagName === 'svg' ||
        d.tagName === 'BUTTON'
      if (!leaf) continue
      const r = d.getBoundingClientRect()
      if (r.width) bottom = Math.max(bottom, (r.bottom - R.top) / z)
    }
    if (this.state.crop) {
      const d = [...this.root.querySelectorAll('*')].find(
        x =>
          x.getClientRects().length &&
          norm(x.textContent).startsWith(this.state.crop) &&
          norm(x.textContent).length < this.state.crop.length + 6,
      )
      if (d) top = Math.max(0, (d.getBoundingClientRect().top - R.top) / z - (look === 'omp' ? 0 : 10))
    }
    this.top = top
    this.height = Math.min(1500, bottom + 14)
  }
  close() {
    this.closed = true
    try {
      this.stage?.close()
    } catch {}
    this.host?.style?.remove()
    this.el.remove()
  }
}
