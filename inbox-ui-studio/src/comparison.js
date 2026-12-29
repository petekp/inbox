import { startScene } from './scene.js'
let projectionScene = null
import { createRestClock } from '@petepetrash/munari/gpu'
import { APPS, LIVE } from '../preview/cell.js'
import { projection } from './projections.js'
import { page, $, el, btn, stateOf, canvasWidth, picker, actionIcon, show, named, now, trackDrag } from './workspace.js'
import { GROUPS } from './controls.js'

const lab = $('#lab'),
  options = $('#compareOptions'),
  stage = $('#stage')
const inputs = GROUPS.find(g => g.id === 'space').values
const clamp = (n, a, b) => Math.min(b, Math.max(a, n))
const name = look => APPS[look].name
const part = () => stateOf(page.state)
let adjustment = inputs.find(c => c.key.endsWith('#ITEM_GAP_PT'))
let hold = null,
  position = 0.48,
  first = 'herdr',
  second = 'codex',
  align = 'Questions',
  effect = 'split'
let active = null,
  drag = null,
  watch = null
let linkedScroll = true

let stopScan = null
export function scan() {
  if (projectionScene) {
    projectionScene.play()
    return
  }
  if (stopScan) {
    stopScan()
    return
  }
  const clock = createRestClock({ restAfter: 12000, fadeOut: 450, reducedMotion: 'play' })
  const unsubscribe = clock.subscribe(() => {
    if (!clock.active()) stopScan?.()
  })
  let frame = 0
  const from = clock.time()
  const phase = Math.acos(1 - 2 * position)
  const button = $('#scan')
  stopScan = () => {
    stopScan = null
    unsubscribe()
    cancelAnimationFrame(frame)
    button.textContent = 'Scan'
    button.setAttribute('aria-pressed', 'false')
  }
  button.textContent = 'Pause'
  button.setAttribute('aria-pressed', 'true')
  const step = () => {
    if (!stopScan) return
    shiftPosition((1 - Math.cos(phase + (clock.time() - from) * 1.75)) / 2)
    frame = requestAnimationFrame(step)
  }
  frame = requestAnimationFrame(step)
}
$('#scan').onclick = scan

const isOverlay = () => page.compare === 'overlay'
export function comparing() {
  return page.version === 'apps' && !page.focused && page.compare !== 'live'
}

function shiftPosition(fraction) {
  position = clamp(fraction, 0, 1)
  stage.classList.toggle('atEdge', position === 0 || position === 1)
  const ratio = Math.round(position * 100)
  $('#blend').value = ratio
  $('#blend').style.setProperty('--position', ratio + '%')
  stage.style.setProperty('--percent', (position * 100).toFixed(3) + '%')
  stage.style.setProperty('--amount', position)
}
function endDrag() {
  drag?.cancel()
  drag = null
}
function close(run) {
  if (!run) return
  run.closed = true
  for (const p of run.projections) p.close()
  run.deck.remove()
}
export function leaveComparison() {
  projectionScene?.destroy()
  projectionScene = null
  stopScan?.()
  endDrag()
  close(active)
  active = null
  if (watch) {
    watch.closed = true
    close(watch.pending)
  }
  watch = null
  stage.classList.remove('comparing', 'hasOverlay', 'atEdge')
  stage.removeAttribute('aria-busy')
  $('#progress').textContent = ''
}

function metric(v) {
  const setting = named(adjustment.key)
  return show(v) + (setting.unit ? ' ' + setting.unit : '')
}
function caption(label, note = '') {
  return el('figcaption', {}, el('b', {}, label), el('span', {}, note))
}
function pane(label, kind, note) {
  const viewport = el('div', { className: 'lensView', tabIndex: 0, 'aria-label': label })
  const figure = el('figure', { className: 'glass ' + kind }, caption(label, note))
  const scroller = el('div', { className: 'pan' })
  const primary = el('div', { className: 'primaryLayer' })
  const other = el('div', { className: 'otherLayer' })
  const ruler = el('div', { className: 'ruler' }, el('div', { className: 'grip' }))
  scroller.append(primary, other)
  viewport.append(scroller)
  figure.append(el('div', { className: 'lensWindow' }, viewport, ruler))
  return { label, figure, viewport, scroller, primary, other, ruler }
}
function setHeight(pane, height) {
  pane.scroller.style.height = Math.ceil(height) + 'px'
}
function setStatus(text) {
  $('#progress').textContent = text
}
function createRun(mode) {
  const board = el('div', { className: 'compareBoard ' + mode + ' ' + page.mode })
  const run = { deck: board, views: [], projections: new Set(), closed: false, scroll: 0, mode }
  board.style.visibility = 'hidden'
  stage.append(board)
  return run
}

