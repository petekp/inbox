// Writes hooks/compare-page.html from the parts in hooks/compare-page/. An agent builds a comparison by appending
// JSON to that one file, and Prettier cannot format it whole, since it ends in an open <plaintext> element. Each
// part is a file Prettier can check on its own, so the generator puts back the indent its tag gives it.
//
// It also writes core/domain/compare-page-start.ts, the page's length and hash, which tell a page made from it.
//
// Usage: node scripts/build-compare-page.mjs [--check]
//
// With --check, writes nothing and exits 1 when either file differs from what the parts build.

import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PAGE = join(ROOT, 'hooks', 'compare-page.html')
const START = join(ROOT, 'core', 'domain', 'compare-page-start.ts')
const PARTS = join(ROOT, 'hooks', 'compare-page')

const indented = (name, indent) =>
  readFileSync(join(PARTS, name), 'utf8')
    .replace(/\n$/, '')
    .split('\n')
    .map(line => (line === '' ? line : indent + line))
    .join('\n')

const page = [
  '<!doctype html>',
  '<!--',
  indented('instructions.txt', '  '),
  '-->',
  '<html lang="en">',
  '  <head>',
  '    <meta charset="utf-8" />',
  '    <meta name="viewport" content="width=device-width, initial-scale=1" />',
  '    <title>Comparison</title>',
  '    <style>',
  indented('styles.css', '      '),
  '    </style>',
  '    <script>',
  indented('script.js', '      '),
  '    </script>',
  '  </head>',
  '  <body>',
  indented('body.html', '    '),
  '    <plaintext id="compare-data" hidden>',
  '',
].join('\n')

const start = `// Written by scripts/build-compare-page.mjs.

/** How many bytes the comparison page template has, and their SHA-256. A page the inbox made starts with them. */
export const COMPARE_PAGE_START = {
  bytes: ${Buffer.byteLength(page)},
  sha256: '${createHash('sha256').update(page).digest('hex')}',
}
`

const built = [
  [PAGE, page],
  [START, start],
]

if (process.argv.includes('--check')) {
  const stale = built.filter(([path, text]) => readFileSync(path, 'utf8') !== text)
  for (const [path] of stale)
    console.error(`${relative(ROOT, path)} differs from its parts. Run: node scripts/build-compare-page.mjs`)
  if (stale.length > 0) process.exit(1)
} else {
  for (const [path, text] of built) writeFileSync(path, text)
}
