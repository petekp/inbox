import { $, btn, el } from './workspace.js'

const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value))
const step = Math.SQRT2

export function canvasNavigation(camera, scene, { draw, stop, play, scroll, interrupt, busy }) {
  let scale = 1
  let spaceDown = false,
    usedSpace = false
  const touches = new Map()
  let pinching = false
  const events = new AbortController()
  const { signal } = events
  const scaleLabel = $('#scale')
  const zoomOut = btn('−', () => zoom(scene.zoom / step), { 'aria-label': 'Zoom out', title: 'Zoom out (−)' })
  const percent = btn('100%', () => zoom(1 / scale), { 'aria-label': 'Actual size', title: 'Actual size (100%)' })
  const zoomIn = btn('+', () => zoom(scene.zoom * step), { 'aria-label': 'Zoom in', title: 'Zoom in (+)' })
  const fit = btn('Fit', reset, { title: 'Fit all panels (0)', 'aria-label': 'Fit all panels' })
  const tools = el(
    'div',
    { className: 'canvasZoom', role: 'group', 'aria-label': 'Canvas zoom' },
    zoomOut,
    percent,
    zoomIn,
    fit,
  )

  function minimumZoom() {
    return Math.min(0.75, 1 / scale)
  }
  function sync(natural) {
    scale = natural
    const value = Math.round(100 * scale * scene.zoom) + '%'
    if (scaleLabel.textContent !== value) scaleLabel.textContent = value
    if (percent.textContent !== value) percent.textContent = value
    zoomOut.disabled = scene.zoom <= minimumZoom()
    zoomIn.disabled = scale * scene.zoom >= 4 - 1e-6
    fit.setAttribute('aria-pressed', String(scene.zoom === 1 && !scene.panX && !scene.panY))
  }
  function change(z, x, y) {
    const limit = size => (size * (1 + z)) / 2 - Math.min(60, size / 3)
    const maxX = limit(camera.clientWidth),
      maxY = limit(camera.clientHeight)
    scene.panX = clamp(x, -maxX, maxX)
    scene.panY = clamp(y, -maxY, maxY)
    scene.zoom = z
    sync(scale)
    draw()
  }
  function reset() {
    change(1, 0, 0)
  }
  function zoom(amount, x = 0, y = 0, dx = 0, dy = 0) {
    stop()
    const z = clamp(amount, minimumZoom(), 4 / scale)
    const ratio = z / scene.zoom
    change(z, x + (scene.panX - x) * ratio + dx, y + (scene.panY - y) * ratio + dy)
  }
  function anchor(x, y) {
    const rect = camera.getBoundingClientRect()
    return [x - rect.left - rect.width / 2, y - rect.top - rect.height / 2]
  }
  const pan = (x, y) => {
    stop()
    change(scene.zoom, x, y)
  }
  camera.addEventListener(
    'wheel',
    e => {
      e.preventDefault()
      if (pinching || busy()) return
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? camera.clientHeight : 1
      const x = e.deltaX * unit,
        y = e.deltaY * unit
      if (e.ctrlKey || e.metaKey) {
        zoom(scene.zoom * Math.exp(-y * 0.01), ...anchor(e.clientX, e.clientY))
      } else if (
        e.altKey ||
        (scene.zoom === 1 && !scene.panX && !scene.panY && !e.shiftKey && Math.abs(y) >= Math.abs(x))
      ) {
        scroll(y)
      } else {
        pan(scene.panX - (e.shiftKey && !x ? y : x), scene.panY - (e.shiftKey ? 0 : y))
      }
    },
    { passive: false, signal },
  )

  let gestureScale = 1
  camera.addEventListener(
    'gesturestart',
    e => {
      e.preventDefault()
      gestureScale = scene.zoom
    },
    { signal },
  )
  camera.addEventListener(
    'gesturechange',
    e => {
      e.preventDefault()
      if (pinching || busy() || !Number.isFinite(e.scale)) return
      zoom(gestureScale * e.scale, ...anchor(e.clientX, e.clientY))
    },
    { signal },
  )
  function pair() {
    const [a, b] = touches.values()
    const [x, y] = anchor((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2)
    return { x, y, distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)) }
  }
  camera.addEventListener(
    'pointerdown',
    e => {
      if (e.pointerType !== 'touch') return
      touches.set(e.pointerId, e)
      if (touches.size < 2) return
      pinching = true
      interrupt()
      stop()
      for (const id of touches.keys()) camera.setPointerCapture(id)
    },
    { signal },
  )
  camera.addEventListener(
    'pointermove',
    e => {
      if (!touches.has(e.pointerId)) return
      if (touches.size !== 2) {
        touches.set(e.pointerId, e)
        return
      }
      const old = pair()
      touches.set(e.pointerId, e)
      const next = pair()
      zoom((scene.zoom * next.distance) / old.distance, old.x, old.y, next.x - old.x, next.y - old.y)
    },
    { signal },
  )
  const end = e => {
    touches.delete(e.pointerId)
    if (!touches.size) pinching = false
  }
  for (const name of ['pointercancel', 'pointerup']) camera.addEventListener(name, end, { signal })
  function release() {
    spaceDown = false
    usedSpace = false
  }
  window.addEventListener(
    'blur',
    () => {
      touches.clear()
      pinching = false
      release()
    },
    { signal },
  )
  window.addEventListener(
    'keydown',
    e => {
      const editing = e.target.closest?.('input,textarea,select,[contenteditable=true]')
      if (editing || e.altKey || e.metaKey || e.ctrlKey || document.querySelector('dialog[open]')) return
      if (e.code === 'Space') {
        if (e.target.closest?.('button,summary') && !camera.matches(':hover')) return
        e.preventDefault()
        if (!e.repeat) {
          spaceDown = true
        }
        return
      }
      if (e.key === '0') reset()
      else if (e.key === '+' || e.key === '=') zoom(scene.zoom * step)
      else if (e.key === '-') zoom(scene.zoom / step)
      else if (e.target === camera && e.key.startsWith('Arrow')) {
        const delta = e.shiftKey ? 120 : 40
        const dx = e.key === 'ArrowLeft' ? delta : e.key === 'ArrowRight' ? -delta : 0
        const dy = e.key === 'ArrowUp' ? delta : e.key === 'ArrowDown' ? -delta : 0
        pan(scene.panX + dx, scene.panY + dy)
      } else return
      e.preventDefault()
    },
    { capture: true, signal },
  )
  window.addEventListener(
    'keyup',
    e => {
      if (e.code !== 'Space' || !spaceDown) return
      e.preventDefault()
      const toggle = !usedSpace
      release()
      if (toggle) play()
    },
    { signal },
  )
  return {
    tools,
    sync,
    pan,
    get pinching() {
      return pinching
    },
    start(e) {
      usedSpace = spaceDown
      return spaceDown || e.button === 1
    },
    destroy() {
      events.abort()
      release()
    },
  }
}