async function capture(run, target, look, values, probe = false) {
  const shot = await projection(target, look, part(), page.mode, values, probe)
  if (run.closed) {
    shot.close()
    throw new Error('Cancelled')
  }
  run.projections.add(shot)
  return shot
}
async function placeCopy(run, model, target, scale, offset, values) {
  const copy = model.look === 'codex' ? null : model.present(target, scale, offset, true)
  if (copy) return copy
  const native = await capture(run, target, model.look, values, true)
  return native.present(target, scale, offset)
}

function displaySize(count) {
  const width = canvasWidth()
  const max = Math.max(1, Math.floor((width + 8) / 292))
  const columns = Math.ceil(count / Math.ceil(count / max))
  const available = (width - 8 * (columns - 1)) / columns
  const scale = page.scale === 'fit' ? Math.min(1, Math.floor(available) / 400) : page.scale
  return { columns, scale }
}
async function wipe(run, values, ref, comparison) {
  const apps = comparison.apps.filter(l => l !== 'exact')
  const { columns, scale } = displaySize(apps.length)
  run.scale = scale
  const rows = Math.ceil(apps.length / columns)
  run.deck.style.setProperty('--rows', rows)
  run.deck.style.setProperty('--width', scale * 400 + 'px')
  run.deck.style.setProperty('--columns', columns)
  const tasks = apps.map(async look => {
    const paneView = pane(name(look), 'pair', look === 'omp' || look === 'terminal' ? 'Character cells' : '')
    run.views.push(paneView)
    run.deck.append(paneView.figure)
    if (look === 'omp' && part().from === 'pointer') {
      paneView.viewport.replaceChildren(el('p', { className: 'none' }, 'omp only accepts keys.'))
      return
    }
    const { primary, other } = paneView
    const left = await capture(run, other, look, ref, true)
    const right = await capture(run, primary, look, values)
    if (run.closed) return
    if (look === 'codex' || !left.present(other, scale, 0, true)) left.present(other, scale)
    right.present(primary, scale)
    setHeight(paneView, Math.max(left.height, right.height) * scale)
  })
  await Promise.all(tasks)
}

async function overlay(run, values) {
  const width = canvasWidth()
  const scale =
    page.scale === 'fit' ? Math.min(1, Math.floor(width >= 844 ? (width - 16) / 3 : width) / 400) : page.scale
  run.scale = scale
  const a = pane(name(first), 'sample', 'A')
  const b = pane(name(second), 'sample', 'B')
  const mix = pane(
    'Overlay',
    'composite',
    effect === 'difference' ? 'RGB difference' : effect === 'blend' ? 'A + B' : 'A / B',
  )
  run.views = [a, mix, b]
  run.deck.append(a.figure, mix.figure, b.figure)
  run.deck.style.setProperty('--width', scale * 400 + 'px')
  const [left, right] = await Promise.all([
    capture(run, a.primary, first, values),
    capture(run, b.primary, second, values),
  ])
  if (run.closed) return
  const useAnchor = align !== 'top' && left.marks[align] != null && right.marks[align] != null
  const axis = useAnchor ? Math.max(left.marks[align], right.marks[align]) : 0
  const offsets = useAnchor ? [axis - left.marks[align], axis - right.marks[align]] : [0, 0]
  const offset = n => (n > 0 ? '+' + show(Math.round(n * 10) / 10) + ' px' : '0 px')
  for (const [i, side] of [a, b].entries()) {
    side.figure.querySelector('figcaption span').textContent = (i ? 'B' : 'A') + '   ' + offset(offsets[i])
  }
  if (align !== 'top' && !useAnchor)
    mix.figure.querySelector('figcaption span').textContent = 'Heading absent · top aligned'
  left.present(a.primary, scale, offsets[0])
  right.present(b.primary, scale, offsets[1])
  await Promise.all([
    placeCopy(run, left, mix.primary, scale, offsets[0], values),
    placeCopy(run, right, mix.other, scale, offsets[1], values),
  ])
  const height = Math.max(left.height + offsets[0], right.height + offsets[1])
  run.deck.classList.add(effect)
  for (const view of run.views) {
    setHeight(view, height * scale)
    if (useAnchor) {
      const line = el('div', { className: 'anchorLine' })
      line.style.top = scale * axis + 'px'
      view.scroller.append(line)
    }
  }
}

