import { drawDesktop, leaveDesktop, updateDesktop } from './desktop.js'
import { scan, comparing, leaveComparison, mountComparison, updateComparison } from './comparison.js'
import { $, el, btn, picker, page, original, actionIcon } from './workspace.js'
import { appViews } from './apps.js'
import { clear, redraw } from './box.js'
import { defaults } from '../preview/host.js'
import { inspector } from './inspector.js'
import { drawParts } from './inspect.js'
import { drawMotion } from './motion.js'
import { watchSource } from './live.js'
import { designFiles } from './files.js'

function setValue(key, v) {
  if (v === undefined || v === (defaults.get(key) ?? original(key))) delete page.values[key]
  else page.values[key] = v
  if (Object.hasOwn(page.conflicts, key)) {
    if (Object.hasOwn(page.values, key)) page.conflicts[key].to = page.values[key]
    else delete page.conflicts[key]
  }
  page.isBefore = false
  remember(key)
  changed(key)
}
let saveTimer
function saveEdits() {
  clearTimeout(saveTimer)
  saveTimer = undefined
  keep()
}
function flushEdits() {
  if (saveTimer) saveEdits()
}
addEventListener('pagehide', flushEdits)
function changed(key) {
  markEdited()
  if (key) {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(saveEdits, 100)
  } else saveEdits()
  syncTop()
  syncControls(key)
  updateDesktop()
  if (comparing()) updateComparison()
  else redraw(syncControls)
}

function syncView() {
  const active = page.version === 'apps' ? page.compare : page.version === 'states' ? 'parts' : page.version
  $('#mode span').textContent = views[active]
  for (const b of $('#views').children) {
    if (b.dataset.view === active) b.setAttribute('aria-current', 'page')
    else b.removeAttribute('aria-current')
  }
}

function syncTop() {
  const n = Object.keys(page.values).length
  if (!n) page.isBefore = false
  $('#before').hidden = !n
  $('#before span').textContent = page.isBefore ? 'Show edits' : 'Show original'
  const review = $('#review')
  const conflicts = Object.keys(page.conflicts).length
  review.hidden = !n && !conflicts
  review.classList.toggle('conflict', conflicts > 0)
  review.classList.toggle('original', page.isBefore)
  $('#review span').textContent = conflicts ? 'Conflicts' : page.isBefore ? 'Original' : 'Changes'
  $('#review b').textContent = String(conflicts || n)
  review.setAttribute('aria-label', conflicts ? 'Review conflicts, ' + conflicts : 'Review changes, ' + n)
  $('#shareButton').textContent = n ? 'Review and export…' : 'Export or open…'
  $('#reset').hidden = !n
  $('#undo').hidden = $('#redo').hidden = !past.length && !future.length
  $('#undo').disabled = !past.length
  $('#redo').disabled = !future.length
}
const past = [],
  future = []
let snapshot = {},
  editKey
function resetHistory() {
  past.length = future.length = 0
  snapshot = { ...page.values }
  editKey = null
}
function historyStep(from, to) {
  if (!from.length) return
  if (Object.keys(page.conflicts).length) return $('#review').click()
  to.push(snapshot)
  page.values = from.pop()
  snapshot = { ...page.values }
  editKey = null
  page.isBefore = false
  changed()
}
function remember(key) {
  if (JSON.stringify(snapshot) === JSON.stringify(page.values)) return
  if (!key || key !== editKey) past.push(snapshot)
  editKey = key
  future.length = 0
  snapshot = { ...page.values }
}

