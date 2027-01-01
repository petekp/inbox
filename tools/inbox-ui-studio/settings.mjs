import { join } from 'node:path'
import { parsers } from 'prettier/plugins/typescript'
import settings from './settings.json' with { type: 'json' }
import { primary } from './src/controls.js'
import { newText, HERDR_STROKES, PATH_MARK_CLEARANCE } from './src/source.js'

function initializers(file, text) {
  const found = new Map()
  function visit(name, node) {
    if (!node) return
    if (node.type === 'TSAsExpression' || node.type === 'TSSatisfiesExpression') return visit(name, node.expression)
    if (node.type === 'ObjectExpression') {
      for (const prop of node.properties) {
        if (prop.type === 'Property' && !prop.computed)
          visit(name + '.' + (prop.key.name ?? prop.key.value), prop.value)
      }
      return
    }
    const [start, end] = node.range
    const line = node.loc.start.line
    const col = node.loc.start.column
    const code = text.slice(start - col).split('\n', 1)[0]
    found.set(name, { file, start, end, line, col, code, text: text.slice(start, end) })
  }
  const ast = parsers.typescript.parse(text, { filepath: file })
  for (const statement of ast.body) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
    if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') continue
    for (const { id, init } of declaration.declarations) if (id.type === 'Identifier') visit(id.name, init)
  }
  return found
}

export async function readSettings(root) {
  const strokeText = await Bun.file(join(root, HERDR_STROKES)).text()
  const strokes = initializers(HERDR_STROKES, strokeText)
  const oldPaths = !strokes.has('COLUMN_X') && strokes.has('PATH_X')
  const sources = {},
    reach = {},
    files = new Map()
  for (const [file, groups] of Object.entries(settings)) {
    const isStrokes = file === HERDR_STROKES
    const text = isStrokes ? strokeText : await Bun.file(join(root, file)).text()
    const nodes = isStrokes ? strokes : initializers(file, text)
    const values = []
    for (const [looks, names] of Object.entries(groups)) {
      const controls =
        isStrokes && oldPaths ? names.flatMap(name => (name === 'COLUMN_X' ? ['PATH_X', 'PATH.depth'] : name)) : names
      for (const name of controls) {
        const key = file + '#' + name
        if (!oldPaths && key === PATH_MARK_CLEARANCE) continue
        const node = nodes.get(name)
        if (!node && !primary.has(key)) continue
        if (!node || node.text.includes('\n')) throw new Error('Missing single-line initializer for ' + key)
        const color =
          /^['"]#[0-9a-f]{6}['"]$/i.test(node.text) ||
          /(?:^|_)(?:PALETTE|TONES)\.|^DESKTOP_(?:AGE|NEEDS_YOU)$/.test(name)
        const control = primary.get(key)
        const fraction = /SHARE|OPACITY|TITLE_TINT/.test(name)
        const positive = /LINE_PT$|ROW_PT$|CELL_PT$|CHARS_PER_CELL$|WIDEST_CHAR_PT$|^GRID$|\.epsilon$/.test(name)
        const min = control?.min ?? (positive ? 0.01 : 0)
        const max = control?.max ?? (fraction ? 1 : 512)
        sources[key] = { ...node, kind: color ? 'color' : 'number', min, max }
        reach[key] = looks.split(' ')
        values.push({ ...node, key })
      }
    }
    files.set(file, { text, values: values.sort((a, b) => b.start - a.start) })
  }
  for (const key of primary.keys()) if (!sources[key]) throw new Error('Missing control ' + key)
  return { sources, reach, files }
}
export function substitute({ text, values }, replacement) {
  for (const value of values) {
    const next = replacement(value)
    if (next !== undefined) text = text.slice(0, value.start) + next + text.slice(value.end)
  }
  return text
}

export function changes(files, values, sources) {
  const changed = new Map()
  for (const [path, source] of files) {
    const next = substitute(source, ({ key }) =>
      Object.hasOwn(values, key) ? newText(sources[key], values[key], values, sources) : undefined,
    )
    if (next !== source.text) changed.set(path, next)
  }
  return changed
}
