export const UNIT = 'core/view/layout.ts#SPACE_UNIT'
const unitIn = sources => Number(sources[UNIT]?.text)
export function newText(value, to, values = {}, sources = {}) {
  if (typeof to === 'string') return "'" + to + "'"
  const unit = values[UNIT] ?? unitIn(sources)
  if (/^([\d.]+ \* )?SPACE_UNIT$/.test(value.text) && Number.isInteger((to / unit) * 2) && to > 0)
    return to === unit ? 'SPACE_UNIT' : String(to / unit) + ' * SPACE_UNIT'
  return String(to)
}
export function toFile(values, sources, base) {
  const out = {}
  for (const key of Object.keys(values).sort()) out[key] = { from: sources[key]?.text ?? null, to: values[key] }
  return { inboxDesign: 1, base, values: out }
}

export const HERDR_STROKES = 'herdr/src/paint-strokes.ts'
const oldPosition = HERDR_STROKES + '#PATH_X'
const position = HERDR_STROKES + '#COLUMN_X'
const depth = HERDR_STROKES + '#PATH.depth'
export const PATH_MARK_CLEARANCE = 'core/view/layout.ts#PATH_MARK_CLEAR_PT'

export function connectorKeys(sources) {
  return Object.hasOwn(sources, position) ? [position] : [oldPosition, depth]
}

function settingKey(key, sources) {
  if (Object.hasOwn(sources, key)) return key
  if (key === oldPosition && Object.hasOwn(sources, position)) return position
  if (key === position && Object.hasOwn(sources, oldPosition)) return oldPosition
  return key
}

export function fromFile(json, sources, base) {
  const d = typeof json === 'string' ? JSON.parse(json) : json
  if (d?.inboxDesign !== 1 || !d.values || typeof d.values !== 'object' || Array.isArray(d.values))
    throw new Error('This file is not an Inbox UI Studio design.')
  if (!base || d.base !== base) {
    throw new Error('This design comes from a different source revision. Open it in its original Studio build.')
  }
  return readValues(d.values, sources)
}

export function readValues(entries, sources) {
  const values = {},
    unknown = [],
    stale = [],
    review = []
  for (const [savedKey, edit] of Object.entries(entries)) {
    const key = settingKey(savedKey, sources)
    if (key === depth && !Object.hasOwn(sources, key)) {
      review.push('Herdr now sets connector depth per row. Review the saved PATH.depth edit.')
      continue
    }
    if (key === PATH_MARK_CLEARANCE && !Object.hasOwn(sources, key)) {
      review.push('The new Status view no longer uses PATH_MARK_CLEAR_PT. Review this edit.')
      continue
    }
    if (key !== savedKey && Object.hasOwn(entries, key)) {
      review.push('The design contains both PATH_X and COLUMN_X. Keep one connector position.')
      continue
    }
    const source = sources[key]
    const value = edit?.to
    const isColor = typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
    const isNumber = typeof value === 'number' && Number.isFinite(value)
    const valid =
      Object.hasOwn(sources, key) &&
      (source.kind === 'color' ? isColor : isNumber && value >= source.min && value <= source.max)
    if (!valid) {
      unknown.push(key)
      continue
    }
    values[key] = value
    if (edit.from !== source.text) stale.push(key)
  }
  return { values, unknown, stale, review }
}
export function diff(values, sources) {
  const files = {}
  // Two values can share a line, so each line is changed from its end to its start.
  for (const [key, to] of Object.entries(values)) {
    const s = sources[key]
    if (s) ((files[s.file] ??= {})[s.line] ??= []).push({ ...s, now: newText(s, to, values, sources) })
  }
  return Object.entries(files)
    .sort()
    .map(([f, lines]) => {
      const parts = Object.entries(lines)
        .sort((a, b) => a[0] - b[0])
        .map(([n, all]) => {
          const code = all[0].code,
            now = all
              .sort((a, b) => b.col - a.col)
              .reduce((t, s) => t.slice(0, s.col) + s.now + t.slice(s.col + s.text.length), code)
          return now === code ? '' : '@@ -' + n + ' +' + n + ' @@\n-' + code + '\n+' + now
        })
        .filter(Boolean)
      return parts.length ? '--- a/' + f + '\n+++ b/' + f + '\n' + parts.join('\n') : ''
    })
    .filter(Boolean)
    .join('\n')
}
