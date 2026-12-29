import { elements } from './claude-code.js'
const flat = k =>
  Array.isArray(k)
    ? k.flatMap(flat)
    : k === null || k === undefined || k === false || k === true
      ? []
      : k.t === 'Fragment'
        ? flat(k.k)
        : [k]
const textOf = k =>
  flat(k)
    .map(x => (typeof x === 'object' ? textOf(x.k) : String(x)))
    .join('')
const TERMINAL = {
  text: '#ffffff',
  inverseText: '#000000',
  inactive: '#999999',
  subtle: '#505050',
  suggestion: '#b1b9f9',
  remember: '#b1b9f9',
  success: '#4eba65',
  error: '#ff6b80',
  warning: '#ffc107',
  merged: '#af87ff',
  autoAccept: '#af87ff',
  planMode: '#48968c',
  claude: '#d77757',
  permission: '#b1b9f9',
  userMessageBackground: '#373737',
  userMessageBackgroundHover: '#464646',
  background: '#4db4d3',
}
const DESKTOP = {
  text: '#f0efec',
  inverseText: '#191919',
  inactive: '#9b9892',
  subtle: '#4a4946',
  suggestion: '#6a9bf2',
  remember: '#8b9cf9',
  success: '#5fb37a',
  error: '#f0777f',
  warning: '#d9a441',
  merged: '#a78bfa',
  autoAccept: '#9a86e8',
  planMode: '#4fa06d',
  claude: '#d97757',
  userMessageBackground: '#2b2a28',
}
const TERMINAL_LIGHT = {
  ...TERMINAL,
  text: '#000000',
  inverseText: '#ffffff',
  inactive: '#666666',
  subtle: '#afafaf',
  suggestion: '#5769f7',
  remember: '#0000ff',
  success: '#2c7a39',
  error: '#ab2b3f',
  warning: '#966c1e',
  merged: '#8700ff',
  autoAccept: '#8700ff',
  planMode: '#006666',
  permission: '#5769f7',
  userMessageBackground: '#f0f0f0',
  userMessageBackgroundHover: '#e4e4e4',
}
const DESKTOP_LIGHT = {
  text: '#1a1a18',
  inverseText: '#ffffff',
  inactive: '#73726c',
  subtle: '#d1cfc7',
  suggestion: '#2a6fdb',
  remember: '#4d5bd1',
  success: '#26794a',
  error: '#b53340',
  warning: '#9a6500',
  merged: '#7a4fd6',
  autoAccept: '#6a4fd0',
  planMode: '#26794a',
  claude: '#c6613f',
  userMessageBackground: '#f0eee6',
}
export function makePaneDom(look, host, clients) {
  const baseTheme =
    look === 'desktop' ? (host.isLight ? DESKTOP_LIGHT : DESKTOP) : host.isLight ? TERMINAL_LIGHT : TERMINAL
  const THEME = host.paintRoles ? { ...baseTheme, ...host.paintRoles.pane } : baseTheme
  const isDesktop = look === 'desktop',
    CELL = isDesktop ? 8.8 : (host.cell ?? 7.83),
    LINE = isDesktop ? 20 : (host.line ?? 17)
  const color = c => (c === undefined || c === null ? undefined : (THEME[c] ?? c))
  const X = n => (typeof n === 'number' ? n * CELL + 'px' : n)
  const Y = (n, inClient) => (typeof n === 'number' ? n * LINE * (isDesktop && !inClient ? 0.5 : 1) + 'px' : n)
  const H = n => (typeof n === 'number' ? n * LINE + 'px' : n)
  const running = new Map()
  let seen = new Set()
  const doc = () => host.root.ownerDocument
  function textStyle(d, p) {
    const s = d.style
    if (p.color) s.color = color(p.color)
    if (p.backgroundColor) s.background = color(p.backgroundColor)
    if (p.dimColor) isDesktop ? (s.opacity = '0.6') : (s.color = p.color ? color(p.color) : THEME.inactive)
    if (p.bold || p.weight === 'semibold' || p.weight === 'bold') s.fontWeight = '600'
    if (p.italic) s.fontStyle = 'italic'
    if (p.underline) s.textDecoration = 'underline'
    if (p.strikethrough) s.textDecoration = 'line-through'
    if (p.inverse) {
      s.background = p.color ? color(p.color) : color('text')
      s.color = color('inverseText')
    }
    if (!isDesktop && p.wrap && p.wrap !== 'wrap') {
      s.whiteSpace = 'pre'
      s.overflow = 'hidden'
      s.textOverflow = 'ellipsis'
    }
  }
  function box(p, inClient) {
    const d = doc().createElement('div'),
      s = d.style
    s.display = p.display === 'none' ? 'none' : 'flex'
    s.flexDirection = p.flexDirection ?? 'row'
    for (const k of ['flexGrow', 'flexShrink', 'flexWrap', 'alignItems', 'alignSelf', 'justifyContent', 'position'])
      if (p[k] !== undefined) s[k] = String(p[k])
    for (const k of ['width', 'minWidth']) if (p[k] !== undefined) s[k] = X(p[k])
    for (const k of ['height', 'minHeight']) if (p[k] !== undefined) s[k] = H(p[k])
    const gapX = p.columnGap ?? p.gap,
      gapY = p.rowGap ?? p.gap
    if (gapX) s.columnGap = X(gapX)
    if (gapY) s.rowGap = Y(gapY, inClient)
    if (p.borderStyle) {
      d.style.border = (isDesktop ? '1px solid ' : '1px solid ') + (color(p.borderColor) ?? 'currentColor')
      if (isDesktop) {
        s.borderRadius = '7px'
        s.padding = '8px 16.6px'
      } else {
        s.borderRadius = '4px'
        s.padding = LINE / 2 - 1 + 'px ' + (CELL - 1) + 'px'
      }
    }
    const side = (a, b) => p[a] ?? p[b]
    const pads = [
      ['paddingTop', side('paddingTop', 'paddingY') ?? p.padding, Y],
      ['paddingBottom', side('paddingBottom', 'paddingY') ?? p.padding, Y],
      ['paddingLeft', side('paddingLeft', 'paddingX') ?? p.padding, X],
      ['paddingRight', side('paddingRight', 'paddingX') ?? p.padding, X],
      ['marginTop', side('marginTop', 'marginY') ?? p.margin, Y],
      ['marginBottom', side('marginBottom', 'marginY') ?? p.margin, Y],
      ['marginLeft', side('marginLeft', 'marginX') ?? p.margin, X],
      ['marginRight', side('marginRight', 'marginX') ?? p.margin, X],
    ]
    for (const [k, v, u] of pads) if (v !== undefined) s[k] = u(v, inClient)
    for (const k of ['left', 'right']) if (p[k] !== undefined) s[k] = X(p[k])
    for (const k of ['top', 'bottom']) if (p[k] !== undefined) s[k] = H(p[k])
    if (p.backgroundColor) s.background = color(p.backgroundColor)
    if (p.overflow || p.overflowY) s.overflow = p.overflow ?? 'hidden'
    if (p.hover?.backgroundColor) {
      d.dataset.hover = '1'
      s.setProperty('--hover', color(p.hover.backgroundColor))
    }
    return d
  }
  // Text beside other text on a line runs on; a Text that is a Box's child is a flex item of its own.
  function draw(node, inClient, inText) {
    if (typeof node !== 'object') {
      if (inText) return doc().createTextNode(String(node))
      const s = doc().createElement('span')
      s.textContent = String(node)
      return s
    }
    const p = node.p ?? {},
      kids = flat(node.k)
    if (node.t === 'Text') {
      const d = doc().createElement('span')
      textStyle(d, p)
      if (!inText) d.dataset.t = '1'
      for (const k of kids) d.append(draw(k, inClient, true))
      return d
    }
    if (node.t === 'Box') {
      const d = box(p, inClient)
      if (p.key !== undefined) d.dataset.id = p.key
      if (isDesktop && (p.flexDirection ?? 'row') === 'row' && !p.alignItems) d.dataset.row = '1'
      for (const k of kids) {
        const c = draw(k, inClient, false)
        if (d.dataset.row && typeof k === 'object' && k.t !== 'Box' && k.t !== 'Client') c.style.alignSelf = 'center'
        d.append(c)
      }
      return d
    }
    if (node.t === 'Button') {
      const d = doc().createElement('button')
      d.type = 'button'
      const label = p.label ?? textOf(node.k)
      d.dataset.id = p.key ?? label
      d.setAttribute('aria-label', label)
      if (isDesktop) {
        d.className = 'native' + (p.variant === 'primary' ? ' primary' : '') + (p.plain ? ' plain' : '')
        d.textContent = label
        if (p.dimColor) d.style.opacity = '.7'
      } else {
        d.className = 'cell'
        const parts = kids.length && !(kids.length === 1 && typeof kids[0] !== 'object') ? kids : null
        if (p.plain || parts) {
          if (p.hotkey && !parts) {
            const k = doc().createElement('span')
            k.style.color = THEME.suggestion
            k.textContent = p.hotkey + ': '
            d.append(k)
          }
          if (parts) for (const k of parts) d.append(draw(k, inClient, true))
          else d.append(label)
        } else {
          d.textContent = '[ ' + label + ' ]'
          if (p.variant === 'primary') d.style.color = THEME.suggestion
        }
        if (p.dimColor) d.style.color = THEME.inactive
      }
      d.addEventListener('click', e => {
        e.stopPropagation()
        host.pressed(p, label)
      })
      return d
    }
    if (node.t === 'Link') {
      const d = doc().createElement('span')
      d.style.textDecoration = 'underline'
      if (kids.length) for (const k of kids) d.append(draw(k, inClient, true))
      else d.textContent = p.label ?? p.href
      return d
    }
    if (node.t === 'Markdown') {
      const d = doc().createElement('span')
      d.dataset.t = '1'
      for (const [i, part] of String(p.text)
        .split(/(\*\*[^*]+\*\*|`[^`]+`)/)
        .entries()) {
        if (!part) continue
        const s = doc().createElement('span')
        if (i % 2) {
          if (part[0] === '*') {
            s.style.fontWeight = '600'
            s.textContent = part.slice(2, -2)
          } else {
            s.style.fontFamily = 'Menlo,monospace'
            s.style.fontSize = '.9em'
            s.textContent = part.slice(1, -1)
          }
        } else s.textContent = part
        d.append(s)
      }
      if (p.dimColor) d.style.color = color('inactive')
      return d
    }
    if (node.t === 'Svg') {
      const d = doc().createElement('img')
      d.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(p.source)
      d.alt = p.alt ?? ''
      if (p.width) d.style.width = p.width + 'px'
      if (p.height) d.style.height = p.height + 'px'
      d.style.flexShrink = '0'
      return d
    }
    if (node.t === 'Input') {
      const old = running.get('input:' + p.key)
      if (old) {
        old.__p = p
        return old
      }
      const d = doc().createElement('textarea')
      d.__p = p
      d.value = p.value ?? ''
      d.placeholder = p.placeholder ?? ''
      d.rows = p.rows ?? 1
      d.className = isDesktop ? 'field native-field' : 'field'
      d.addEventListener('input', () => d.__p.onInput?.(d.value))
      d.addEventListener('keydown', e => {
        e.stopPropagation()
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault()
          d.__p.onSubmit?.(d.value, { surface: look })
        }
      })
      running.set('input:' + p.key, d)
      return d
    }
    if (node.t === 'Client') return client(p)
    return doc().createElement('span')
  }
  function client(p) {
    let c = running.get(p.key)
    seen.add(p.key)
    if (!c) {
      const d = doc().createElement('div')
      d.dataset.id = p.key
      d.dataset.client = '1'
      c = { d, state: undefined, posts: [] }
      c.surface = {
        elements,
        get state() {
          return c.state
        },
        setState(n) {
          c.state = n
          d.toggleAttribute('data-clickable', Boolean(n?.hover))
          paint()
        },
        get columns() {
          return d.clientWidth / CELL
        },
        get rows() {
          return Math.max(1, Math.floor(d.clientHeight / LINE))
        },
        beneath: [],
        isWindowFocused: true,
        isMotionReduced: false,
        every: (ms, f) => {
          let t
          const again = () => {
            t = host.after(ms, () => {
              if (!running.has(p.key)) return
              f()
              again()
            })
          }
          again()
          return () => t.cancel()
        },
        onPointer: f => {
          c.pointer = f
          return () => {}
        },
        onKey: () => () => {},
        post: data => {
          const j = JSON.stringify(data)
          if (data.isRunning) {
            if (c.ran) return
            c.ran = true
          }
          host.after(0, () => host.posted(p.key, JSON.parse(j)))
        },
      }
      const paint = (c.paint = () => {
        const f = clients[c.p.module]
        if (!f) {
          d.textContent = c.p.module
          return
        }
        const t = f(c.p.props, c.surface)
        d.replaceChildren(draw(t, true, false))
      })
      const at = (e, type) => {
        const r = d.getBoundingClientRect(),
          z = r.width / (d.offsetWidth || 1) || 1
        c.pointer?.({
          type,
          x: (e.clientX - r.left) / z / CELL,
          y: Math.floor((e.clientY - r.top) / z / LINE),
          button: ['left', 'middle', 'right'][e.button] ?? 'left',
          ...(e.altKey ? { alt: true } : {}),
        })
      }
      for (const [ev, type] of [
        ['pointerdown', 'down'],
        ['pointerup', 'up'],
        ['pointermove', 'move'],
        ['pointerenter', 'enter'],
        ['pointerleave', 'leave'],
      ])
        d.addEventListener(ev, e => at(e, type))
      c.poke = (type, x, y) => c.pointer?.({ type, x, y, button: 'left' })
      running.set(p.key, c)
    }
    c.p = p
    const s = c.d.style
    s.width = p.width !== undefined ? X(p.width) : p.props?.columns ? '' : '100%'
    s.height = p.height !== undefined ? H(p.height) : ''
    if (p.flexGrow) s.flexGrow = p.flexGrow
    host.later.push(() => c.paint())
    return c.d
  }
  return {
    draw(tree) {
      seen = new Set()
      const dom = draw(tree, false, false)
      for (const k of [...running.keys()]) if (!k.startsWith('input:') && !seen.has(k)) running.delete(k)
      return dom
    },
    running,
    CELL,
    LINE,
  }
}
