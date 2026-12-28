import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

import { tempDir } from './helpers'

const SCRIPT = resolve(fileURLToPath(import.meta.url), '../../../scripts/check-listed-fields.mjs')

const page = (rows: Record<string, string>) =>
  Object.entries(rows)
    .map(([name, type]) => `| \`${name}\` | ${type} | Text. |\n`)
    .join('')

type Page = string | Record<string, string>
const textOf = (rows: Page) => (typeof rows === 'string' ? rows : page(rows))

function checkAfter(t: TestContext, was: Page | null, is: Page) {
  const root = tempDir()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'docs'))
  mkdirSync(join(root, 'scripts'))
  copyFileSync(SCRIPT, join(root, 'scripts/check-listed-fields.mjs'))
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args])
  git('init', '-q', '-b', 'base')
  if (was) writeFileSync(join(root, 'docs/for-other-tools.md'), textOf(was))
  git('add', '.')
  git('commit', '-q', '-m', 'base')
  writeFileSync(join(root, 'docs/for-other-tools.md'), textOf(is))

  return spawnSync(process.execPath, [join(root, 'scripts/check-listed-fields.mjs'), 'base'], { encoding: 'utf8' })
}

const LISTED = { format: '`1`', goal: 'string or null', kind: '`"task"`' }

test('a branch may add a field or a value, and list the page for the first time', t => {
  assert.equal(checkAfter(t, LISTED, { ...LISTED, kind: '`"task"` or `"stop"`', name: 'string' }).status, 0)
  assert.equal(checkAfter(t, null, LISTED).status, 0)
})

test('a renamed, retyped or dropped field needs a new format', t => {
  const { goal, ...others } = LISTED
  for (const is of [
    { ...others, aim: goal },
    { ...LISTED, goal: 'string' },
    { ...LISTED, kind: '`"stop"`' },
  ]) {
    const { status, stderr } = checkAfter(t, LISTED, is)
    assert.equal(status, 1)
    assert.match(stderr, /docs\/for-other-tools\.md listed (goal|kind) as /)
    assert.equal(checkAfter(t, LISTED, { ...is, format: '`2`' }).status, 0)
  }
  const { format, ...unnumbered } = LISTED
  assert.equal(checkAfter(t, LISTED, unnumbered).status, 1)
  assert.equal(checkAfter(t, LISTED, { ...others, format: 'number' }).status, 1)
  assert.equal(checkAfter(t, { ...LISTED, format: '`2`' }, { ...others, format }).status, 1)
})

test('links.json takes a new format of its own', t => {
  const pages = (links: Record<string, string>, summary = LISTED) =>
    `${page(summary)}\n## Which links work\n\n${page(links)}`
  const was = pages({ format: '`1`', found: 'number' })

  assert.equal(checkAfter(t, was, pages({ format: '`2`', count: 'number' })).status, 0)
  assert.equal(checkAfter(t, was, pages({ format: '`1`', count: 'number' })).status, 1)
  assert.equal(checkAfter(t, was, pages({ format: '`1`', count: 'number' }, { ...LISTED, format: '`2`' })).status, 1)
  assert.equal(checkAfter(t, was, page(LISTED)).status, 1)
})
