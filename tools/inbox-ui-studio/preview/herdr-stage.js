import { El } from './gpui-dom.js'
let ruleN = 0
const rules = new Map()
const css = (kind, s) => {
  const text = Object.entries(s)
    .map(([k, v]) => k.replace(/[A-Z]/g, c => '-' + c.toLowerCase()) + ':' + v + '!important')
    .join(';')
  const at = kind + text
  if (!rules.has(at)) {
    const c = 'k' + __host.uid + '-' + ++ruleN
    rules.set(at, c)
    const force = kind === 'hover' ? '[data-force~=hover]' : '[data-force~=active]'
    __host.style.sheet.insertRule('.' + c + ':' + kind + '{' + text + '}', __host.style.sheet.cssRules.length)
    __host.style.sheet.insertRule(force + '.' + c + '{' + text + '}', __host.style.sheet.cssRules.length)
  }
  return rules.get(at)
}
const MOTION = ['opacity', 'width', 'height', 'left', 'top']
const num = (s, prop) => {
  const v = s[prop]
  if (v === undefined) return prop === 'opacity' ? 1 : null
  const n = parseFloat(v)
  return String(v).endsWith('%') || Number.isNaN(n) ? null : n
}
const bez = (x1, x2) => t => {
  let lo = 0,
    hi = 1,
    u = t
  for (let i = 0; i < 24; i++) {
    const x = 3 * (1 - u) ** 2 * u * x1 + 3 * (1 - u) * u * u * x2 + u ** 3
    if (x < t) lo = u
    else hi = u
    u = (lo + hi) / 2
  }
  return 3 * (1 - u) * u * u + u ** 3
}
const EASE = { linear: t => t, 'ease-in': bez(0.42, 1), 'ease-out': bez(0, 0.58), 'ease-in-out': bez(0.42, 0.58) }

const mods = e => ({ shift: e.shiftKey, control: e.ctrlKey, alt: e.altKey, platform: e.metaKey, function: false })
const KEYS = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  Escape: 'escape',
  Enter: 'enter',
  Backspace: 'backspace',
  ' ': 'space',
  Tab: 'tab',
}

