let uid = 0
export class Clock {
  constructor(at) {
    this.at = at
    this.due = []
    this.n = 0
  }
  now() {
    return this.at
  }
  after(ms, f) {
    const t = { at: this.at + Math.max(0, ms), f, n: this.n++ }
    this.due.push(t)
    return {
      cancel: () => {
        this.due = this.due.filter(x => x !== t)
      },
    }
  }
  to(at) {
    for (let i = 0; i < 500; i++) {
      let next = null
      for (const t of this.due)
        if (t.at <= at && (!next || t.at < next.at || (t.at === next.at && t.n < next.n))) next = t
      if (!next) break
      this.due.splice(this.due.indexOf(next), 1)
      this.at = Math.max(this.at, next.at)
      next.f()
    }
    this.at = Math.max(this.at, at)
  }
}
export const known = new Map()

export const defaults = new Map()
function tuneWith(values, probe) {
  const useDefaults = !Object.keys(values).length
  return (key, value) => {
    if (useDefaults) known.set(key, value)
    if (probe) return values[key] ?? value
    defaults.set(key, value)
    return values[key] ?? value
  }
}
export function load(name, { probe = false, values = {}, theme, session, clock, extra = {} } = {}) {
  const host = { uid: ++uid, errors: [], theme, session, style: document.createElement('style'), ...extra }
  document.head.append(host.style)
  const tune = tuneWith(values, probe)
  class Now extends Date {
    constructor(...a) {
      a.length ? super(...a) : super(clock.now())
    }
    static now() {
      return clock.now()
    }
  }
  const timers = new Map()
  let n = 0
  const win = new Proxy(window, {
    get(t, k) {
      if (k in host.win) return host.win[k]
      const v = t[k]
      return typeof v === 'function' && !/^[A-Z]/.test(String(k)) ? v.bind(t) : v
    },
    set(t, k, v) {
      host.win[k] = v
      return true
    },
  })
  host.win = {}
  globalThis.LOOKS[name](
    tune,
    host,
    clock,
    win,
    Now,
    (f, ms) => {
      timers.set(++n, clock.after(ms ?? 0, f))
      return n
    },
    id => {
      timers.get(id)?.cancel()
      timers.delete(id)
    },
  )
  return host
}

const HOST_COLORS = {
  dark: {
    '--color-background-primary': 'rgb(24 24 24)',
    '--color-text-primary': 'rgb(255 255 255)',
    '--color-text-secondary': 'rgb(255 255 255 / 65%)',
  },
  light: {
    '--color-background-primary': 'rgb(255 255 255)',
    '--color-text-primary': 'rgb(26 28 31)',
    '--color-text-secondary': 'rgb(26 28 31 / 49.4%)',
  },
}

export function openCodex(root, { probe = false, values = {}, session, clock, mode = 'dark', patch, manualTime } = {}) {
  const host = { errors: [], session, hostContext: { theme: mode, styles: { variables: HOST_COLORS[mode] } } }
  const tune = tuneWith(values, probe)
  globalThis.LOOKS.codexcss(tune, host)
  const frame = document.createElement('iframe')
  frame.title = 'Codex preview'
  frame.style.cssText = 'border:0;width:100%;height:100%;display:block'
  const stage = {
    host,
    frame() {},
    draws: 0,
    closed: false,
    close() {
      stage.closed = true
      frame.remove()
      stage.stop?.()
    },
    get ready() {
      return Boolean(host.stage?.state.view)
    },
  }
  stage.started = new Promise(done => {
    const timeout = setTimeout(() => {
      host.errors.push('Codex timed out.')
      stage.close()
    }, 8000)
    stage.stop = () => {
      clearTimeout(timeout)
      done()
    }
    frame.addEventListener('load', async () => {
      const win = frame.contentWindow
      if (stage.closed || !win || win.__started) return
      win.__started = true
      win.addEventListener('error', e => host.errors.push(String(e.error?.stack ?? e.message)))
      win.__inboxPage = 'p'
      host.parent = {
        postMessage: m => {
          if (m.id == null || !m.method) return
          Promise.resolve()
            .then(() => host.serve(m))
            .then(
              result => ({ result }),
              error => ({ error: { message: String(error?.stack ?? error) } }),
            )
            .then(r => {
              if (r.error) host.errors.push(r.error.message)
              if (!stage.closed && frame.contentWindow)
                win.dispatchEvent(new win.MessageEvent('message', { data: { jsonrpc: '2.0', id: m.id, ...r } }))
            })
        },
      }
      const timers = new Map()
      let n = 0
      const Now = win.eval(
        '(clock => class extends Date { constructor(...a) { a.length ? super(...a) : super(clock.now()) } static now() { return clock.now() } })',
      )(clock)
      const start = win.eval('(' + globalThis.LOOKS.codex.toString() + ')')
      host.raf = f =>
        clock.after(16, () => {
          if (!stage.closed) f(clock.now() - host.t0)
        })
      host.t0 = clock.now()
      host.perf = { now: () => clock.now() - host.t0 }
      const schedule = (f, ms, ...args) => {
        const id = ++n
        timers.set(
          id,
          clock.after(ms ?? 0, () => {
            timers.delete(id)
            if (!stage.closed) f(...args)
          }),
        )
        return Object.assign(new win.Number(id), { unref() {} })
      }
      const cancel = id => {
        timers.get(Number(id))?.cancel()
        timers.delete(Number(id))
      }
      if (manualTime) {
        win.setTimeout = (f, ms, ...args) => Number(schedule(f, ms, ...args))
        win.clearTimeout = cancel
      }
      try {
        start(tune, host, clock, win, Now, schedule, cancel)
      } catch (e) {
        host.errors.push(String(e.stack))
      }
      if (patch && host.demo) host.session = patch(host.demo())
      const wait = () => {
        if (stage.closed || host.errors.length) return stage.stop()
        if (!host.stage?.state.view) return setTimeout(wait, 10)
        stage.doc = win.document
        stage.stop()
      }
      wait()
    })
    frame.srcdoc = host.html
      .replace('/*TAB_SCRIPT*/', '')
      .replace(
        '</head>',
        `<style>
        * { cursor:default !important }
        :any-link, :any-link * { cursor:pointer !important }
      </style></head>`,
      )
      .replace(/:hover\b/g, ':is(:hover,[data-force~=hover])')
      .replace(/:active\b/g, ':is(:active,[data-force~=active])')
    root.replaceChildren(frame)
  })
  return stage
}
