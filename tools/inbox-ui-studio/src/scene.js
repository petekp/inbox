import { $, el, btn, picker, page, stateOf, original, trackDrag } from './workspace.js'
import { defaults } from '../preview/host.js'
import { APPS } from '../preview/cell.js'
import { sceneTargets } from './scene-targets.js'
import { canvasNavigation } from './scene-navigation.js'
import { mountRenderer } from './scene-renderer.jsx'
import { previewColor, verticalKeys } from './live-paint.js'
import { differences, paintSet, HEIGHT, CONTENT } from './scene-paint.js'

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const scene = {
  progress: 0,
  depth: 1,
  diff: 0,
  scroll: 0,
  zoom: 1,
  panX: 0,
  panY: 0,
  visible: HEIGHT,
  threshold: 0.025,
  gain: 1.8,
}
let firstPlay = true
const options = [
  [0, 'Native'],
  [1, 'Heat · canonical'],
  [2, 'RGB · canonical'],
  [3, 'Heat · original'],
  [4, 'RGB · original'],
]
function range(title, min, max, step, value, input) {
  const control = el('input', { type: 'range', min, max, step, value, 'aria-label': title, title })
  const fill = () => control.style.setProperty('--at', (100 * (control.valueAsNumber - min)) / (max - min) + '%')
  fill()
  control.addEventListener('input', () => {
    fill()
    input(control.valueAsNumber)
  })
  return control
}

