// Fails when a branch renames, drops or retypes a field or label that docs/for-other-tools.md lists for other programs,
// and `format` gets no higher number. It compares the page with the one at the branch's merge base. A field whose type is a
// list of quoted values may gain a value.
//
// Usage: node scripts/check-listed-fields.mjs [<ref>]   the ref the branch left, origin/next by default

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PAGE = 'docs/for-other-tools.md'
const git = (...args) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8' })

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
const listed = typesIn(isListedThere ? git('show', `${base}:${PAGE}`) : '')
const now = typesIn(readFileSync(join(ROOT, PAGE), 'utf8'))
const broken = [...listed].filter(([name, type]) => !now.has(name) || !keepsType(type, now.get(name)))
const formatIn = types => Number(types.get('format')?.replaceAll('`', ''))
if (!Number.isInteger(formatIn(now))) {
  console.error(`${PAGE} gives \`format\` no whole number.`)
  process.exit(1)
}
const isNewFormat = formatIn(now) > formatIn(listed)

if (!isNewFormat && broken.some(([name]) => name !== 'format')) {
  for (const [name, type] of broken)
    console.error(
      `${PAGE} listed ${name} as ${type}, and now ${now.has(name) ? `as ${now.get(name)}` : 'does not list it'}.`,
    )
  console.error('Other programs read these. Put them back, or raise `format` in the page and in SessionSummary.')
  process.exit(1)
}
