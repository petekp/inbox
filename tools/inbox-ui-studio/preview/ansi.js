const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
export function ansiHtml(line) {
  let s = {},
    out = ''
  for (const part of line.split(/(\x1b\[[0-9;]*m)/)) {
    const m = /^\x1b\[([0-9;]*)m$/.exec(part)
    if (!m) {
      if (part) {
        const css = []
        const fg = s.inv ? (s.bg ?? 'var(--term-bg)') : s.fg,
          bg = s.inv ? (s.fg ?? 'var(--term-fg)') : s.bg
        if (fg) css.push('color:' + fg)
        if (bg) css.push('background:' + bg)
        if (s.b) css.push('font-weight:600')
        if (s.d) css.push('opacity:.6')
        if (s.u) css.push('text-decoration:underline')
        if (s.i) css.push('font-style:italic')
        out += '<span style="' + css.join(';') + '">' + esc(part) + '</span>'
      }
      continue
    }
    const n = m[1].split(';').map(Number)
    for (let i = 0; i < n.length; i++) {
      const c = n[i]
      if (c === 0) s = {}
      else if (c === 1) s.b = 1
      else if (c === 2) s.d = 1
      else if (c === 3) s.i = 1
      else if (c === 4) s.u = 1
      else if (c === 7) s.inv = 1
      else if (c === 22) {
        s.b = 0
        s.d = 0
      } else if (c === 23) s.i = 0
      else if (c === 24) s.u = 0
      else if (c === 27) s.inv = 0
      else if (c === 39) s.fg = undefined
      else if (c === 49) s.bg = undefined
      else if ((c === 38 || c === 48) && n[i + 1] === 2) {
        s[c === 38 ? 'fg' : 'bg'] = 'rgb(' + n.slice(i + 2, i + 5).join(',') + ')'
        i += 4
      }
    }
  }
  return out
}