export class Stage {
  constructor(root, View, props) {
    this.root = root
    this.moving = new Set()
    this.sized = new Set()
    this.dirty = true
    this.draws = 0
    this.scrolls = []
    this.view = new View(props)
    this.view.init?.(props, this.cx())
    this.onmove = e =>
      this.each('winmove', d => d.__ev.winmove({ pressed_button: e.buttons & 1 ? 'left' : null }, this.cx(e)))
    this.ondown = e =>
      this.each('downout', d => {
        if (d.contains(e.target)) return
        const r = d.getBoundingClientRect()
        const z = r.width && d.offsetWidth ? r.width / d.offsetWidth : 1
        d.__ev.downout({ local_position: { x: (e.clientX - r.left) / z, y: (e.clientY - r.top) / z } }, this.cx(e))
      })
    this.root.ownerDocument.addEventListener('mousemove', this.onmove)
    this.root.ownerDocument.addEventListener('mousedown', this.ondown, true)
    this.outs = new Set()
  }
  each(name, f) {
    for (const d of [...this.outs])
      if (d.isConnected && d.__ev[name]) f(d)
      else if (!d.isConnected) this.outs.delete(d)
  }
  close() {
    this.closed = true
    this.root.ownerDocument.removeEventListener('mousemove', this.onmove)
    this.root.ownerDocument.removeEventListener('mousedown', this.ondown, true)
    this.root.replaceChildren()
  }
  cx(e) {
    const stage = this
    return {
      notify(entity) {
        if (entity) {
          entity.dirty = true
        }
        stage.dirty = true
      },
      stop_propagation() {
        e?.stopPropagation()
      },
      propagate() {},
      focus_handle: () => ({
        dom: null,
        focus() {
          this.dom?.focus({ preventScroll: true })
        },
        is_focused() {
          return !!this.dom && this.dom.ownerDocument.activeElement === this.dom
        },
      }),
      spawn: run => {
        const t = { cancel() {} }
        Promise.resolve()
          .then(() => (stage.closed ? undefined : run(stage.cx())))
          .catch(err => __host.errors.push(String(err?.stack ?? err)))
        return t
      },
      sleep: ms => new Promise(ok => __clock.after(ms ?? 0, ok)),
      timer: {
        after: (ms, f) => __clock.after(ms, () => stage.closed || f(stage.cx())),
        every: (ms, f) => {
          let t
          const again = () => {
            t = __clock.after(ms, () => {
              if (stage.closed) return
              f(stage.cx())
              again()
            })
          }
          again()
          return { cancel: () => t.cancel() }
        },
      },
      write_to_clipboard: text => __host.copied?.(text),
      open_url: url => __host.opened?.(url),
      new: (V, props) => new Entity(stage, V, props),
      theme: () => __host.theme,
    }
  }
  frame() {
    if (this.closed) return
    if (this.dirty) {
      this.dirty = false
      this.draws++
      const el = this.view.render(this.cx())
      const dom = this.place(this.top ?? null, el)
      if (dom !== this.top) {
        this.root.replaceChildren(dom)
        this.top = dom
      }
    }
    this.move()
    for (const s of this.scrolls.splice(0)) s()
    this.measure()
  }
  measure() {
    for (const d of [...this.sized]) {
      if (!d.isConnected) {
        this.sized.delete(d)
        continue
      }
      const width = d.offsetWidth,
        height = d.offsetHeight
      const r = d.getClientRects().length ? { width, height } : null
      if (!r || (d.__w === width && d.__h === height)) continue
      d.__w = width
      d.__h = height
      d.__ev.size?.(r, this.cx())
    }
  }
  move() {
    const now = __clock.now()
    for (const d of [...this.moving]) {
      let busy = false
      for (const [prop, m] of Object.entries(d.__mo)) {
        if (m.done) continue
        if (m.policy.is === 'spring') {
          let dt = Math.min(now - m.at, 1000)
          m.at = now
          const w = (2 * Math.PI) / (m.policy.response ?? 300),
            z = m.policy.damping ?? 1
          while (dt > 0) {
            const h = Math.min(dt, 2)
            m.v += (w * w * (m.to - m.x) - 2 * z * w * m.v) * h
            m.x += m.v * h
            dt -= h
          }
          if (Math.abs(m.x - m.to) < (m.policy.epsilon ?? 0.5) && Math.abs(m.v) < 0.01) {
            m.x = m.to
            m.v = 0
            m.done = true
          }
        } else {
          const t = (now - m.start - (m.policy.delay ?? 0)) / Math.max(1, m.policy.duration)
          if (t >= 1) {
            m.x = m.to
            m.done = true
          } else if (t > 0) m.x = m.from + (m.to - m.from) * EASE[m.policy.easing ?? 'ease-in-out'](t)
        }
        d.style[prop] = prop === 'opacity' ? String(m.x) : m.x + 'px'
        if (!m.done) busy = true
      }
      if (!busy || !d.isConnected) this.moving.delete(d)
    }
  }

