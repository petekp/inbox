const px = v => (typeof v === 'number' ? v + 'px' : v)
const missing = (__host.missing ??= new Set())

const S = {}
const one = (name, ...props) => {
  S[name] = (s, v) => {
    for (const p of props) s[p] = px(v)
  }
}
const fix = (name, props) => {
  S[name] = s => {
    Object.assign(s, props)
  }
}
one('p', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft')
one('px', 'paddingLeft', 'paddingRight')
one('py', 'paddingTop', 'paddingBottom')
one('pt', 'paddingTop')
one('pr', 'paddingRight')
one('pb', 'paddingBottom')
one('pl', 'paddingLeft')
one('m', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft')
one('mx', 'marginLeft', 'marginRight')
one('my', 'marginTop', 'marginBottom')
one('mt', 'marginTop')
one('mr', 'marginRight')
one('mb', 'marginBottom')
one('ml', 'marginLeft')
for (const k of ['w', 'h']) {
  const P = k === 'w' ? 'width' : 'height',
    C = k === 'w' ? 'Width' : 'Height'
  one(k, P)
  one('min_' + k, 'min' + C)
  one('max_' + k, 'max' + C)
  fix(k + '_full', { [P]: '100%' })
  fix('max_' + k + '_full', { ['max' + C]: '100%' })
  fix('min_' + k + '_full', { ['min' + C]: '100%' })
}
one('size', 'width', 'height')
fix('size_full', { width: '100%', height: '100%' })
one('gap', 'rowGap', 'columnGap')
one('gap_x', 'columnGap')
one('gap_y', 'rowGap')
for (const k of ['top', 'left', 'right', 'bottom']) one(k, k)
one('inset', 'top', 'right', 'bottom', 'left')
fix('inset_0', { top: '0px', right: '0px', bottom: '0px', left: '0px' })
for (const k of ['top', 'left', 'right', 'bottom']) fix(k + '_0', { [k]: '0px' })
fix('absolute', { position: 'absolute' })
fix('relative', { position: 'relative' })
fix('flex', { display: 'flex' })
fix('flex_row', { display: 'flex', flexDirection: 'row' })
fix('flex_col', { display: 'flex', flexDirection: 'column' })
fix('flex_1', { flexGrow: '1', flexShrink: '1', flexBasis: '0%' })
fix('flex_none', { flexGrow: '0', flexShrink: '0' })
fix('flex_auto', { flexGrow: '1', flexShrink: '1', flexBasis: 'auto' })
S.flex_grow = (s, v) => {
  s.flexGrow = String(v ?? 1)
}
S.flex_shrink = (s, v) => {
  s.flexShrink = String(v ?? 1)
}
fix('flex_grow_0', { flexGrow: '0' })
fix('flex_shrink_0', { flexShrink: '0' })
fix('flex_shrink_1', { flexShrink: '1' })
one('flex_basis', 'flexBasis')
fix('flex_wrap', { flexWrap: 'wrap' })
fix('flex_nowrap', { flexWrap: 'nowrap' })
for (const [k, v] of [
  ['start', 'flex-start'],
  ['end', 'flex-end'],
  ['center', 'center'],
  ['baseline', 'baseline'],
  ['stretch', 'stretch'],
]) {
  fix('items_' + k, { alignItems: v })
  fix('self_' + k, { alignSelf: v })
}
for (const [k, v] of [
  ['start', 'flex-start'],
  ['end', 'flex-end'],
  ['center', 'center'],
  ['between', 'space-between'],
  ['around', 'space-around'],
])
  fix('justify_' + k, { justifyContent: v })
S.bg = (s, v) => {
  s.background = v
}
S.text_color = (s, v) => {
  s.color = v
}
S.border_color = (s, v) => {
  s.borderColor = v
}
one('rounded', 'borderRadius')
S.border = (s, v) => {
  s.borderWidth = px(v)
  s.borderStyle = 'solid'
}
for (const n of [0, 1, 2, 4]) fix('border_' + n, { borderWidth: n + 'px', borderStyle: 'solid' })
for (const [k, side] of [
  ['t', 'Top'],
  ['b', 'Bottom'],
  ['l', 'Left'],
  ['r', 'Right'],
])
  fix('border_' + k + '_1', { ['border' + side + 'Width']: '1px', ['border' + side + 'Style']: 'solid' })
for (const [k, side] of [
  ['t', 'Top'],
  ['b', 'Bottom'],
  ['l', 'Left'],
  ['r', 'Right'],
])
  S['border_' + k] = (s, v) => {
    s['border' + side + 'Width'] = px(v ?? 1)
    s['border' + side + 'Style'] = 'solid'
  }
S.opacity = (s, v) => {
  s.opacity = String(v)
}
S.text_size = (s, v) => {
  s.fontSize = px(v)
}
S.line_height = (s, v) => {
  s.lineHeight = String(v)
}
S.font_family = (s, v) => {
  s.fontFamily = JSON.stringify(v) + ', monospace'
}
fix('font_semibold', { fontWeight: '500' })
fix('font_normal', { fontWeight: '400' })
fix('font_medium', { fontWeight: '500' })
fix('font_bold', { fontWeight: '700' })
S.border_dashed = s => {
  s.borderStyle = 'dashed'
  for (const side of ['Top', 'Right', 'Bottom', 'Left']) s['border' + side + 'Width'] ||= '0px'
}
fix('italic', { fontStyle: 'italic' })
fix('underline', { textDecoration: 'underline' })
fix('line_through', { textDecoration: 'line-through' })
fix('text_center', { textAlign: 'center' })
fix('text_right', { textAlign: 'right' })
fix('text_left', { textAlign: 'left' })
fix('whitespace_normal', { whiteSpace: 'pre-wrap' })
fix('whitespace_nowrap', { whiteSpace: 'pre' })
fix('truncate', { overflow: 'hidden', whiteSpace: 'pre', textOverflow: 'ellipsis' })
fix('text_ellipsis', { textOverflow: 'ellipsis' })
fix('overflow_hidden', { overflow: 'hidden' })
fix('overflow_y_scroll', { overflowY: 'auto', overflowX: 'hidden' })
fix('overflow_y_hidden', { overflowY: 'hidden' })
fix('overflow_x_hidden', { overflowX: 'hidden' })
for (const k of ['default', 'pointer', 'text']) fix('cursor_' + k, {})

const H = {
  on_click: 'click',
  on_key_down: 'keydown',
  on_scroll_wheel: 'wheel',
  on_mouse_move: 'mousemove',
  on_window_mouse_move: 'winmove',
  on_mouse_down_out: 'downout',
  on_size_change: 'size',
}

export class El {
  constructor(tag, base) {
    this.tag = tag
    this.s = base
    this.kids = []
    this.ev = {}
    this.used = false
    this.off = false
    this.key = this.label = this.hov = this.act = this.mo = this.scrollHandle = this.focusHandle = undefined
  }
  child(k) {
    if (k !== null && k !== undefined && k !== false) this.kids.push(k)
    return this
  }
  children(ks) {
    for (const k of ks) this.child(k)
    return this
  }
  when(c, f) {
    return c ? f(this) : this
  }
  map(f) {
    return f(this)
  }
  id(v) {
    this.key = String(v)
    return this
  }
  hover(f) {
    this.hov = f(new El('div', {})).s
    return this
  }
  active(f) {
    this.act = f(new El('div', {})).s
    return this
  }
  focus(f) {
    return this
  }
  disabled(v) {
    this.off = Boolean(v)
    return this
  }
  accessibility_label(v) {
    this.label = String(v)
    return this
  }
  accessibility_role(v) {
    return this
  }
  spring(prop, policy) {
    ;(this.mo ??= {})[prop] = { is: 'spring', ...policy }
    return this
  }
  transition(prop, policy) {
    ;(this.mo ??= {})[prop] = { is: 'ease', ...(typeof policy === 'number' ? { duration: policy } : policy) }
    return this
  }
  loop() {
    return this
  }
  track_scroll(h) {
    this.scrollHandle = h
    return this
  }
  track_focus(h) {
    this.focusHandle = h
    return this
  }
  on_mouse_down(button, f) {
    this.ev.mousedown = f
    return this
  }
}
for (const [k, f] of Object.entries(S))
  El.prototype[k] = function (v) {
    f(this.s, v)
    return this
  }
for (const [k, n] of Object.entries(H))
  El.prototype[k] = function (f) {
    this.ev[n] = f
    return this
  }
Object.setPrototypeOf(
  El.prototype,
  new Proxy(
    {},
    {
      get(_, key) {
        if (typeof key !== 'string' || key === 'then' || key === 'toJSON') return undefined
        return function () {
          missing.add(key)
          return this
        }
      },
    },
  ),
)
const flex = dir => new El('div', { display: 'flex', flexDirection: dir })

class ScrollHandleDom {
  offset() {
    return { x: 0, y: this.dom?.scrollTop ?? 0 }
  }
  viewport_size() {
    return { width: this.dom?.clientWidth ?? 0, height: this.dom?.clientHeight ?? 0 }
  }
  content_size() {
    return { width: this.dom?.scrollWidth ?? 0, height: this.dom?.scrollHeight ?? 0 }
  }
  scroll_to_item(i) {
    this.stage?.scrolls.push(() => {
      const d = this.dom,
        k = d?.children[i]
      if (!k) return
      const top = k.offsetTop,
        end = top + k.offsetHeight
      if (top < d.scrollTop) d.scrollTop = top
      else if (end > d.scrollTop + d.clientHeight) d.scrollTop = end - d.clientHeight
    })
  }
  release() {
    return true
  }
}

class Field {
  constructor(o) {
    this.text = o?.value ?? ''
    this.hint = o?.placeholder ?? ''
    this.on_ = {}
    this.most = 6
  }
  static new(o) {
    return new Field(o)
  }
  value() {
    return this.text
  }
  set_value(t) {
    this.text = t
    if (this.dom) this.dom.value = t
  }
  set_selected_range() {}
  set_auto_grow(a, b) {
    this.most = b
  }
  on(name, f) {
    this.on_[name] = f
    return {
      cancel() {},
      release() {
        return true
      },
    }
  }
  focus() {
    this.wants = true
    this.dom?.focus({ preventScroll: true })
  }
  release() {
    return true
  }
  box(doc, stage) {
    const d = doc.createElement('textarea')
    this.dom = d
    d.value = this.text
    d.placeholder = this.hint
    d.rows = 1
    d.style.cssText =
      'all:unset;display:block;box-sizing:border-box;width:100%;white-space:pre-wrap;overflow-wrap:anywhere;field-sizing:content;max-height:' +
      this.most +
      'lh'
    d.addEventListener('input', () => {
      this.text = d.value
      this.on_.change?.({}, stage.cx())
    })
    d.addEventListener('focus', () => this.on_.focus?.({}, stage.cx()))
    d.addEventListener('blur', () => this.on_.blur?.({}, stage.cx()))
    d.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        this.on_.submit?.({ shift: false }, stage.cx(e))
      } else if (e.key !== 'Escape') e.stopPropagation()
    })
    if (this.wants) Promise.resolve().then(() => d.focus({ preventScroll: true }))
    return d
  }
}

