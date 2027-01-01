import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { iconNameOf, projectIconRoute, refreshIcons } from '../bridge/space-icons'

const wide = (png: Buffer) => {
  const copy = Buffer.from(png)
  copy.writeUInt32BE(40_000, 16)
  return copy
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

let home = ''
let icons = ''
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'space icons '))
  icons = join(home, 'project-icons')
  await mkdir(icons)
})
afterEach(() => rm(home, { recursive: true }))

const ask = (path: string, method = 'GET') => projectIconRoute(new Request('http://127.0.0.1' + path, { method }))
const laterThanAnyRead = Number.MAX_SAFE_INTEGER
const readAgain = () => refreshIcons(async () => home, laterThanAnyRead)
const list = (pictures: Record<string, string>) =>
  writeFile(
    join(icons, 'icons.json'),
    JSON.stringify(Object.fromEntries(Object.entries(pictures).map(([id, picture]) => [id, { picture }]))),
  )

test('the helper serves only the whole pictures its sidebar lists, by a hash, and gives no name for the others', async () => {
  const files = {
    whole: PNG,
    broken: PNG.subarray(0, 40),
    text: Buffer.from('not a picture'),
    wide: wide(PNG),
    unlisted: PNG,
  }
  for (const [name, bytes] of Object.entries(files)) await writeFile(join(icons, name + '.png'), bytes)
  await writeFile(join(icons, 'huge.png'), Buffer.concat([PNG, Buffer.alloc(300_000), PNG]))
  await writeFile(join(home, 'outside.png'), PNG)
  await symlink(join(home, 'outside.png'), join(icons, 'link.png'))
  const others = ['broken', 'text', 'wide', 'huge', 'missing', '../outside', 'link']
  await list(Object.fromEntries(['whole', ...others].map(n => [n, n + '.png'])))
  await readAgain()

  expect(others.map(iconNameOf)).toEqual(others.map(() => ''))
  expect([iconNameOf('unlisted'), iconNameOf(null)]).toEqual(['', ''])
  const name = iconNameOf('whole') ?? ''
  expect(name).toMatch(/^[a-f0-9]{64}\.png$/)
  const served = ask('/api/project-icon/' + name.replace('.png', ''))
  expect(served?.headers.get('content-type')).toBe('image/png')
  expect(Buffer.from((await served?.arrayBuffer()) ?? new ArrayBuffer(0)).equals(PNG)).toBe(true)
  expect(ask('/api/project-icon/' + '0'.repeat(64))?.status).toBe(404)
  expect(ask('/api/project-icon/' + name.replace('.png', ''), 'POST')?.status).toBe(405)
  for (const path of ['whole.png', '..%2Foutside.png', '../icons.json'])
    expect(ask('/api/project-icon/' + path)).toBeNull()

  await rm(join(icons, 'whole.png'))
  await readAgain()
  expect(iconNameOf('whole')).toBe('')
})