  place(dom, el) {
    if (el instanceof Entity) return el.draw()
    if (typeof el === 'string' || typeof el === 'number') {
      if (dom?.nodeType === 3 && !dom.__el) {
        if (dom.data !== String(el)) dom.data = String(el)
        return dom
      }
      return this.root.ownerDocument.createTextNode(String(el))
    }
    const doc = this.root.ownerDocument
    const isNew = !dom || dom.nodeType !== 1 || dom.__tag !== el.tag || dom.__key !== el.key || dom.__entity
    if (isNew) {
      dom =
        el.tag === 'svg'
          ? doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
          : el.tag === 'field'
            ? el.state.box(doc, this)
            : doc.createElement('div')
      dom.__tag = el.tag
      dom.__key = el.key
      dom.__ev = {}
      dom.__s = {}
      dom.__mo = {}
      if (el.key !== undefined) dom.dataset.id = el.key
    }
    this.dress(dom, el, isNew)
    if (el.tag === 'div') this.fill(dom, el.kids)
    if (el.tag === 'svg') el.paint(dom)
    return dom
  }
  dress(dom, el, isNew) {
    const s = el.s,
      was = dom.__s,
      motion = el.mo ?? {}
    for (const prop of MOTION) {
      const policy = motion[prop],
        to = policy ? num(s, prop) : null,
        m = dom.__mo[prop]
      if (to === null) {
        if (m) {
          delete dom.__mo[prop]
          delete was[prop]
          dom.style[prop] = ''
        }
        continue
      }
      if (!m) {
        const from = !isNew && prop in was ? num(was, prop) : isNew ? to : prop === 'opacity' ? 1 : to
        dom.__mo[prop] = { x: from, to, from, v: 0, at: __clock.now(), start: __clock.now(), policy, done: from === to }
      } else if (m.to !== to) {
        m.from = m.x
        m.to = to
        m.start = __clock.now()
        m.at = __clock.now()
        if (policy.is !== 'spring' || m.policy.is !== 'spring') m.v = 0
        m.policy = policy
        m.done = false
      }
      const now = dom.__mo[prop]
      if (!now.done) this.moving.add(dom)
      s[prop] = prop === 'opacity' ? String(now.x) : now.x + 'px'
    }
    for (const k in was) if (!(k in s)) dom.style[k] = ''
    for (const k in s) if (was[k] !== s[k] || k in dom.__mo) dom.style[k] = s[k]
    dom.__s = s
    const cls = (el.hov ? css('hover', el.hov) : '') + ' ' + (el.act ? css('active', el.act) : '')
    if (el.tag !== 'svg' && dom.className !== cls) dom.className = cls
    if (el.label !== undefined && dom.getAttribute('aria-label') !== el.label) dom.setAttribute('aria-label', el.label)
    dom.toggleAttribute('data-clickable', Boolean(el.ev.click) && !el.off)
    dom.__off = el.off
    dom.__ev = el.ev
    if (el.ev.size) this.sized.add(dom)
    if (el.ev.winmove || el.ev.downout) this.outs.add(dom)
    this.listen(dom, el.ev)
    if (el.scrollHandle) {
      el.scrollHandle.dom = dom
      el.scrollHandle.stage = this
    }
    if (el.focusHandle) {
      el.focusHandle.dom = dom
      if (isNew) {
        dom.tabIndex = 0
        dom.style.outline = 'none'
      }
    }
  }
  listen(dom, ev) {
    dom.__on ??= new Set()
    for (const name of ['click', 'mousedown', 'keydown', 'wheel', 'mousemove'])
      if (ev[name] && !dom.__on.has(name)) {
        dom.__on.add(name)
        dom.addEventListener(
          name,
          e => {
            const f = dom.__ev[name]
            const disabledInPreview = dom.__off || this.root.contains(dom.closest('[inert]'))
            if (!f || disabledInPreview) return
            const key = KEYS[e.key] ?? e.key?.toLowerCase()
            const event =
              name === 'click'
                ? { click_count: e.detail || 1, modifiers: mods(e) }
                : name === 'keydown'
                  ? {
                      keystroke:
                        (e.metaKey ? 'cmd-' : '') + (e.ctrlKey ? 'ctrl-' : '') + (e.altKey ? 'alt-' : '') + key,
                      key,
                      key_char: e.key.length === 1 ? e.key : undefined,
                      modifiers: mods(e),
                    }
                  : { button: 'left', modifiers: mods(e) }
            if (
              name === 'keydown' &&
              ['left', 'right', 'up', 'down', 'space', 'backspace'].includes(key) &&
              !(e.target.tagName === 'TEXTAREA')
            )
              e.preventDefault()
            f(event, this.cx(e))
          },
          name === 'wheel' ? { passive: true } : undefined,
        )
      }
  }
  fill(dom, kids) {
    const old = [...dom.childNodes],
      byKey = new Map(old.filter(d => d.__key !== undefined).map(d => [d.__key, d])),
      loose = old.filter(d => d.__key === undefined && !d.__entity)
    const next = kids.map(k => {
      if (k instanceof Entity) return k.draw()
      if (k instanceof El && k.key !== undefined) return this.place(byKey.get(k.key) ?? null, k)
      return this.place(loose.shift() ?? null, k)
    })
    let at = dom.firstChild
    for (const d of next) {
      if (d === at) at = at.nextSibling
      else dom.insertBefore(d, at)
    }
    while (at) {
      const gone = at
      at = at.nextSibling
      gone.remove()
    }
  }
}

class Entity {
  constructor(stage, V, props) {
    this.stage = stage
    this.view = new V(props)
    this.view.init?.(props, stage.cx())
    this.dirty = true
    this.dom = null
  }
  set_props(props) {
    this.view.update?.(props)
    this.dirty = true
    this.stage.dirty = true
  }
  release() {
    return true
  }
  draw() {
    if (this.dirty || !this.dom) {
      this.dirty = false
      const el = this.view.render(this.stage.cx())
      const was = this.dom
      if (was) was.__entity = false
      this.dom = this.stage.place(was, el)
      this.dom.__entity = true
      if (was && was !== this.dom && was.parentNode) was.replaceWith(this.dom)
    }
    return this.dom
  }
}