export class View {
  constructor(props) {
    this.props = props
  }
}
export function image(path) {
  if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(path))
    throw Error('The preview needs an embedded picture.')
  return new El('div', { background: 'center / contain no-repeat url("' + path + '")' })
}

export const div = () => new El('div', {})
export const h_flex = () => flex('row')
export const v_flex = () => flex('column')
export const Textarea = {
  new: state => {
    const e = new El('field', {})
    e.state = state
    e.key = 'field'
    return e
  },
}
export const TextareaState = Field
export const Scrollbar = {
  vertical: () => {
    const e = new El('div', {})
    e.s.pointerEvents = 'none'
    return e
  },
}
export const ScrollHandle = { new: () => new ScrollHandleDom() }
const pathOf = stroke => {
  const at = []
  const b = {
    move_to: (x, y) => (at.push(['M', x, y]), b),
    line_to: (x, y) => (at.push(['L', x, y]), b),
    curve_to: (x, y, cx, cy) => (at.push(['Q', cx, cy, x, y]), b),
    close: () => (at.push(['Z']), b),
    add_polygon: (ps, isClosed) => (
      ps.forEach((p, i) => at.push([i ? 'L' : 'M', ...p])),
      isClosed && at.push(['Z']),
      b
    ),
    build: () => ({
      stroke,
      d: at.map(p => p.map(v => (typeof v === 'string' && v.endsWith('%') ? parseFloat(v) : v)).join(' ')).join(' '),
    }),
  }
  return b
}
export const PathBuilder = { fill: () => pathOf(null), stroke: w => pathOf(w) }
export const Background = {
  linear_gradient: (angle, from, to) =>
    'linear-gradient(' + angle + 'deg,' + (from.color ?? from) + ',' + (to.color ?? to) + ')',
}
window.viewport_size = () => ({ width: __host.root.clientWidth, height: __host.root.clientHeight })
window.paint_path = (path, color) => {
  if (path.stroke === null) {
    const e = div()
    e.s.background = color
    e.s.pointerEvents = 'none'
    return e
  }
  const e = new El('svg', { display: 'block', overflow: 'visible' })
  e.paint = dom => {
    if (dom.__d === path.d + color) return
    dom.__d = path.d + color
    dom.setAttribute('viewBox', '0 0 100 100')
    dom.setAttribute('preserveAspectRatio', 'none')
    dom.innerHTML =
      '<path d="' +
      path.d +
      '" fill="none" stroke="' +
      color +
      '" stroke-width="' +
      path.stroke +
      '" vector-effect="non-scaling-stroke"/>'
  }
  return e
}
