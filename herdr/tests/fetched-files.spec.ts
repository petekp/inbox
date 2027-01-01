import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  truncate,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type { Run } from '../../core/domain/gh'
import { previewPageText } from '../../core/domain/option-previews'
import { demoSession } from '../../core/view/demo'
import { FetchedFiles } from '../src/fetched-files'
import { AGENT, NOW } from './fixtures'

setDefaultTimeout(60_000)

const HC = [
  '#!/bin/sh',
  'echo call >> "$HC_LOG"',
  'calls=$(wc -l < "$HC_LOG")',
  'if [ -n "$HC_STOPS_AT" ] && [ "$calls" -ge "$HC_STOPS_AT" ]; then printf part; exit 1; fi',
  'shift 5',
  'exec "$@"',
].join('\n')

let folder = ''
let appHome = ''
let there = ''
let env: Record<string, string | undefined> = {}
const { TextEncoder: encoder } = globalThis

beforeEach(async () => {
  Reflect.deleteProperty(globalThis, 'TextEncoder')
  folder = await mkdtemp(join(tmpdir(), 'inbox-fetch-'))
  appHome = join(folder, 'here')
  there = join(folder, 'there')
  await Promise.all(['here', 'there', 'bin'].map(name => mkdir(join(folder, name))))
  await writeFile(join(folder, 'bin', 'hc'), HC, { mode: 0o755 })
  await writeFile(join(folder, 'calls'), '')
  env = { ...process.env, PATH: join(folder, 'bin') + ':' + process.env.PATH, HC_LOG: join(folder, 'calls') }
})
afterEach(async () => {
  globalThis.TextEncoder = encoder
  await rm(folder, { recursive: true })
})

const run: Run = async args => {
  const child = Bun.spawn([...args], { stdout: 'pipe', stderr: 'pipe', env })
  const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
  return { code: await child.exited, stdout, stderr }
}

const noAnswer: Run = async () => ({ code: 127, stdout: '', stderr: 'unreachable' })

const putThere = async (name: string, content: string | Uint8Array) => {
  await mkdir(dirname(join(there, name)), { recursive: true })
  await writeFile(join(there, name), content)
  return join(there, name)
}

const fetchesMade = async () => (await readFile(join(folder, 'calls'), 'utf8')).split('\n').length - 1

function fetching(path: string, { shows = [] as string[], runThere = run } = {}) {
  const files = new FetchedFiles({
    appHome: () => appHome,
    run,
    runOn: () => runThere,
    write: (to, text) => writeFile(to, text, { flag: 'wx' }),
  })

  return files.fetch({ machine: 'box', path, projectFolder: there, shows, stillRunning: () => undefined })
}

async function copyOf(path: string, options: Parameters<typeof fetching>[1] = {}) {
  const fetched = await fetching(path, options)
  if ('why' in fetched) throw new Error(fetched.why)
  return fetched.path
}

async function whyNot(path: string, options: Parameters<typeof fetching>[1] = {}) {
  const fetched = await fetching(path, options)
  if ('path' in fetched) throw new Error('it was fetched')
  return fetched.why
}

test('a file comes whole under its own name, for this user to read only', async () => {
  const bytes = new Uint8Array(9 * 1024 * 1024 + 7).map((_, i) => (i * 7) % 251)
  await putThere('docs/big plan.pdf', bytes)
  const copy = await copyOf('docs/big plan.pdf')
  expect(copy.startsWith(join(appHome, 'inbox', 'fetched'))).toBe(true)
  expect(copy.endsWith('/big plan.pdf')).toBe(true)
  expect(Buffer.compare(await readFile(copy), bytes)).toBe(0)
  expect((await stat(copy)).mode & 0o777).toBe(0o400)
  expect((await stat(join(appHome, 'inbox', 'fetched'))).mode & 0o777).toBe(0o700)
  expect(await readFile(await copyOf(await putThere('empty.txt', '')), 'utf8')).toBe('')
})

