import { $, el, page, DATA, named, settings, show, actionIcon } from './workspace.js'
import { LIVE, APPS } from '../preview/cell.js'
import { defaults } from '../preview/host.js'
import { GROUPS, unitLabel, projectColors } from './controls.js'
import { settingField } from './setting-field.js'
import { connectorKeys } from './source.js'

const areas = { core: 'Shared', herdr: 'Herdr', hooks: 'Claude', codex: 'Codex', omp: 'omp' }
const previewNames = key => LIVE.filter(look => DATA.reach[key].includes(look)).map(look => APPS[look].name)
const searchable = [...settings.values()].map(setting => {
  const { file, name, key, unit } = setting
  const area = areas[file.split('/')[0]]
  const words = [key, name, unit, area, ...DATA.reach[key], ...previewNames(key)].join(' ').toLowerCase()
  return { setting, area, words }
})

function filteredGroups(query) {
  const words = query.toLowerCase().split(/\s+/)
  const files = new Map()
  for (const entry of searchable) {
    if (!words.every(word => entry.words.includes(word))) continue
    const { setting, area } = entry
    const file = setting.file
    if (!files.has(file)) files.set(file, { id: file, name: area, filename: file.split('/').at(-1), values: [] })
    files.get(file).values.push(setting)
  }
  const groups = [...files.values()]
  return groups.sort(
    (a, b) => Number(b.name === 'Shared') - Number(a.name === 'Shared') || b.values.length - a.values.length,
  )
}

function focusedClient() {
  if (page.version === 'desktop') return 'desktop'
  if (page.version === 'parts' || page.version === 'states') return page.app
  if (page.version !== 'apps' || page.compare !== 'live') return null
  if (page.focused) return page.app
  return page.apps.length === 1 ? page.apps[0] : null
}

function clientGroups(groups, client) {
  const used = [],
    other = []
  for (const group of groups) {
    const values = group.values ?? group.modes[page.mode]
    const included = [],
      excluded = []
    for (const field of values) {
      if (!field || !DATA.reach[field.key]) continue
      const applicable = DATA.reach[field.key].includes(client)
      if (applicable) included.push(field)
      else excluded.push(field)
    }
    if (included.length) used.push({ ...group, values: included })
    if (excluded.length) other.push({ ...group, id: 'other-' + group.id, values: excluded })
  }
  return { used, other }
}

function clientControls(client) {
  const groups = [...GROUPS]
  const colors = projectColors(page.mode)
  const basics = GROUPS.find(g => g.id === 'color').modes[page.mode]
  const extra = colors.filter(s => !basics.some(b => b.key === s.key) && DATA.reach[s.key]?.includes(client))
  if (extra.length) groups.splice(2, 0, { id: 'moreColor', name: 'More colors', values: extra })
  if (client === 'herdr') {
    const index = groups.findIndex(group => group.id === 'space')
    const spacing = groups[index]
    groups[index] = { ...spacing, values: [...spacing.values, ...connectorKeys(DATA.sources).map(named)] }
  }
  if (client === 'omp')
    groups.unshift({
      id: 'cells',
      name: 'Cell spacing',
      values: [
        named('omp/src/panel-lines.ts#LEAD_CELLS'),
        named('omp/src/panel-entries.ts#PR_SECTION_AT'),
        named('core/view/goal-bar.ts#SEGMENT_GAP_CELLS'),
      ],
    })
  return groups
}

