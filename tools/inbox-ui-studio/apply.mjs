import { join } from 'node:path'
import { readSettings, substitute } from './settings.mjs'
import { diff, fromFile, newText } from './src/source.js'

const [file, flag, ...rest] = process.argv.slice(2)
if (!file || rest.length || (flag && flag !== '--write')) {
  console.error('Usage: bun tools/inbox-ui-studio/apply.mjs inbox-ui-studio.json [--write]')
  process.exit(2)
}
const root = join(import.meta.dir, '..', '..')
const { sources, files } = await readSettings(root)
const { values, unknown, stale, review } = fromFile(await Bun.file(file).text(), sources)
if (unknown.length || stale.length || review.length) {
  for (const problem of review) console.error(problem)
  for (const name of unknown) console.error('Unknown setting or invalid value for ' + name)
  for (const name of stale) console.error('Source changed for ' + name)
  console.error('No changes written.')
  process.exit(1)
}
const patch = diff(values, sources)
console.log(patch || 'No changes.')
if (patch && flag === '--write') {
  const changed = new Map()
  for (const [path, source] of files) {
    const next = substitute(source, ({ key }) =>
      Object.hasOwn(values, key) ? newText(sources[key], values[key], values, sources) : undefined,
    )
    if (next !== source.text) changed.set(join(root, path), next)
  }
  for (const [path, text] of changed) await Bun.write(path, text)
  console.log('Applied the design to ' + changed.size + ' files.')
}
