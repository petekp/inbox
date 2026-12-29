import { createVisualCopy } from '@petepetrash/munari/gpu'
import { Cell } from '../preview/cell.js'
import { el } from './workspace.js'

function landmark(cell, heading) {
  if (!heading) return 0
  const origin = cell.look === 'codex' ? 0 : cell.el.getBoundingClientRect().top
  const wanted = heading.toLowerCase()
  const nodes = [...cell.root.querySelectorAll('*')].filter(n => {
    const text = n.textContent.trim().toLowerCase()
    return n.getClientRects().length && text.startsWith(wanted) && text.length < wanted.length + 7
  })
  const match = nodes.at(-1)
  return match ? match.getBoundingClientRect().top - origin - cell.top : null
}

export async function projection(container, look, state, mode, values, probe) {
  const slot = el('div', { className: 'offstage' })
  const cell = new Cell({ look, state, mode, values: { ...values }, probe })
  slot.append(cell.el)
  container.append(slot)
  let disposed = false
  function close() {
    if (disposed) return
    disposed = true
    cell.close()
    slot.remove()
  }
  try {
    await cell.open()
    if (cell.errors.length || cell.missed.length) throw Error(cell.errors[0] || 'Missing ' + cell.missed[0])
    const height = Math.max(1, cell.height - cell.top)
    const marks = {
      top: 0,
      Questions: landmark(cell, 'Questions'),
      Tasks: landmark(cell, 'Tasks'),
      Findings: landmark(cell, 'Findings'),
    }
    function present(target, scale, offset = 0, duplicate = false) {
      const layer = el('div', { className: 'imageLayer' })
      layer.inert = true
      layer.style.height = height * scale + 'px'
      layer.style.top = offset * scale + 'px'
      target.append(layer)
      let surface
      if (duplicate) {
        const copy = createVisualCopy(cell.el)
        if (copy.refused) {
          layer.remove()
          return null
        }
        surface = copy.installIn(layer)
        layer.dataset.engine = 'munari'
      } else {
        // Moving a loaded iframe would reload it. Keep its original parent connected.
        surface = cell.el
        layer.remove()
        slot.className = 'imageLayer'
        slot.inert = true
        slot.style.height = height * scale + 'px'
        slot.style.top = offset * scale + 'px'
        if (!target.contains(slot)) throw Error('The preview needs its original container')
        slot.dataset.engine = 'native'
      }
      surface.style.transformOrigin = '0 0'
      surface.style.transform = 'translateY(' + -cell.top * scale + 'px) scale(' + scale + ')'
      return duplicate ? layer : slot
    }
    return { look, height, marks, present, close, cell }
  } catch (error) {
    close()
    throw error
  }
}