export function inspector({ setValue, finishEdit }) {
  const container = $('#controls')
  const query = $('#query')
  const footer = $('#scope')
  const clear = $('#clearQuery')
  let inspection
  let client = null
  let otherEdits
  let otherKeys = []
  let selected
  let fields = []
  const collapsed = new Set(['otherSpace', 'partSpace', 'appSpace', 'moreSpace', 'moreColor'])
  let deferred
  function inspect(view) {
    const nextClient = focusedClient()
    if (view === inspection && client === nextClient) return
    const updating = view && inspection?.highlight === view.highlight && client === nextClient
    client = nextClient
    inspection = view
    deferred?.abort()
    deferred = null
    if (!updating) {
      drawControls()
      container.scrollTop = 0
      return
    }
    const refresh = () => {
      deferred?.abort()
      deferred = null
      const focused = document.activeElement
      const id = container.contains(focused) && focused.closest('.setting')?.dataset.setting
      const type = focused.type
      const previous = selected
      drawControls()
      if (id) {
        const row = fields.find(field => field.row.dataset.setting === id)?.row
        const input = row?.querySelector('input[type="' + type + '"]')
        if (input) {
          const outside = row.closest('.otherClients')
          if (outside) outside.open = true
          row.closest('details').open = true
          input.focus({ preventScroll: true })
          row.scrollIntoView({ block: 'nearest' })
          return
        }
      }
      if (previous) scope(previous)
    }
    if (!container.querySelector('input[type="range"]:active, .scrubLabel:active')) return refresh()
    deferred = new AbortController()
    for (const event of ['pointerup', 'pointercancel']) {
      window.addEventListener(event, refresh, { signal: deferred.signal })
    }
  }
  function selectSetting(key, edit = false) {
    const find = () => fields.find(field => field.row.dataset.setting === key)?.row
    if (!find() && query.value) {
      query.value = ''
      drawControls()
    }
    if (!find() && edit) {
      query.value = key
      drawControls()
    }
    const row = find()
    if (!row) return
    const outside = row.closest('.otherClients')
    if (outside) outside.open = true
    row.closest('details').open = true
    row.scrollIntoView({ block: 'nearest' })
    scope(key)
    if (edit) {
      const input = row.querySelector('.readout input')
      input.focus({ preventScroll: true })
      input.select()
    }
  }
  function scope(key) {
    if (inspection && selected !== key) {
      for (const { row } of fields) row.classList.toggle('target', row.dataset.setting === key && inspection.has(key))
      inspection.highlight(key)
    }
    selected = key
    const setting = named(key)
    footer.hidden = !setting
    if (!setting) return
    const { constant, file, unit } = setting
    const base = defaults.get(key)
    const resetValue =
      Object.hasOwn(page.values, key) && base !== undefined
        ? 'Reset to ' + show(base) + (unit ? ' ' + unitLabel(unit, base) : '')
        : ''
    footer.replaceChildren(
      el('div', {}, el('code', {}, constant), el('span', {}, resetValue)),
      el('div', {}, file),
      el('div', { title: 'Previews where this setting has changed the display' }, previewNames(key).join(', ')),
    )
  }
  const actions = {
    setValue,
    finishEdit,
    scope: key => {
      if (key !== selected) scope(key)
    },
  }
  function group({ id, name, filename, values, modes }) {
    const title = el('span', { className: 'groupName' }, name, actionIcon('down'))
    const summary = el('summary', {}, title)
    if (filename) summary.append(el('span', { className: 'filename', title: id }, filename))
    else
      summary.append(
        el('span', { className: 'originalHeading' }, 'Original'),
        el('span', { className: 'nowHeading' }, 'Now'),
      )
    const details = el('details', { open: !collapsed.has(id) }, summary)
    details.dataset.key = id
    details.ontoggle = () => {
      if (!details.isConnected) return
      if (details.open) collapsed.delete(id)
      else collapsed.add(id)
    }
    for (const { key } of values ?? modes[page.mode]) {
      const setting = named(key)
      const suffix =
        filename && setting.mode && !setting.name.toLowerCase().includes(setting.mode) ? ' (' + setting.mode + ')' : ''
      const field = settingField(setting, actions, suffix)
      fields.push(field)
      details.append(field.row)
    }
    return details
  }
  function syncCount() {
    if (!otherEdits) return
    const count = otherKeys.filter(key => Object.hasOwn(page.values, key)).length
    const text = count ? count + (count === 1 ? ' edit' : ' edits') : ''
    if (otherEdits.textContent !== text) otherEdits.textContent = text
  }
  function scopedRows(groups, search) {
    const { used, other } = clientGroups(groups, client)
    const clientName = APPS[client].name
    const message = used.length ? 'Used by ' + clientName : 'No matches for ' + clientName
    const rows = [
      el('div', { className: 'usedBy', title: 'Settings used by this client across its pages' }, message),
      ...used.map(group),
    ]
    if (!other.length) return rows
    otherKeys = other.flatMap(g => g.values.map(s => s.key))
    otherEdits = el('span', { className: 'otherCount' })
    const title = el('span', { className: 'groupName' }, 'Other clients', actionIcon('down'))
    const summary = el('summary', { title: 'Settings that do not affect ' + clientName }, title, otherEdits)
    const drawer = el(
      'details',
      { className: 'otherClients', open: Boolean(search && !used.length) },
      summary,
      ...other.map(group),
    )
    rows.push(drawer)
    syncCount()
    return rows
  }
  function drawControls() {
    scope(null)
    const search = query.value.trim()
    clear.hidden = !query.value
    const visibleGroups = inspection?.groups ?? (client ? clientControls(client) : GROUPS)
    const groups = search ? filteredGroups(search) : visibleGroups
    if (!search && client && !inspection) {
      const shown = new Set(groups.flatMap(group => (group.values ?? group.modes[page.mode]).map(v => v?.key)))
      const edits = Object.keys(page.values).filter(k => !shown.has(k) && !DATA.reach[k].includes(client))
      if (edits.length) groups.push({ id: 'otherEdits', name: 'Other edits', values: edits.map(named) })
    }
    fields = []
    otherEdits = null
    otherKeys = []
    const rows = client && groups.length ? scopedRows(groups, search) : groups.map(group)
    if (!search && inspection?.message)
      rows.unshift(el('p', { className: 'empty', role: 'status' }, inspection.message))
    if (!rows.length) rows.push(el('p', { className: 'empty', role: 'status' }, 'No matching values.'))
    container.replaceChildren(...rows)
  }
  function syncControls(key) {
    for (const field of fields) if (!key || field.row.dataset.setting === key) field.sync()
    syncCount()
    if (selected) scope(selected)
  }
  function reveal(id) {
    if (query.value) {
      query.value = ''
      drawControls()
    }
    const section = container.querySelector('details[data-key="' + id + '"]')
    if (!section) return
    section.open = true
    section.scrollIntoView({ block: 'nearest' })
  }
  $('#reset').title = 'Reset all edits across clients'
  query.before(actionIcon('search'))
  clear.before(el('kbd', { ariaHidden: 'true' }, '/'))
  clear.append(actionIcon('clear'))
  clear.onclick = () => {
    query.value = ''
    drawControls()
    container.scrollTop = 0
    query.focus()
  }
  query.oninput = () => {
    drawControls()
    container.scrollTop = 0
  }
  query.onkeydown = e => {
    if (e.key === 'Escape' && query.value) {
      e.preventDefault()
      clear.click()
    }
  }
  return { drawControls, syncControls, scope, reveal, inspect, selectSetting }
}
