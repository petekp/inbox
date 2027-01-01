import { $, DATA, page, btn, el, plainName, stateOf } from './workspace.js'
import { readValues, toFile } from './source.js'

const mode = document.documentElement.dataset.watch
const key = 'studio-live:' + location.pathname
const lastDraft = 'studio-draft:' + document.documentElement.dataset.workspace
const viewFields = [
  'version',
  'compare',
  'mode',
  'scale',
  'state',
  'apps',
  'app',
  'focused',
  'compareScale',
  'move',
  't',
  'speed',
  'includeStill',
  'isWholePart',
  'isBefore',
  'scene',
]
const initial = new Map()
if (mode)
  globalThis.LOOKS.layout((id, value) => {
    initial.set(id, value)
    return value
  }, {})

function same(a, b) {
  return typeof a === 'string' && a.startsWith('#') && typeof b === 'string'
    ? a.toLowerCase() === b.toLowerCase()
    : a === b
}

function sourceValue(id) {
  const text = DATA.sources[id]?.text
  if (!text) return undefined
  if (initial.has(id)) return initial.get(id)
  if (/^['"]#[a-f0-9]{6}['"]$/i.test(text)) return text.slice(1, -1)
  return Number.isFinite(Number(text)) ? Number(text) : text
}

export function saveDraft() {
  if (!mode) return
  const design = toFile(page.values, DATA.sources, DATA.base)
  for (const [id, edit] of Object.entries(design.values)) {
    edit.original = sourceValue(id)
    edit.name = plainName(id)
  }
  const view = Object.fromEntries(viewFields.map(k => [k, page[k]]))
  const draft = { design, view, conflicts: page.conflicts, search: $('#query').value, scroll: $('#controls').scrollTop }
  const text = JSON.stringify(draft)
  sessionStorage.setItem(key, text)
  try {
    localStorage.setItem(lastDraft, text)
  } catch {}
}

export function restoreDraft() {
  if (!mode) return false
  const saved = sessionStorage.getItem(key) ?? (!location.hash ? localStorage.getItem(lastDraft) : null)
  const draft = JSON.parse(saved ?? 'null')
  if (!draft) return false
  const { design, view, conflicts } = draft
  for (const k of viewFields) if (Object.hasOwn(view, k)) page[k] = view[k]
  if (!stateOf(page.state)) page.state = 'asks'
  $('#query').value = draft.search
  const previous = { ...design.values, ...conflicts }
  for (const [id, edit] of Object.entries(previous)) {
    const { values, unknown, stale, review } = readValues({ [id]: edit }, DATA.sources)
    const valid = !unknown.length && !review.length && Object.hasOwn(values, id)
    const current = sourceValue(id)
    const changed = stale.length > 0 || !same(edit.original, current)
    if (valid && changed && same(edit.to, current)) continue
    if (valid) page.values[id] = edit.to
    if (!valid || changed) page.conflicts[id] = edit
  }
  requestAnimationFrame(() => {
    $('#controls').scrollTop = draft.scroll
  })
  return true
}

export function conflictRows(resolve) {
  const rows = []
  for (const [id, edit] of Object.entries(page.conflicts)) {
    const current = sourceValue(id)
    const available = Object.hasOwn(page.values, id)
    const name = el('strong', { title: id }, edit.name ?? plainName(id))
    const info = el(
      'span',
      {},
      'Was ' + edit.original + ' · ' + (current === undefined ? 'Removed' : 'Source ' + current) + ' · Mine ' + edit.to,
    )
    const row = el('div', {}, el('div', {}, name, info))
    if (available) row.append(btn('Keep mine', () => resolve(id, true)))
    row.append(btn(current === undefined ? 'Discard edit' : 'Use source', () => resolve(id, false)))
    rows.push(row)
  }
  $('#conflicts').replaceChildren(...rows)
}

export function watchSource({ pause, resume }) {
  if (!mode) return
  const status = $('#sourceStatus')
  let dragging = false
  let lastInput = 0
  addEventListener(
    'input',
    () => {
      lastInput = performance.now()
    },
    true,
  )
  addEventListener(
    'pointerdown',
    () => {
      dragging = true
    },
    true,
  )
  for (const type of ['pointerup', 'pointercancel', 'blur'])
    addEventListener(
      type,
      () => {
        dragging = false
      },
      true,
    )
  const editing = () =>
    dragging ||
    document.querySelector('dialog[open]') ||
    document.activeElement.matches(
      '#controls input[type="number"],#controls input[type="text"],input:invalid,textarea',
    ) ||
    performance.now() - lastInput < 1100
  async function poll() {
    try {
      const response = await fetch(location.pathname + '?revision', { cache: 'no-store' })
      if (!response.ok) throw Error()
      const { base, warning } = await response.json()
      if (base === DATA.base) status.textContent = warning
      else {
        status.textContent = 'Source updated. Refreshing after your edit…'
        if (!editing() && (await pause())) {
          try {
            if (!editing()) {
              saveDraft()
              location.reload()
              return
            }
          } catch {
            status.textContent = 'Could not preserve edits. Save a copy before refreshing.'
          }
          resume()
        }
      }
    } catch {
      status.textContent = 'Studio disconnected. Showing the last working preview.'
    }
    setTimeout(poll, 1200)
  }
  poll()
  addEventListener('pagehide', saveDraft)
}