function gestures(run, actions) {
  const { setValue, finishEdit, scope } = actions
  const start = (event, adjust, paneView) => {
    if (!adjust) stopScan?.()
    if (!event.isTrusted || event.button !== 0 || !event.isPrimary) return
    event.preventDefault()
    endDrag()
    const hit = event.currentTarget,
      rect = hit.getBoundingClientRect()
    const value = now(adjustment.key)
    if (adjust) {
      if (!Number.isFinite(value)) return
      scope(adjustment.key)
      for (const row of document.querySelectorAll('#controls .setting'))
        row.classList.toggle('linkedSetting', row.dataset.setting === adjustment.key)
    }
    function move(e) {
      if (!adjust) {
        shiftPosition((e.clientX - rect.left) / rect.width)
        return
      }
      const delta = Math.round((e.clientX - event.clientX) / 6) * adjustment.step
      const next = clamp(value + delta, adjustment.min, adjustment.max)
      if (next !== now(adjustment.key)) setValue(adjustment.key, next)
    }
    if (!adjust) move(event)
    lab.classList.toggle('isAdjusting', adjust)
    stage.classList.toggle('isWiping', !adjust)
    drag = trackDrag(event, stage, {
      move,
      end: release => {
        if (release) move(release)
        if (adjust) finishEdit()
        stage.classList.remove('isWiping')
        lab.classList.remove('isAdjusting')
        drag = null
      },
    })
  }
  $('#scrubValue').onpointerdown = e => start(e, true)
  for (const view of run.views) {
    const { viewport } = view
    viewport.onpointerdown = e => start(e, e.shiftKey, view)
    viewport.onkeydown = e => {
      if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault()
        stopScan?.()
        shiftPosition(position + (e.key === 'ArrowRight' ? 0.01 : -0.01) * (e.shiftKey ? 10 : 1))
      }
    }
    viewport.addEventListener('scroll', () => {
      if (run !== active || !linkedScroll) return
      if (view.synced === viewport.scrollTop) {
        view.synced = null
        return
      }
      run.scroll = viewport.scrollTop
      for (const other of run.views) {
        if (other === view) continue
        other.viewport.scrollTop = run.scroll
        other.synced = other.viewport.scrollTop
      }
    })
  }
}

export function updateComparison() {
  if (projectionScene) {
    projectionScene.update()
    return
  }
  if (!watch) return
  const value = now(adjustment.key)
  $('#scrubValue').textContent = Number.isFinite(value) ? metric(value) : '…'
  const job = watch
  job.latest = JSON.stringify([page.values, page.isBefore, hold])
  if (job.busy) return
  job.busy = true
  const draw = async () => {
    if (active) active.deck.dataset.updating = 'true'
    stage.setAttribute('aria-busy', 'true')
    setStatus('Updating…')
    while (!job.closed) {
      const id = job.latest
      const run = (job.pending = createRun(page.compare))
      const values = page.isBefore ? {} : { ...page.values }
      try {
        if (isOverlay()) await overlay(run, values)
        else await wipe(run, values, hold ?? {}, job.comparison)
        if (job.closed || job.latest !== id) {
          close(run)
          continue
        }
        const was = active
        stage.querySelector(':scope > .empty')?.remove()
        run.deck.style.visibility = ''
        run.deck.removeAttribute('inert')
        active = run
        gestures(run, job.actions)
        for (const view of run.views) {
          const prev = was?.views.find(v => v.label === view.label)
          view.viewport.scrollTop = prev?.viewport.scrollTop ?? 0
        }
        close(was)
        job.pending = null
        job.actions.syncControls()
        const resolved = now(adjustment.key)
        $('#scrubValue').textContent = Number.isFinite(resolved) ? metric(resolved) : '—'
        for (const row of document.querySelectorAll('#controls .setting'))
          row.classList.toggle('linkedSetting', row.dataset.setting === adjustment.key)
        if (document.activeElement === stage) stage.focus({ preventScroll: true })
        setStatus('')
      } catch (e) {
        close(run)
        if (job.closed) return
        if (job.latest !== id) continue
        setStatus('Unavailable')
        close(active)
        active = null
        setStatus('Unavailable')
        stage.replaceChildren(el('p', { className: 'empty' }, 'Comparison unavailable. ' + e.message))
        console.error(e)
      }
      break
    }
    job.busy = false
    if (!job.closed) stage.setAttribute('aria-busy', 'false')
  }
  void draw()
}