const { drawApps, drawNavigation, layout, drawStates, updatePreviews } = appViews(render, refreshPlatforms)
function refreshPlatforms() {
  if (comparing()) return render()
  inspect(null)
  const previousZoom = page.zoom
  updatePreviews(layout(), previousZoom)
  syncZoom()
  redraw(syncControls)
}
const finishEdit = () => {
  flushEdits()
  editKey = null
}
const { drawControls, syncControls, scope, reveal, inspect, selectSetting } = inspector({ setValue, finishEdit })
const { keep, markEdited, pause, resume } = designFiles({ changed, remember, resetHistory, drawControls })
const zoom = picker(
  'Zoom',
  [
    ['fit', 'Fit'],
    [0.5, '50%'],
    [0.75, '75%'],
    [1, '100%'],
    [1.25, '125%'],
  ],
  page.scale,
  value => {
    page.scale = value === 'fit' ? 'fit' : Number(value)
    render()
  },
)
const theme = picker(
  'Preview theme',
  [
    ['dark', 'Dark'],
    ['light', 'Light'],
  ],
  page.mode,
  mode => {
    page.mode = mode
    drawControls()
    render()
  },
)
$('#zoom').append(zoom)
$('#display').append(theme)
function syncZoom() {
  const size = $('#zoom')
  size.hidden =
    (page.compare === 'scene' && page.version === 'apps') || (page.version !== 'apps' && page.version !== 'states')
  if (size.hidden) return
  const anchor = matchMedia('(max-width: 600px)').matches ? $('#display') : $('#review')
  if (size.nextElementSibling !== anchor) anchor.before(size)
  const select = zoom.querySelector('select')
  select.value = page.scale
  const scale = Number((page.zoom * 100).toFixed(2)) + '%'
  select.options[0].textContent = page.scale === 'fit' ? 'Fit ' + scale : 'Fit'
  select.title = 'Preview scale ' + scale
}
let play
function render() {
  leaveDesktop()
  leaveComparison()
  $('#display').hidden = page.version === 'desktop'
  const focused = document.activeElement.closest('#bar') ? document.activeElement.getAttribute('aria-label') : null
  clear()
  if (page.version !== 'parts') inspect(null)
  scope(null)
  const choices = drawNavigation()
  syncView()
  syncTop()
  const stage = $('#stage')
  stage.dataset.tool = page.version
  stage.scrollTop = 0
  stage.scrollLeft = 0
  const comparison = layout(choices)
  syncZoom()
  const view = { apps: drawApps, states: drawStates, parts: drawParts, motion: drawMotion, desktop: drawDesktop }[
    page.version
  ]
  play = view({ ...comparison, render, setValue, finishEdit, scope, inspect, selectSetting })
  mountComparison(comparison, {
    render,
    setValue,
    finishEdit,
    scope,
    syncControls,
    inspect,
    selectSetting,
    showInspector,
  })
  if (focused)
    Array.from($('#bar').querySelectorAll('[aria-label]'))
      .find(node => node.getAttribute('aria-label') === focused)
      ?.focus({ preventScroll: true })
  if (page.version === 'motion') stage.tabIndex = 0
  else stage.removeAttribute('tabindex')
  if (!comparing()) redraw(syncControls)
}
const flip = () => {
  if ($('#before').hidden) return
  page.isBefore = !page.isBefore
  syncTop()
  updateDesktop()
  if (comparing()) updateComparison()
  else redraw(syncControls)
}

function switchView(id, compare) {
  const leaveFocus = page.focused && (compare || (id === 'apps' && page.version === 'apps'))
  if (leaveFocus) {
    page.focused = false
    page.scale = page.compareScale
  }
  if (compare) {
    page.compare = compare
    page.isWholePart = false
    page.isBefore = false
  }
  if (id === 'desktop') {
    page.mode = 'dark'
    theme.querySelector('select').value = 'dark'
    page.isBefore = false
    page.focused = false
  }
  page.version = id
  const group = id === 'motion' ? 'motion' : id === 'parts' ? 'space' : null
  if (group) reveal(group)
  render()
  if (id === 'motion') $('#stage').focus({ preventScroll: true })
}

const shortcuts = ['apps', 'states', 'parts', 'motion']
const views = { scene: 'Project', live: 'Live', wipe: 'Wipe', overlay: 'Overlay', parts: 'Inspect', motion: 'Motion' }
$('#mode').append(el('span'), actionIcon('down'))
if (document.documentElement.hasAttribute('data-desktop')) views.desktop = 'Claude desktop'
for (const [id, name] of Object.entries(views)) {
  const comparison = id !== 'parts' && id !== 'motion' && id !== 'desktop'
  const button = btn(name, () => {
    $('#views').hidePopover()
    if (comparison) switchView('apps', id)
    else switchView(id)
  })
  if (shortcuts.includes(id)) button.append(el('kbd', {}, String(shortcuts.indexOf(id) + 1)))
  button.dataset.view = id
  $('#views').append(button)
}

