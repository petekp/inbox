// Fails when the plugin manifests give different versions, or when the
// Claude Code version range in .claude-plugin/plugin.json differs from the one the
// guide names. A release sets the version in each, and the Codex, omp and agy bundles
// take it from their own.
//
// Usage: node scripts/check-versions.mjs

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const GUIDE = 'docs/guide.md'
const MANIFESTS = [
  '.claude-plugin/plugin.json',
  'codex/plugin/.codex-plugin/plugin.json',
  'omp/package.json',
  'antigravity/package.json',
]

const manifests = MANIFESTS.map(path => ({ path, version: JSON.parse(readFileSync(join(ROOT, path), 'utf8')).version }))
const [first] = manifests
const differing = manifests.filter(m => m.version !== first.version)

if (differing.length > 0) {
  for (const m of differing)
    console.error(`${m.path} has version ${m.version}, and ${first.path} has ${first.version}.`)
  console.error('Give all manifests the same version.')
  process.exit(1)
}

const declared = JSON.parse(readFileSync(join(ROOT, '.claude-plugin/plugin.json'), 'utf8')).engines?.['claude-code']
const guideMinimum = /It needs Claude Code (\d+\.\d+\.\d+) or later/.exec(readFileSync(join(ROOT, GUIDE), 'utf8'))?.[1]

if (guideMinimum === undefined || declared !== `>=${guideMinimum}`) {
  console.error(
    `.claude-plugin/plugin.json has engines["claude-code"] ${JSON.stringify(declared)}, and ${GUIDE} says ${guideMinimum === undefined ? 'no minimum Claude Code version' : `Claude Code ${guideMinimum} or later`}.`,
  )
  console.error(`Make the line "It needs Claude Code X or later" in ${GUIDE} and the range ">=X" agree.`)
  process.exit(1)
}
