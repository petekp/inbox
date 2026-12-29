import { defaults } from '../preview/host.js'
import { unitLabel } from './controls.js'
import { el, page, btn, now, original, show, actionIcon, trackDrag } from './workspace.js'

function rangeSettings(setting, value) {
  const { step, min, max, key } = setting
  const base = original(key)
  const normal = Number.isFinite(base) ? base : value
  const upper = Math.max(4, Math.ceil(normal * 3))
  const limit = step && setting.unit !== 'cells' ? max : Math.min(max, upper)
  const whole =
    Number.isInteger(min) &&
    Number.isInteger(normal) &&
    !['DESKTOP_ARM_GAP', 'DESKTOP_SEGMENT_GAP', 'DESKTOP_LINK_GAP_CELLS'].includes(setting.constant)
  const interval = step ?? (whole && Number.isInteger(value) ? 1 : 0.01)
  return { limit: Math.max(limit, value), interval }
}

function createValueInput(setting, id, name) {
  const { kind, min, max, step } = setting
  const type =
    kind === 'color'
      ? { type: 'text', pattern: '#[0-9a-fA-F]{6}', maxLength: 7, spellcheck: false, autocapitalize: 'off' }
      : { type: 'number', inputMode: 'decimal', min, max, step: step ?? 'any' }
  return el('input', { ...type, id, autocomplete: 'off', required: true, 'aria-label': name + ', exact value' })
}

function invalidMessage(setting) {
  if (setting.kind === 'color') return 'Enter a hex color like #3366CC.'
  const { min, max, step } = setting
  return 'Enter ' + min + ' to ' + max + (step ? ' in steps of ' + step : '') + '.'
}

function scrubLabel(label, range) {
  let dragged = false
  label.classList.add('scrubLabel')
  label.title = 'Drag to adjust. Click to type.'
  label.onclick = e => {
    if (dragged && e.detail) e.preventDefault()
  }
  label.onpointerdown = e => {
    if (range.disabled || !e.isPrimary || e.button !== 0) return
    dragged = false
    const start = range.valueAsNumber
    const step = Number(range.step)
    trackDrag(e, label, {
      move(point) {
        const steps = Math.trunc((point.clientX - e.clientX) / 3)
        if (!steps && !dragged) return
        dragged = true
        const before = range.value
        range.value = String(start + steps * step)
        if (range.value !== before) range.dispatchEvent(new Event('input', { bubbles: true }))
      },
      end() {
        if (dragged) range.dispatchEvent(new Event('change', { bubbles: true }))
      },
    })
  }
}

function positionRange(range, baseline) {
  const min = Number(range.min),
    span = Number(range.max) - min
  const fraction = n => Math.min(1, Math.max(0, (n - min) / span))
  const position = t => 'calc(' + 100 * t + '% + ' + (0.5 - t) + ' * var(--thumb))'
  const value = fraction(range.valueAsNumber)
  const origin = Number.isFinite(baseline) ? fraction(baseline) : value
  range.style.setProperty('--position', position(value))
  range.style.setProperty('--baseline', position(origin))
  range.classList.toggle('compareOrigin', Math.abs(value - origin) > 0.1)
}

export function settingField(setting, { setValue, finishEdit, scope }, suffix = '') {
  const { key, constant, kind, unit, min, max } = setting
  const color = kind === 'color'
  const id = 'field-' + key
  const name = setting.name + suffix
  const label = el('label', { htmlFor: id, title: constant }, name)
  const main = el('input', color ? { type: 'color' } : { type: 'range', min, max })
  main.setAttribute('aria-label', name)
  if (!color) scrubLabel(label, main)
  const field = createValueInput(setting, id, name)
  const readout = el('label', { className: 'readout' }, field, el('span', {}, unit))
  const error = el('div', { className: 'invalid', id: id + '-error', role: 'alert', hidden: true })
  const revert = btn(
    actionIcon('reset'),
    () => {
      finishEdit()
      setValue(key)
      finishEdit()
      field.focus({ preventScroll: true })
    },
    { className: 'revert', 'aria-label': 'Reset ' + name },
  )
  const source = el('span', { className: 'original' })
  const row = el('div', { className: 'setting' + (color ? ' color' : '') }, label, main, source, readout, revert, error)
  if (unit) row.dataset.unit = unit
  row.dataset.setting = key
  const activate = () => scope(key)
  row.onpointermove = activate
  row.addEventListener('focusin', activate)
  row.addEventListener('input', activate)
  function validation(message = '') {
    error.hidden = !message
    error.textContent = message
    if (message) {
      field.setAttribute('aria-invalid', 'true')
      field.setAttribute('aria-describedby', error.id)
    } else {
      field.removeAttribute('aria-invalid')
      field.removeAttribute('aria-describedby')
    }
  }
  function sync() {
    const value = now(key)
    const changed = Object.hasOwn(page.values, key)
    const baseline = original(key)
    const hasBaseline = color ? typeof baseline === 'string' : Number.isFinite(baseline)
    const differs = hasBaseline && baseline !== value
    source.textContent = differs && !color ? show(baseline) : ''
    source.title = hasBaseline ? 'Original ' + show(baseline) + (unit ? ' ' + unitLabel(unit, baseline) : '') : ''
    if (color) source.style.backgroundColor = differs ? baseline : 'transparent'
    source.classList.toggle('different', differs)
    if (differs) source.setAttribute('aria-label', source.title)
    else source.removeAttribute('aria-label')
    const units = unitLabel(unit, value)
    readout.lastElementChild.textContent = units
    const missing = color ? typeof value !== 'string' : !Number.isFinite(value)
    row.classList.toggle('edited', changed)
    row.classList.toggle('unavailable', missing)
    main.disabled = field.disabled = missing
    revert.hidden = !changed
    const inherited = defaults.get(key) ?? baseline
    const resetTo =
      inherited === undefined ? '' : ' to ' + show(inherited) + (unit ? ' ' + unitLabel(unit, inherited) : '')
    revert.title = 'Reset ' + name + resetTo
    revert.setAttribute('aria-label', revert.title)
    if (missing) {
      field.value = ''
      field.placeholder = '—'
      row.title = 'Open a preview that uses this value.'
      return
    }
    row.removeAttribute('title')
    if (!color) {
      const { limit, interval } = rangeSettings(setting, value)
      main.max = limit
      main.step = interval
      main.setAttribute('aria-valuetext', show(value) + (units ? ' ' + units : ''))
    }
    main.value = value
    if (!color) positionRange(main, baseline)
    if (document.activeElement !== field && error.hidden) field.value = show(value)
  }
  function restore() {
    validation()
    field.value = String(now(key))
  }
  main.oninput = () => {
    validation()
    setValue(key, color ? main.value : main.valueAsNumber)
  }
  main.onchange = finishEdit
  field.onfocus = () => {
    const value = now(key)
    field.value = String(value)
    field.select()
  }
  field.oninput = () => validation()
  field.onkeydown = e => {
    if (e.key === 'Escape') {
      e.preventDefault()
      restore()
      field.blur()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (field.validity.valid) field.blur()
      else validation(invalidMessage(setting))
    }
  }
  field.onchange = () => {
    if (!field.validity.valid) return
    const value = color ? field.value.toLowerCase() : field.valueAsNumber
    if (value !== now(key)) setValue(key, value)
    finishEdit()
  }
  field.onblur = () => {
    validation()
    field.value = show(now(key))
  }
  sync()
  return { row, sync }
}