function showInspector(show) {
  const visible = !$('main').classList.contains('hideInspector')
  if (visible === show) return
  $('main').classList.toggle('hideInspector', !show)
  $('#inspector').setAttribute('aria-expanded', String(show))
  if (!comparing() || page.compare !== 'scene') render()
}
const startCollapsed = matchMedia('(max-width:680px)').matches
$('main').classList.toggle('hideInspector', startCollapsed)
$('#inspector').setAttribute('aria-expanded', String(!startCollapsed))
$('#inspector').append(actionIcon('inspector'))
$('#inspector').onclick = () => showInspector($('main').classList.contains('hideInspector'))
$('#more').append(actionIcon('more'))
$('#layout').append(actionIcon('down'))
$('#review').onclick = () => $('#shareButton').click()
for (const button of document.querySelectorAll('header [popovertarget]')) {
  const panel = button.popoverTargetElement
  panel.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return
    const rect = button.getBoundingClientRect()
    const edge = button.closest('.tools') ? 'right' : 'left'
    const offset = edge === 'right' ? innerWidth - rect.right : rect.left
    panel.style[edge] = 'clamp(5px, ' + offset + 'px, 100% - var(--panelWidth) - 5px)'
  })
}
$('#undo').onclick = () => historyStep(past, future)
$('#redo').onclick = () => historyStep(future, past)
addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]') || e.target.closest('input:not([type=range]),select,textarea,.app')) return
  if (e.key === '/' && !e.metaKey) {
    e.preventDefault()
    document.querySelector('[popover]:popover-open')?.hidePopover()
    showInspector(true)
    $('#query').focus()
    $('#query').select()
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault()
    $('#' + (e.shiftKey ? 'redo' : 'undo')).click()
  }
  if (e.key === 'Escape')
    for (const d of document.querySelectorAll('.info[open]')) {
      d.open = false
      d.querySelector('summary').focus({ preventScroll: true })
    }
})
addEventListener('click', e => {
  if (!e.isTrusted) return
  for (const d of document.querySelectorAll('.info[open]'))
    if (!d.contains(e.target) && e.target.isConnected) d.open = false
})
$('#before').onclick = flip
$('#reset').onclick = () => {
  if (Object.keys(page.conflicts).length) return $('#review').click()
  page.values = {}
  page.isBefore = false
  remember()
  changed()
}

let sized
addEventListener('resize', () => {
  document.querySelector('[popover]:popover-open')?.hidePopover()
  clearTimeout(sized)
  if (comparing() && page.compare === 'scene') return
  sized = setTimeout(() => {
    render()
  }, 150)
})

addEventListener('keydown', e => {
  if (
    e.metaKey ||
    e.ctrlKey ||
    e.altKey ||
    document.querySelector('dialog[open]') ||
    /^(TEXTAREA|SELECT)$/.test(e.target.tagName) ||
    (e.target.tagName === 'INPUT' && !/range|checkbox|color/.test(e.target.type)) ||
    e.target.closest?.('.box')
  )
    return
  if (e.key === ' ' && comparing() && page.compare !== 'scene' && e.target.tagName !== 'BUTTON') {
    e.preventDefault()
    scan()
    return
  }
  if (e.key === 'b' || e.key === 'B') flip()
  if (/^[1-4]$/.test(e.key)) {
    document.querySelector('[popover]:popover-open')?.hidePopover()
    switchView(shortcuts[Number(e.key) - 1])
  }
  if (e.key === ' ' && page.version === 'motion' && e.target.tagName !== 'BUTTON') {
    e.preventDefault()
    play?.()
  }
})

await document.fonts.load('13px Geist')
if (new URLSearchParams(location.search).has('inspect')) {
  page.version = 'parts'
  page.state = 'q-open'
}
resetHistory()
drawControls()
render()
watchSource({ pause, resume })