test('a second press takes an unchanged file from its copy, and a changed file or copy again', async () => {
  const path = await putThere('plan.md', 'first')
  const copy = await copyOf(path)
  expect(await copyOf(path)).toBe(copy)
  expect(await fetchesMade()).toBe(1)
  await writeFile(path, 'second')
  expect(await readFile(await copyOf(path), 'utf8')).toBe('second')
  expect(await fetchesMade()).toBe(2)
  await chmod(copy, 0o600)
  await writeFile(copy, 'edited')
  const later = new Date('2100-01-01')
  await utimes(copy, later, later)
  expect(await readFile(await copyOf(path), 'utf8')).toBe('second')
})

test('a page brings the files it and its styles name beside it, and nothing else', async () => {
  const outside = await putThere('private.png', 'private')
  await putThere('site/css/main.css', 'body { background: url("../img/back.png") } @font-face { src: url(type.woff2) }')
  await putThere('site/css/type.woff2', 'font')
  await putThere('site/img/back.png', 'back')
  await putThere('site/a b.png', 'spaced')
  await putThere('site/unnamed.png', 'unnamed')
  await putThere('site/.hidden.png', 'hidden')
  await putThere('site/notes.txt', 'notes')
  await symlink(outside, join(there, 'site', 'linked.png'))
  await symlink(there, join(there, 'site', 'up'))
  const names = [
    'a%20b.png',
    'gone.png',
    '../private.png',
    '%2e%2e/private.png',
    '.hidden.png',
    'linked.png',
    'up/private.png',
    'notes.txt',
    outside,
    '😀'.repeat(200) + 'a.png',
  ]
  const page = names.map(name => '<img src="' + name + '">').join('') + '<link href="css/main.css?v=1">'
  const copy = await copyOf(await putThere('site/index.html', page))
  const files = await readdir(dirname(copy), { recursive: true })
  expect(files.sort()).toEqual([
    'a b.png',
    'css',
    'css/main.css',
    'css/type.woff2',
    'img',
    'img/back.png',
    'index.html',
  ])
  expect(await readFile(join(dirname(copy), 'img/back.png'), 'utf8')).toBe('back')
})

test('a page built again with new names keeps only the files it names now', async () => {
  await putThere('site/chart-1.png', 'one')
  await putThere('site/chart-2.png', 'two')
  await putThere('site/logo.png', 'logo')
  await copyOf(await putThere('site/index.html', '<img src="chart-1.png"><img src="logo.png">'))
  const copy = await copyOf(await putThere('site/index.html', '<img src="chart-2.png"><img src="logo.png">'))
  expect((await readdir(dirname(copy))).sort()).toEqual(['chart-2.png', 'index.html', 'logo.png'])
})

test('a page built again takes a folder where a file was, and a file where a folder was', async () => {
  const page = (name: string) => putThere('site/index.html', `<script src="${name}"></script>`)
  const old = await putThere('site/a.js', 'file')
  await copyOf(await page('a.js'))
  await rm(old)
  await putThere('site/a.js/b.js', 'below')
  const copy = await copyOf(await page('a.js/b.js'))
  expect(await readFile(join(dirname(copy), 'a.js/b.js'), 'utf8')).toBe('below')
  await rm(old, { recursive: true })
  await putThere('site/a.js', 'file again')
  await copyOf(await page('a.js'))
  expect(await readFile(join(dirname(copy), 'a.js'), 'utf8')).toBe('file again')
})

test('files of one name from two folders have a copy each', async () => {
  const copies = await Promise.all(['Ab', 'BA'].map(async name => copyOf(await putThere(name + '/plan.md', name))))
  expect(await Promise.all(copies.map(copy => readFile(copy, 'utf8')))).toEqual(['Ab', 'BA'])
})

