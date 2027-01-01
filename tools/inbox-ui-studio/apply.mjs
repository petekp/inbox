import { revision } from './revision.mjs'
import { join } from 'node:path'
import { readSettings, changes } from './settings.mjs'
import { diff, fromFile } from './src/source.js'

const [file, flag, ...rest] = process.argv.slice(2)
if (!file || rest.length || (flag && flag !== '--write')) {
  console.error('Usage: bun tools/inbox-ui-studio/apply.mjs inbox-ui-studio.json [--write]')
  process.exit(2)
}
const root = join(import.meta.dir, '..', '..')
const base = revision(root)
const { sources, files } = await readSettings(root)
const { values, unknown, stale, review } = fromFile(await Bun.file(file).text(), sources, base)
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
  const changed = changes(files, values, sources)
  if (revision(root) !== base) throw Error('Sources changed. No changes written.')
  for (const [path, text] of changed) await Bun.write(join(root, path), text)
  console.log('Applied the design to ' + changed.size + ' files.')
}
