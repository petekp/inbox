import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Run } from '../../core/domain/gh'
import { iconOf, SpaceIcons } from '../src/space-icons'
import { liveTerminalOf } from '../src/terminal-records'

const run: Run = async (args, { cwd }) => {
  const p = Bun.spawn(args, { cwd, stderr: 'ignore' })
  const stdout = await new Response(p.stdout).text()
  return { code: await p.exited, stdout, stderr: '' }
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)
const PROJECT = { letter: 'H', name: 'harbor', label: 'harbor, asks: Which port?' }

let home = ''
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'space icons '))
  await mkdir(join(home, 'project-icons'))
})
afterEach(() => rm(home, { recursive: true }))

const iconsWith = (shared: Record<string, unknown>) =>
  new SpaceIcons({ shared: key => shared[key] }, { home: () => home, run })

const checked = async (icons: SpaceIcons, now: number) => {
  const tasks: Promise<void>[] = []
  const cx = { notify: () => undefined }
  icons.check({ spawn: (body: (to: typeof cx) => Promise<void>) => tasks.push(body(cx)) }, now)
  await Promise.all(tasks)
}
const pictureIn = (icons: SpaceIcons, space: string) => {
  const { picture, isReading } = iconOf({ space, ...PROJECT }, icons.drawInput())
  return isReading ? 'reading' : picture
}

test('a project shows its picture once it is read, and its letter for a missing, broken, huge or outside file', async () => {
  const files = { whole: PNG, 'two words': PNG, broken: PNG.subarray(0, 40), text: Buffer.from('not a picture') }
  for (const [name, bytes] of Object.entries(files)) await writeFile(join(home, 'project-icons', name + '.png'), bytes)
  await writeFile(join(home, 'project-icons', 'huge.png'), Buffer.concat([PNG, Buffer.alloc(300_000), PNG]))
  await writeFile(join(home, 'outside.png'), PNG)
  const names = [...Object.keys(files), 'huge', 'missing', '../outside']
  const icons = iconsWith({ 'space.icons': Object.fromEntries(names.map(n => [n, { picture: n + '.png' }])) })
  expect(pictureIn(icons, 'whole')).toBe('reading')

  await checked(icons, Date.now())
  expect(names.map(n => pictureIn(icons, n))).toEqual([
    'project-icons/whole.png',
    'project-icons/two words.png',
    null,
    null,
    null,
    null,
    null,
  ])
})

test('a picture that arrives later is read once the last try is 30 seconds old', async () => {
  const icons = iconsWith({ 'space.icons': { late: { picture: 'late.png' } } })
  await checked(icons, Date.now())
  await writeFile(join(home, 'project-icons', 'late.png'), PNG)
  await checked(icons, Date.now() + 10_000)
  expect(pictureIn(icons, 'late')).toBe(null)
  await checked(icons, Date.now() + 31_000)
  expect(pictureIn(icons, 'late')).toBe('project-icons/late.png')
})

test('a letter takes its Space’s color, the sidebar’s own where it has none, and none without that sidebar', () => {
  const sidebar = iconsWith({ 'space.icons': {}, 'space.colors': { green: 'ansi2' } }).drawInput()
  const colorOf = (space: string | null, draw = sidebar) => iconOf({ space, ...PROJECT }, draw).color
  expect([colorOf('green'), colorOf('other'), colorOf(null)]).toEqual(['ansi2', 'ansi6', null])
  expect(colorOf('green', iconsWith({}).drawInput())).toBe(null)
})

test('a terminal on another machine is in the Space this computer’s Herdr names by that machine', () => {
  const inSpace = (address: string) => liveTerminalOf({ address, labels: { 'herdr.space': 'sp1' } }).space
  expect([inSpace('t7'), inSpace('box-2/t7')]).toEqual(['sp1', 'box-2/sp1'])
  expect(liveTerminalOf({ address: 't7' }).space).toBe(null)
})