test('a folder, a program and a link out of its folder are not fetched, and the row says where they are', async () => {
  await mkdir(join(there, 'site'))
  expect(await whyNot('site')).toMatch(/^it is a folder on box, at \/.*\/site$/)
  await mkdir(join(there, 'Plan.app'))
  expect(await whyNot('Plan.app')).toMatch(/^it is an app on box, at \/.*\/Plan\.app$/)
  await chmod(await putThere('tool', 'x'), 0o755)
  expect(await whyNot('tool')).toMatch(/^it is a program on box, at \/.*\/tool$/)
  for (const name of ['Setup.PKG', 'walk.command ', 'screen.vncloc']) {
    await putThere(name, 'x')
    expect(await whyNot(name)).toContain('it is a program on box')
  }
  await putThere('private/plan.md', 'x')
  await symlink('../private/plan.md', join(there, 'site', 'plan.md'))
  expect(await whyNot('site/plan.md')).toContain('a link to a file outside its folder')
  await symlink('run-2.md', join(there, 'latest.md'))
  await putThere('run-2.md', 'the last run')
  expect(await readFile(await copyOf('latest.md'), 'utf8')).toBe('the last run')
})

test('each fetch that fails says why, and keeps the copy from before', async () => {
  const path = await putThere('plan.md', 'first')
  const copy = await copyOf(path)
  expect(await whyNot(path, { runThere: noAnswer })).toBe("box can't be reached")
  await writeFile(path, new Uint8Array(9 * 1024 * 1024))
  env = { ...env, HC_STOPS_AT: '3' }
  expect(await whyNot(path)).toBe('the connection to box stopped before all of it came')
  expect(await readFile(copy, 'utf8')).toBe('first')
  await truncate(path, 250 * 1024 * 1024)
  expect(await whyNot(path)).toMatch(/^it is 250 MB, and Inbox fetches files up to 100 MB\. It is on box at \//)
  await rm(path)
  expect(await whyNot(path)).toBe('it no longer exists on box')
  expect((await readdir(dirname(dirname(copy)))).sort()).toEqual(['files', 'states.json'])
})

test('a previews page shows the copies of the previews its question recorded, and only names the others', async () => {
  const first = await putThere('one/index.html', '<img src="a.png">')
  await putThere('one/a.png', 'a')
  const second = await putThere('two.png', 'two')
  const unrecorded = await putThere('three.png', 'three')
  const item = demoSession(NOW, AGENT).ledger.items.find(i => i.kind === 'question')
  if (!item) throw new Error('the demo has no question')
  const options = ['One', 'Two', 'Three', 'Gone']
  const gone = join(there, 'gone.png')
  const optionPreviews = { One: first, Two: second, Three: unrecorded, Gone: gone }
  const template = '<p>A template</p><plaintext id="compare-data" hidden>'
  const text = previewPageText(template, { ...item, points: undefined, options, optionPreviews })
  const copy = await copyOf(await putThere('state/previews.html', text), { shows: [first, second, gone] })
  const shown = await readFile(copy, 'utf8')
  expect(shown.startsWith(template)).toBe(true)
  const { choices } = JSON.parse(shown.slice(template.length)) as { choices: Record<string, string>[] }
  const named = (name: string) => choices.find(c => c.name === name)
  expect(await readFile(join(dirname(named('One')?.preview ?? ''), 'a.png'), 'utf8')).toBe('a')
  expect(await readFile(named('Two')?.preview ?? '', 'utf8')).toBe('two')
  expect(named('Two')?.preview?.startsWith(dirname(copy) + '/')).toBe(true)
  for (const [name, path] of [
    ['Three', unrecorded],
    ['Gone', gone],
  ] as const)
    expect([named(name)?.preview, named(name)?.elsewhere]).toEqual([undefined, path])
})

test('copies go after a day without a press', async () => {
  const old = await copyOf(await putThere('old.md', 'old'))
  const set = dirname(dirname(old))
  const longAgo = new Date(Date.now() - 25 * 60 * 60_000)
  await utimes(set, longAgo, longAgo)
  const kept = await copyOf(await putThere('new.md', 'new'))
  expect(await readdir(join(appHome, 'inbox', 'fetched'))).toEqual([dirname(dirname(kept)).split('/').at(-1) ?? ''])
})