export function startScene(looks, actions) {
  if (page.scene && page.scene !== scene) {
    Object.assign(scene, page.scene)
    firstPlay = false
  }
  page.scene = scene
  const stage = $('#stage'),
    bar = $('#compareOptions')
  stage.classList.add('sceneStage')
  stage.setAttribute('aria-busy', 'true')
  const camera = el('div', {
    className: 'camera',
    tabIndex: 0,
    'aria-label':
      'Projection canvas. Pinch or Control-scroll to zoom. Drag to pan, or hold Space to pan over a gap. Click to edit color.',
  })
  const host = el('div', { className: 'gpuHost' })
  host.style.opacity = '0'
  const names = ['Canonical', ...looks.map(k => APPS[k].name)]
  const labels = names.map((n, i) =>
    el(
      'div',
      {
        className: 'planeName' + (i ? '' : ' master'),
        title: i ? APPS[looks[i - 1]].truth : 'Neutral design rendered from the shared session view',
      },
      n,
    ),
  )
  const message = el('div', { className: 'prepare', role: 'status' }, 'Preparing the shared view…')
  camera.append(host, ...labels, message)
  const status = el('span', { className: 'renderStatus', role: 'status' }, 'Starting WebGPU…')
  const key = el('div', { className: 'diffKey' })
  const readout = el('div', { className: 'sceneReadout' }, key, status)
  const layoutName = $('#layoutName')
  stage.append(camera, readout)
  const diff = picker('Difference shader', options, scene.diff, mode => {
    scene.diff = Number(mode)
    draw()
  })
  const depth = range('Spatial separation', 0.2, 1.15, 0.01, scene.depth, v => {
    stop()
    scene.depth = v
    move(0.5)
  })
  const depthLabel = el('label', { className: 'depth' }, 'Depth', depth)
  const gain = range('Difference gain', 0.3, 5, 0.1, scene.gain, v => {
    scene.gain = v
    draw()
  })
  const gainLabel = el('label', { className: 'gain' }, 'Gain', gain)
  let renderer = null,
    unmounted = false,
    frame = 0,
    drag = null,
    destination = null,
    running = false,
    live = false,
    error = null
  let requested = 0,
    displayed = 0,
    baseline = null,
    autoStart = 0
  const scrub = range('Projection progress', 0, 1000, 1, scene.progress * 1000, v => {
    stop()
    move(v / 1000)
  })
  const stops = [
    ['Canonical', 0],
    ['Layers', 0.5],
    ['Grid', 1],
  ]
  const stopButtons = stops.map(([n, v]) => btn(n, () => animateTo(v)))
  const play = btn('Play', () => playTransition(), { title: 'Replay projection (Space)', className: 'startScene' })
  const scroll = range('Scroll all panels', 0, CONTENT - HEIGHT, 1, scene.scroll, v => {
    scene.scroll = v
    draw()
  })
  const navigation = canvasNavigation(camera, scene, {
    draw,
    stop,
    play: playTransition,
    interrupt: () => drag?.cancel(),
    busy: () => Boolean(drag),
    scroll: delta => {
      scene.scroll = clamp(scene.scroll + delta, 0, CONTENT - scene.visible)
      draw()
    },
  })
  function onView(scale, height) {
    navigation.sync(scale)
    if (scene.visible !== height || Number(scroll.max) !== Math.floor(CONTENT - height)) {
      scene.visible = height
      scroll.max = Math.floor(CONTENT - height)
      scene.scroll = Math.min(scene.scroll, Number(scroll.max))
      syncScroll()
    }
  }
  function syncScroll() {
    scroll.value = scene.scroll
    scroll.style.setProperty('--at', (100 * scene.scroll) / Number(scroll.max) + '%')
  }
  bar.append(
    el('div', { className: 'layouts', role: 'group', 'aria-label': 'Projection layout' }, ...stopButtons),
    el('div', { className: 'timeline' }, play, scrub),
    depthLabel,
    el('label', {}, 'Scroll', scroll),
    el('div', { className: 'differences' }, 'Difference', diff),
    gainLabel,
    navigation.tools,
  )
  const cache = new Map()
  const targets = sceneTargets(scene, labels, actions, selected => {
    renderer?.highlight(selected)
    draw()
  })
  actions.inspect(targets.inspection)
  function setStatus(value) {
    status.hidden = !value
    status.textContent = value || (host.dataset.adapter === 'hardware' ? 'WebGPU' : 'WebGPU · software')
  }
  let lastControls
  function draw() {
    if (unmounted) return
    renderer?.request()
    const raw = scene.diff === 2 || scene.diff === 4
    const spacing = targets.readout()
    const controlsState = [scene.progress, scene.scroll, scene.diff, spacing].join('|')
    if (controlsState === lastControls) return
    lastControls = controlsState
    gainLabel.hidden = scene.diff === 0 || raw
    key.className = spacing ? 'spacingKey' : 'diffKey' + (raw ? ' raw' : '')
    const legend = raw ? 'Absolute RGB difference' : scene.diff ? 'Cyan is lighter · Orange is darker' : ''
    key.textContent = spacing || legend
    syncScroll()
    let layout = 'Transition'
    for (const [i, button] of stopButtons.entries()) {
      const atStop = Math.abs(scene.progress - stops[i][1]) < 0.001
      button.setAttribute('aria-pressed', String(atStop))
      if (atStop) layout = stops[i][0]
    }
    const label = layout + (raw ? ' · RGB' : scene.diff ? ' · Heat' : '')
    if (layoutName.textContent !== label) layoutName.textContent = label
    scrub.value = scene.progress * 1000
    scrub.style.setProperty('--at', 100 * scene.progress + '%')
    camera.dataset.progress = String(scene.progress)
  }
  function move(t) {
    scene.progress = clamp(t, 0, 1)
    draw()
  }
  function stop() {
    clearTimeout(autoStart)
    autoStart = 0
    cancelAnimationFrame(frame)
    destination = null
    if (play.textContent !== 'Play') play.textContent = 'Play'
  }
  function animateTo(target, replay = false) {
    stop()
    const from = scene.progress
    if (matchMedia('(prefers-reduced-motion: reduce)').matches && !replay) {
      move(target)
      return
    }
    const duration = replay ? 3100 : Math.max(400, Math.abs(target - from) * 1350)
    const start = performance.now()
    destination = target
    play.textContent = 'Pause'
    const step = t => {
      if (unmounted) return
      const pct = clamp((t - start) / duration, 0, 1)
      const ease = pct * pct * (3 - 2 * pct)
      const walk = pct < 0.43 ? 0.5 * (pct / 0.43) : pct < 0.57 ? 0.5 : 0.5 + (0.5 * (pct - 0.57)) / 0.43
      move(from + (target - from) * (replay ? walk : ease))
      if (pct < 1) frame = requestAnimationFrame(step)
      else stop()
    }
    frame = requestAnimationFrame(step)
  }
  function playTransition() {
    if (destination !== null) {
      stop()
      return
    }
    if (scene.progress > 0.999) move(0)
    animateTo(1, scene.progress === 0)
  }
  function fail(reason) {
    if (unmounted || error) return
    clearTimeout(deadline)
    error = String(reason?.message ?? reason)
    stop()
    setStatus('WebGPU unavailable')
    stage.setAttribute('aria-busy', 'false')
    message.hidden = false
    message.replaceChildren(
      el('strong', {}, 'Projection could not start'),
      el('span', {}, error),
      btn('Use live previews', () => $('#views [data-view=live]').click()),
    )
    host.style.opacity = '0'
    for (const label of labels) label.hidden = true
    console.error('Projection:', error)
  }
  let deadline
  function whileVisible() {
    clearTimeout(deadline)
    if (document.hidden || unmounted || error) return
    if (!live)
      deadline = setTimeout(
        () => fail('No WebGPU frame arrived. Try Chrome with hardware acceleration enabled.'),
        18000,
      )
    else if (firstPlay) {
      firstPlay = false
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) move(1)
      else autoStart = setTimeout(() => animateTo(1, true), 560)
    }
  }
  document.addEventListener('visibilitychange', whileVisible)
  whileVisible()
  function ready() {
    if (unmounted || error) return
    clearTimeout(deadline)
    live = true
    message.hidden = true
    setStatus()
    stage.setAttribute('aria-busy', String(displayed !== requested))
    draw()
    whileVisible()
  }
  function pointer(e) {
    if (drag || navigation.pinching || !live || error) return null
    const hit = renderer.hit(e.clientX, e.clientY)
    const picked = targets.target(hit)
    const { grab, color } = picked ?? {}
    const editsColor = color && (!grab || color.area.dir === 'ink')
    const raw = scene.diff === 2 || scene.diff === 4
    const focused = document.activeElement.closest('#controls .setting')?.dataset.setting
    const target = destination !== null || raw ? null : (grab?.key ?? focused ?? null)
    if (targets.current !== target) actions.scope(target)
    draw()
    return { grab, color: editsColor ? color : null }
  }
  const clearHover = () => {
    if (drag) return
    const focused = document.activeElement.closest('#controls .setting')
    actions.scope(focused?.dataset.setting ?? null)
    draw()
  }
  const controls = $('#controls')
  controls.addEventListener('pointerleave', clearHover)
  camera.onpointerleave = clearHover
  camera.onpointermove = pointer
  camera.onpointerdown = e => {
    if (e.button > 1 || !live || drag || !e.isPrimary || navigation.pinching || error) return
    const panning = navigation.start(e)
    const { grab, color } = panning ? {} : (pointer(e) ?? {})
    if (panning) e.preventDefault()
    const x = e.clientX,
      y = e.clientY,
      { panX, panY } = scene
    let moved = false
    stop()
    drag = trackDrag(e, camera, {
      move: point => {
        const dx = point.clientX - x
        const dy = point.clientY - y
        const distance = grab ? (grab.s.dir === 'y' ? dy : dx) : Math.hypot(dx, dy)
        if (Math.abs(distance) < 3 && !moved) return
        if (!moved) {
          if (grab) targets.begin(grab)
          else actions.scope(null)
          moved = true
        }
        if (grab) {
          grab.move(point)
          draw()
        } else navigation.pan(panX + dx, panY + dy)
      },
      end: up => {
        drag = null
        if (grab && moved) targets.end()
        if (!panning && up && !moved && Math.hypot(up.clientX - x, up.clientY - y) < 5) {
          if (color) {
            actions.showInspector(true)
            actions.selectSetting(color.key, true)
          } else if (grab) actions.selectSetting(grab.key)
        }
        if (unmounted) return
        if (!up || !camera.matches(':hover')) clearHover()
        else if (moved) pointer(up)
        else draw()
      },
    })
  }
  const state = stateOf(page.state),
    mode = page.mode
  let painted = null,
    paintedValues = {},
    deferPaint
  function settle() {
    clearTimeout(deferPaint)
    deferPaint = undefined
    void next()
  }
  controls.addEventListener('change', settle)
  async function next() {
    if (running || unmounted || error) return
    running = true
    try {
      const gone = () => unmounted || error
      const first = baseline === null
      if (first) {
        baseline = await paintSet(looks, state, mode, {}, true, gone, cache)
        if (gone()) return
      }
      while (displayed !== requested && !deferPaint && !gone()) {
        const token = requested
        const values = page.isBefore ? {} : { ...page.values }
        const hasEdits = Object.keys(values).length > 0
        const stale = () => gone() || token !== requested
        const result = hasEdits
          ? await paintSet(looks, state, mode, values, false, stale, cache, painted ?? baseline)
          : baseline
        if (stale() || !result) continue
        if (!Object.keys(page.values).length) defaults.clear()
        painted = result
        paintedValues = values
        targets.update(result)
        renderer.update(result, first && displayed === 0 ? baseline : null)
        displayed = token
        camera.dataset.revision = String(token)
        delete camera.dataset.preview
        actions.syncControls()
        if (live) {
          stage.setAttribute('aria-busy', 'false')
          setStatus()
        }
        draw()
      }
    } catch (e) {
      fail(e)
    } finally {
      running = false
    }
  }
  function update() {
    if (error || unmounted) return
    requested++
    stage.setAttribute('aria-busy', 'true')
    if (live && !page.isBefore) {
      const changes = differences(paintedValues, page.values)
      if (changes.length === 1) {
        const [key] = changes
        const previous = painted[0].layout[key.split('#')[1]] ?? paintedValues[key] ?? original(key)
        const value = page.values[key] ?? original(key)
        const from = previewColor(key, previous, mode)
        const to = previewColor(key, value, mode)
        const color = from && to && painted.some(image => image.regions.get(key)?.some(a => !a.fixed))
        const spacing = verticalKeys.has(key.split('#')[1]) && page.values[key] !== undefined && scene.diff === 0
        if (color || spacing) {
          if (color) renderer.preview(key, from, to)
          else renderer.previewSpacing(key, value - previous)
          camera.dataset.preview = String(requested)
          setStatus('Preview')
          clearTimeout(deferPaint)
          deferPaint = setTimeout(settle, 32)
          draw()
          return
        }
      }
    }
    if (live) setStatus('Updating…')
    settle()
  }
  function destroy() {
    unmounted = true
    if (destination !== null) scene.progress = destination
    else if (autoStart) scene.progress = 1
    document.removeEventListener('visibilitychange', whileVisible)
    stop()
    clearTimeout(deadline)
    drag?.cancel()
    navigation.destroy()
    controls.removeEventListener('pointerleave', clearHover)
    renderer?.close()
    baseline = null
    painted = null
    clearTimeout(deferPaint)
    controls.removeEventListener('change', settle)
    stage.classList.remove('sceneStage')
  }
  draw()
  if (!navigator.gpu)
    fail('This browser does not expose WebGPU. Open the same page in Chrome with hardware acceleration enabled.')
  else {
    try {
      renderer = mountRenderer(host, labels, scene, ready, fail, onView)
      camera.sceneStats = () => renderer.stats()
      update()
    } catch (error) {
      fail(error)
    }
  }
  return { update, destroy, play: playTransition }
}
