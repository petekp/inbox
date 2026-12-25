// Writes each host's copy of the skill that logs a fault in Inbox, from scripts/report-skill.md. Each copy names its app
// and the version in that host's manifest. omp shows a plugin's skill by its bare name, so its copy is `inbox-report`.
//
// Usage: node scripts/build-report-skill.mjs [--check]
//
// With --check, writes nothing and exits 1 when a copy differs from what the template builds.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const COPIES = [
  { path: 'skills/report/SKILL.md', name: 'report', app: 'Claude Code', manifest: '.claude-plugin/plugin.json' },
  {
    path: 'codex/plugin/skills/report/SKILL.md',
    name: 'report',
    app: 'Codex',
    manifest: 'codex/plugin/.codex-plugin/plugin.json',
  },
  { path: 'omp/skills/inbox-report/SKILL.md', name: 'inbox-report', app: 'omp', manifest: 'omp/package.json' },
  {
    path: 'antigravity/skills/report/SKILL.md',
    name: 'report',
    app: 'Antigravity',
    manifest: 'antigravity/package.json',
  },
]

const template = readFileSync(join(ROOT, 'scripts', 'report-skill.md'), 'utf8')
const isCheck = process.argv.includes('--check')
const stale = []

for (const { path, name, app, manifest } of COPIES) {
  const { version } = JSON.parse(readFileSync(join(ROOT, manifest), 'utf8'))
  const text = template.replaceAll('__NAME__', name).replaceAll('__APP__', app).replaceAll('__VERSION__', version)
  const target = join(ROOT, path)
  const isCurrent = existsSync(target) && readFileSync(target, 'utf8') === text
  if (isCurrent) continue
  if (isCheck) {
    stale.push(path)
  } else {
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, text)
  }
}

if (stale.length > 0) {
  for (const path of stale) console.error(`${path} differs from scripts/report-skill.md or its manifest's version.`)
  console.error('Run: node scripts/build-report-skill.mjs')
  process.exit(1)
}
