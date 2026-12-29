import { $, DATA, el, page, stateOf, btn, picker, actionIcon, canvasWidth } from './workspace.js'
import { APPS, LIVE } from '../preview/cell.js'
import { STATES, FROM } from '../preview/states.js'
import { Box } from './box.js'

const groupLabels = {
  'Whole page': 'All pages',
  Question: 'All questions',
  Task: 'All tasks',
  Finding: 'All findings',
  'Goal and milestones': 'All goals',
  'Empty page': 'All empty pages',
}

export function appViews(render, refreshPlatforms) {
  const platforms = $('#platforms')
  const all = btn(
    'Show all',
    () => {
      page.apps = [...LIVE]
      page.includeStill = true
      refreshPlatforms()
    },
    { title: 'Show all platforms', 'aria-label': 'Show all platforms' },
  )
  const toggles = new Map()
  for (const look of [...LIVE, 'exact']) {
    const isStill = look === 'exact'
    const label = isStill ? 'Web / iOS still' : APPS[look].name
    const toggle = btn(
      label,
      () => {
        if (isStill) page.includeStill = !page.includeStill
        else page.apps = LIVE.filter(id => (id === look ? !page.apps.includes(id) : page.apps.includes(id)))
        refreshPlatforms()
      },
      { className: 'platform', title: APPS[look].truth },
    )
    toggles.set(look, toggle)
    platforms.append(toggle)
  }
  platforms.append(all)
  function comparison(choices) {
    const current = stateOf(page.state)
    const states = page.isWholePart ? choices.filter(s => s.part === current.part) : [current]
    const available = page.compare === 'live' && page.mode === 'dark' && states.some(s => DATA.stills[s.id])
    const showStill = available && page.includeStill
    const trigger = $('#clients')
    trigger.hidden = page.version !== 'apps' || page.focused || page.compare === 'overlay'
    for (const [look, button] of toggles) {
      const isStill = look === 'exact'
      button.hidden = isStill && page.compare !== 'live'
      const selected = isStill ? showStill : page.apps.includes(look)
      button.setAttribute('aria-pressed', String(selected))
      button.disabled = isStill ? !available : selected && page.apps.length === 1
      button.title = isStill && !available ? 'Available for full pages in Dark' : APPS[look].truth
    }
    const complete = page.apps.length === LIVE.length && (!available || showStill)
    all.disabled = complete
    const count = page.apps.length + Number(showStill)
    const label = complete ? 'All clients' : count === 1 ? APPS[page.apps[0]].name : count + ' clients'
    trigger.replaceChildren(el('span', {}, label), actionIcon('down'))
    trigger.setAttribute('aria-label', 'Visible clients, ' + label)
    if (page.focused) return { states, apps: [page.app] }
    return { states, apps: showStill ? [...page.apps, 'exact'] : page.apps }
  }
  function appPick() {
    const short = matchMedia('(max-width: 540px)').matches ? { desktop: 'Desktop', terminal: 'Terminal' } : {}
    return picker(
      'Preview app',
      LIVE.map(l => [l, short[l] ?? APPS[l].name]),
      page.app,
      look => {
        page.app = look
        page.picked = null
        render()
      },
      APPS[page.app].truth,
    )
  }
  function setState(id) {
    page.state = id
    page.picked = null
    if (page.version === 'states') page.version = 'parts'
    page.isWholePart = false
    render()
  }
  function drawTree(choices) {
    const tree = $('#tree')
    const groups = new Set([...tree.querySelectorAll('details[open]')].map(d => d.dataset.part))
    const initial = !tree.childElementCount
    const scroll = tree.scrollTop
    tree.replaceChildren()
    if (!page.focused || page.version !== 'apps') return
    for (const group of new Set(choices.map(s => s.part))) {
      const rows = choices.filter(s => s.part === group)
      const first = initial && (group === 'Question' || group === 'Whole page')
      const open = rows.some(s => s.id === page.state) || groups.has(group) || first
      const item = el('details', { open }, el('summary', {}, group))
      for (const s of rows) item.append(btn(s.name, () => setState(s.id), { ariaPressed: String(page.state === s.id) }))
      item.dataset.part = group
      tree.append(item)
    }
    tree.scrollTop = scroll
    tree.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' })
  }
  function switchFocus(look) {
    page.focused = Boolean(look)
    if (look) {
      page.app = look
      page.picked = null
      page.compareScale = page.scale
      page.scale = 'fit'
    } else page.scale = page.compareScale
    render()
    const target = look ? $('#back') : document.querySelector('[data-look="' + page.app + '"] .focusOne')
    target?.focus({ preventScroll: true })
  }
  function caption(look) {
    const app = APPS[look]
    const name = look === 'exact' ? 'iPhone and web · still' : app.name
    const details = el(
      'details',
      { className: 'info' },
      el('summary', { 'aria-label': 'About ' + app.name }, name),
      el('div', { className: 'pop' }, app.truth),
    )
    const header = el('figcaption', {}, details)
    if (look !== 'exact') {
      const label = 'Focus ' + app.name
      header.append(
        btn(actionIcon('focus'), () => switchFocus(look), { className: 'focusOne', title: label, 'aria-label': label }),
      )
    }
    return header
  }

  const boxOf = new WeakMap()
  function preview(look, state) {
    const figure = el('figure')
    figure.dataset.look = look
    if (!page.focused) figure.append(caption(look))
    const viewport = el('div', { className: 'viewport', 'aria-label': APPS[look].name })
    figure.append(viewport)
    if (look === 'exact') {
      viewport.append(el('img', { src: DATA.stills[state.id], alt: 'Fixed dark screenshot of iPhone and web' }))
    } else if (look === 'omp' && state.from === 'pointer') {
      viewport.append(el('p', { className: 'none' }, 'omp only accepts keys.'))
    } else {
      const box = new Box(look, state)
      boxOf.set(figure, box)
      viewport.append(box.el)
    }
    return figure
  }
  function updatePreviews({ states, apps, columns }, previousZoom = page.zoom) {
    const fit = page.scale === 'fit' && !page.focused && states.length === 1 && columns > 1
    const grids = $('#stage').querySelectorAll('.previews')
    for (const [index, state] of states.entries()) {
      const grid = grids[index]
      const existing = new Map([...grid.children].map(figure => [figure.dataset.look, figure]))
      for (const [look, figure] of existing) {
        if (apps.includes(look)) continue
        boxOf.get(figure)?.close()
        figure.remove()
      }
      const width = 400 * page.zoom
      grid.style.gridTemplateColumns = 'repeat(' + columns + ', ' + width + 'px)'
      grid.classList.toggle('fitGrid', fit)
      grid.style.gridTemplateRows = fit ? 'repeat(' + Math.ceil(apps.length / columns) + ', minmax(185px,1fr))' : ''
      for (const [i, look] of apps.entries()) {
        const figure = existing.get(look) ?? preview(look, state)
        if (!existing.has(look)) grid.insertBefore(figure, grid.children[i] ?? null)
        const viewport = figure.querySelector('.viewport')
        const image = viewport.querySelector(':scope > img')
        if (image) image.width = width
        const box = boxOf.get(figure)
        if (box?.cell) {
          const scroll = viewport.scrollTop
          box.place()
          if (fit && previousZoom !== page.zoom) viewport.scrollTop = (scroll * page.zoom) / previousZoom
        }
      }
    }
  }
  function clientPicker(withBack) {
    const group = el('div', { className: 'clientPicker', role: 'group', 'aria-label': 'Client' })
    if (withBack)
      group.append(
        btn(actionIcon('back'), () => switchFocus(null), {
          id: 'back',
          title: 'Return to comparison',
          'aria-label': 'Return to comparison',
          className: 'step',
        }),
      )
    group.append(appPick())
    return group
  }

  function statePicker(choices, current) {
    const step = by => () => {
      const i = choices.findIndex(s => s.id === page.state)
      setState(choices[(i + by + choices.length) % choices.length].id)
    }
    const label = s => (s.part === 'Whole page' ? s.name : s.part + ' / ' + s.name)
    const options = choices.map(s => [s.id, label(s)])
    const arrow = (icon, by, name) =>
      btn(actionIcon(icon), step(by), { className: 'step', 'aria-label': name, title: name })
    return el(
      'div',
      { className: 'statePicker', role: 'group', 'aria-label': 'State navigation' },
      arrow('previous', -1, 'Previous state'),
      picker('Preview state', options, current.id, setState, label(current)),
      arrow('next', 1, 'Next state'),
    )
  }

  function scopeButton(label, active, toggle) {
    return btn(label, toggle, {
      className: 'stateScope',
      ariaPressed: String(active),
      'aria-label': label,
      title: label,
    })
  }

  function drawNavigation() {
    const compare = page.version === 'apps'
    const inspect = page.version === 'parts' || page.version === 'states'
    const project = compare && page.compare === 'scene'
    const focused = compare && page.focused
    const keyboardOnly = (focused || inspect) && page.app === 'omp'
    let choices = STATES
    if (project) choices = STATES.filter(s => s.part === 'Whole page')
    else if (keyboardOnly) choices = STATES.filter(s => s.from !== 'pointer')

    const selected = stateOf(page.state)
    if (!choices.includes(selected)) {
      const match = project ? choices.find(s => s.tab === selected.tab) : choices.find(s => s.part === selected.part)
      page.state = match?.id ?? 'asks'
      page.picked = null
    }
    drawTree(choices)
    if (!compare && !inspect) return choices
    const current = stateOf(page.state)
    const bar = $('#bar')
    if (focused || inspect) bar.append(clientPicker(focused))
    bar.append(statePicker(choices, current))
    if (inspect) {
      const sheet = page.version === 'states'
      bar.append(
        scopeButton('All states', sheet, () => {
          page.version = sheet ? 'parts' : 'states'
          render()
        }),
      )
    } else if (page.compare === 'live' && groupLabels[current.part]) {
      bar.append(
        scopeButton(groupLabels[current.part], page.isWholePart, () => {
          page.isWholePart = !page.isWholePart
          render()
        }),
      )
    }
    return choices
  }

  function drawApps(comparison) {
    if (page.compare !== 'live') return
    const stage = $('#stage')
    for (const state of comparison.states) {
      if (page.isWholePart) stage.append(el('h2', {}, state.name))
      stage.append(el('div', { className: 'grid previews' }))
    }
    updatePreviews(comparison)
  }
  function layout(choices = STATES) {
    const { states, apps } = comparison(choices)
    const gap = parseFloat(getComputedStyle($('#stage')).getPropertyValue('--gap'))
    const width = canvasWidth()
    const fit = page.scale === 'fit'
    const minimum = fit ? 284 : page.scale * 400
    const max = Math.max(1, Math.floor((width + gap) / (minimum + gap)))
    const rows = Math.ceil(apps.length / max)
    const columns = Math.ceil(apps.length / rows)
    const perColumn = Math.floor((width - gap * (columns - 1)) / columns)
    const fitScale = page.version === 'apps' ? Math.min(1, perColumn / 400) : Math.min(0.8, width / 400)
    const overlayWidth = width >= 844 ? (width - 16) / 3 : width
    page.zoom = fit
      ? page.compare === 'overlay' && page.version === 'apps'
        ? Math.min(1, Math.floor(overlayWidth) / 400)
        : fitScale
      : page.scale
    return { states, apps, columns, choices, state: stateOf(page.state) }
  }
  function drawStates({ choices }) {
    const sheet = el('div', { className: 'sheet' })
    let part = ''
    for (const s of choices) {
      if (s.part !== part) {
        part = s.part
        sheet.append(el('h2', {}, part))
      }
      const name = btn(s.name, () => setState(s.id), {
        title: 'Inspect ' + s.name + ' · ' + FROM[s.from],
        'aria-label': 'Inspect ' + s.part + ' / ' + s.name,
        className: 'inspectState',
      })
      if (s.id === page.state) name.setAttribute('aria-current', 'true')
      sheet.append(el('figure', {}, el('figcaption', {}, name), new Box(page.app, s).el))
    }
    $('#stage').append(sheet)
  }
  return { drawApps, drawNavigation, layout, drawStates, updatePreviews }
}