export function mountComparison(comparison, actions) {
  const { render, setValue, finishEdit, scope } = actions
  const layout = $('#layout')
  layout.hidden = !comparing()
  options.replaceChildren()
  if (layout.hidden) return
  const project = page.compare === 'scene'
  for (const node of [$('#scan'), $('#adjust'), $('#mix'), $('#progress')]) node.hidden = project
  $('#scale').hidden = !project
  lab.classList.toggle('projection', project)
  if (project) {
    layout.title = 'Layout, differences and zoom'
    projectionScene = startScene(comparison.apps, actions)
    return
  }
  stage.classList.add('comparing')
  stage.classList.toggle('hasOverlay', isOverlay())
  watch = { comparison, actions, latest: null, busy: false, closed: false }
  layout.title = 'Comparison settings'
  $('#layoutName').textContent = isOverlay()
    ? { split: 'Split', blend: 'Blend', difference: 'Difference' }[effect]
    : hold
      ? 'Pinned'
      : 'Source'
  const startLabel = $('#startName'),
    endLabel = $('#endName')
  if (isOverlay()) {
    const choices = LIVE.filter(l => l !== 'omp' || part().from !== 'pointer')
    if (!choices.includes(first)) first = choices.find(l => l !== second)
    if (!choices.includes(second)) second = choices.find(l => l !== first)
    const pair = choices.map(l => [l, name(l)])
    const clients = el(
      'div',
      { className: 'overlayClients' },
      picker('Client A', pair, first, key => {
        if (key === second) second = first
        first = key
        render()
      }),
      btn(
        '⇄',
        () => {
          ;[first, second] = [second, first]
          render()
        },
        { title: 'Swap clients', 'aria-label': 'Swap clients' },
      ),
      picker('Client B', pair, second, key => {
        if (key === first) first = second
        second = key
        render()
      }),
    )
    options.append(
      clients,
      el(
        'div',
        { className: 'overlaySetting' },
        'Align',
        picker(
          'Alignment',
          [
            ['top', 'Panel tops'],
            ['Questions', 'Questions'],
            ['Tasks', 'Tasks'],
            ['Findings', 'Findings'],
          ],
          align,
          key => {
            align = key
            render()
          },
        ),
      ),
      el(
        'div',
        { className: 'overlaySetting' },
        'Method',
        picker(
          'Overlay method',
          [
            ['blend', 'Blend'],
            ['difference', 'Difference'],
            ['split', 'Split'],
          ],
          effect,
          key => {
            effect = key
            render()
          },
        ),
      ),
    )
    startLabel.textContent = 'A'
    endLabel.textContent = 'B'
  } else {
    const pin = btn(
      hold ? 'Replace pin' : 'Pin current',
      () => {
        hold = { ...page.values }
        page.isBefore = false
        render()
      },
      { title: 'Use the current edits as your reference' },
    )
    options.append(pin)
    if (hold)
      options.append(
        btn('Use source', () => {
          hold = null
          render()
        }),
      )
    startLabel.textContent = hold ? 'Pinned' : 'Source'
    endLabel.textContent = 'Edits'
  }
  const linked = btn(
    'Link scroll',
    () => {
      linkedScroll = !linkedScroll
      linked.setAttribute('aria-pressed', String(linkedScroll))
    },
    { ariaPressed: String(linkedScroll) },
  )
  options.append(linked)
  const referenceOnLeft = !isOverlay() || effect === 'split'
  startLabel.onclick = () => {
    stopScan?.()
    shiftPosition(referenceOnLeft ? 1 : 0)
  }
  endLabel.onclick = () => {
    stopScan?.()
    shiftPosition(referenceOnLeft ? 0 : 1)
  }
  $('#blend').oninput = e => {
    stopScan?.()
    shiftPosition(e.target.valueAsNumber / 100)
  }
  $('#settingName').replaceChildren(
    picker(
      'Shared adjustment',
      inputs.map(i => [i.key, i.name]),
      adjustment.key,
      key => {
        adjustment = inputs.find(i => i.key === key)
        scope(key)
        $('#scrubValue').textContent = metric(now(key))
      },
    ),
  )
  $('#scrubValue').onkeydown = e => {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
    e.preventDefault()
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : -1
    setValue(adjustment.key, clamp(now(adjustment.key) + dir * adjustment.step, adjustment.min, adjustment.max))
    finishEdit()
  }
  shiftPosition(position)
  updateComparison()
}
$('#how').onclick = () => $('#instructions').showModal()
