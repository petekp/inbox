// Fails when a branch renames, drops or retypes a field or label that docs/for-other-tools.md lists for other programs,
// and the `format` of that file gets no higher number. It compares the page with the one at the branch's merge base. A field
// whose type is a list of quoted values may gain a value. `links.json` has a number of its own.
//
// Usage: node scripts/check-listed-fields.mjs [<ref>]   the ref the branch left, origin/next by default

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PAGE = 'docs/for-other-tools.md'
const git = (...args) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8' })

const LINKS = '\n## Which links work'
/** The part on summaries and labels, and the part on `links.json`. */
const partsOf = page => {
  const at = page.indexOf(LINKS)
  return at === -1 ? [page, ''] : [page.slice(0, at), page.slice(at)]
}
const typesIn = page =>
  new Map([...page.matchAll(/^\| `([^`]+)` \| ([^|]+) \|/gm)].map(([, name, type]) => [name, type]))
const valuesOf = type => type.match(/"[^"]+"/g)

function keepsType(was, is) {
  const values = valuesOf(was)
  if (values === null) return was === is
  const kept = new Set(valuesOf(is))

  return values.every(value => kept.has(value))
}

const base = git('merge-base', process.argv[2] ?? 'origin/next', 'HEAD').trim()
const isListedThere = git('ls-tree', '--name-only', base, '--', PAGE).trim() !== ''
const was = partsOf(isListedThere ? git('show', `${base}:${PAGE}`) : '').map(typesIn)
const is = partsOf(readFileSync(join(ROOT, PAGE), 'utf8')).map(typesIn)
const formatIn = types => Number(types.get('format')?.replaceAll('`', ''))

for (const [i, file] of ['a summary', 'links.json'].entries()) {
  const [listed, now] = [was[i], is[i]]
  if (listed.size === 0 && now.size === 0) continue
  if (!Number.isInteger(formatIn(now))) {
    console.error(`${PAGE} gives the \`format\` of ${file} no whole number.`)
    process.exit(1)
  }
  const broken = [...listed].filter(
    ([name, type]) => name !== 'format' && !(now.has(name) && keepsType(type, now.get(name))),
  )
  if (broken.length === 0 || formatIn(now) > formatIn(listed)) continue
  for (const [name, type] of broken)
    console.error(
      `${PAGE} listed ${name} as ${type}, and now ${now.has(name) ? `as ${now.get(name)}` : 'does not list it'}.`,
    )
  console.error(
    `Other programs read these. Put them back, or raise the \`format\` of ${file} in the page and the code.`,
  )
  process.exit(1)
}
