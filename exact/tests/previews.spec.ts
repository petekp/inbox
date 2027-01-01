import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { artifactResponse, keepDownload } from '../bridge/artifacts'
import type { HostBinding } from '../bridge/binding'
import { MOST_NAMES } from '../../core/domain/page-files'
import { readAgentFile } from '../bridge/preview-files'
import { previewFileRoute, previewTabRoute } from '../bridge/preview-routes'
import { endPreview, openPreview, PREVIEW_TTL_MS, type Preview } from '../bridge/previews'

const ORIGIN = 'http://127.0.0.1:8877'
const binding = { source: 'codex' } as HostBinding
let hasKey = true
const opener = { isInApp: true, isPaired: async () => hasKey }
let folder = ''
let opened: Preview[] = []
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'inbox-previews-'))
  opened = []
  hasKey = true
})
afterEach(async () => {
  for (const preview of opened) endPreview(preview.token)
  await rm(folder, { recursive: true, force: true })
})

async function put(path: string, content: string | Uint8Array = 'x') {
  await mkdir(dirname(join(folder, path)), { recursive: true })
  await writeFile(join(folder, path), content)
}
async function open(path: string, { isInApp = true, optionPreviews = null as string[] | null } = {}) {
  const source = { binding, path: join(folder, path), projectFolder: null, session: 'Garden', optionPreviews }
  const preview = await openPreview(source, { ...opener, isInApp })
  opened.push(preview)
  return preview
}
const load = (preview: Preview, path: string, headers: Record<string, string>) =>
  previewFileRoute(new Request(`${ORIGIN}/api/previews/${preview.token}/${path}`, { headers }), ORIGIN)
const page = (preview: Preview) => load(preview, 'files/', { 'sec-fetch-dest': 'iframe' })
const beside = (preview: Preview, path: string, use = 'image') =>
  load(preview, `files/${path}`, { 'sec-fetch-dest': use })
const keyedFile = (preview: Preview) =>
  previewTabRoute(new Request(`${ORIGIN}/preview/${preview.token}/file`), ORIGIN, opener)
const policyOf = (response: Response) => response.headers.get('content-security-policy') ?? ''

test('a page loads the files it and its styles name, and pictures in its own folder', async () => {
  await put('page.html', '<link href="styles/main.css"><img src="pictures/a%20b.png"><script src=app.js></script>')
  await put('styles/main.css', '@font-face{src:url(../fonts/ink.woff2)}')
  await Promise.all(['pictures/a b.png', 'fonts/ink.woff2', 'app.js', 'made-by-script.png'].map(path => put(path)))
  const preview = await open('page.html')
  expect((await beside(preview, 'fonts/ink.woff2', 'font')).status).toBe(404)
  expect((await beside(preview, 'styles/main.css', 'style')).status).toBe(200)
  for (const [path, use] of [
    ['pictures/a%20b.png', 'image'],
    ['fonts/ink.woff2', 'font'],
    ['app.js', 'script'],
    ['made-by-script.png', 'image'],
  ] as const)
    expect([path, (await beside(preview, path, use)).status]).toEqual([path, 200])
})

test('a page cannot load a file it does not name, or one outside its folder, hidden, linked or of another kind', async () => {
  const names = [
    '../outside.png',
    '.hidden.png',
    '.private/a.png',
    'linked.png',
    'linked-folder/a.png',
    'notes.txt',
    'data.json',
  ]
  await put('site/page.html', names.map(name => `<img src="${name}">`).join(''))
  await Promise.all(['outside.png', 'other/a.png', 'site/.hidden.png', 'site/.private/a.png'].map(path => put(path)))
  await Promise.all(
    ['site/notes.txt', 'site/data.json', 'site/unnamed.js', 'site/deep/unnamed.png'].map(path => put(path)),
  )
  await symlink(join(folder, 'outside.png'), join(folder, 'site/linked.png'))
  await symlink(join(folder, 'other'), join(folder, 'site/linked-folder'))
  const preview = await open('site/page.html')
  const asked = [
    ...names,
    '..%2Foutside.png',
    '%2e%2e/outside.png',
    join(folder, 'outside.png'),
    'unnamed.js',
    'deep/unnamed.png',
  ]
  for (const path of asked) expect([path, (await beside(preview, path)).status]).toEqual([path, 404])
})

test('a folder people keep other things in offers only the pictures its page names', async () => {
  await put('page.html', '<img src="named.png">')
  await mkdir(join(folder, '.git'))
  await Promise.all([put('named.png'), put('unnamed.png')])
  const preview = await open('page.html')
  expect((await beside(preview, 'named.png')).status).toBe(200)
  expect((await beside(preview, 'unnamed.png')).status).toBe(404)
  await rm(join(folder, '.git'), { recursive: true })
  expect((await readAgentFile(binding, join(folder, 'page.html'), null)).isOwnFolder).toBe(true)
  const inHome = join(homedir(), `.inbox-preview-check-${process.pid}.txt`)
  await writeFile(inHome, 'x')
  const read = await readAgentFile(binding, inHome, null).finally(() => rm(inHome))
  expect(read.isOwnFolder).toBe(false)
})

const TEMPORARY_IN_CAPITALS = tmpdir().toUpperCase()
test.if(existsSync(TEMPORARY_IN_CAPITALS))('a folder is the same one in any letter case', async () => {
  const name = `inbox-preview-check-${process.pid}.txt`
  await writeFile(join(tmpdir(), name), 'x')
  const read = await readAgentFile(binding, join(TEMPORARY_IN_CAPITALS, name), null).finally(() =>
    rm(join(tmpdir(), name)),
  )
  expect(read.isOwnFolder).toBe(false)
})

test('the keyless address answers a page only in a frame, and a file only as part of a page', async () => {
  await put('page.html', '<img src="a.png">')
  await put('a.png')
  const preview = await open('page.html')
  for (const use of ['document', 'empty', 'object', 'embed', 'worker', ''])
    for (const path of ['frame', 'files/', 'files/a.png']) {
      const response = await load(preview, path, use === '' ? {} : { 'sec-fetch-dest': use })
      expect([use, path, response.status]).toEqual([use, path, 404])
    }
  expect((await load(preview, 'files/a.png', { 'sec-fetch-dest': 'iframe' })).status).toBe(404)
  expect((await load(preview, 'option', { 'sec-fetch-dest': 'iframe' })).status).toBe(404)
  const post = new Request(`${ORIGIN}/api/previews/${preview.token}/files/`, {
    method: 'POST',
    headers: { 'sec-fetch-dest': 'iframe' },
  })
  expect((await previewFileRoute(post, ORIGIN)).status).toBe(404)
})

test('every answer seals its page: no Inbox origin, no network and no other address', async () => {
  await put('page.html', '<p>hello')
  await put('a.png')
  const preview = await open('page.html')
  const own = `${ORIGIN}/api/previews/${preview.token}/files/`
  const shown = await page(preview)
  const allowed = policyOf(shown)
    .split('; ')
    .filter(rule => rule.includes('//'))
    .flatMap(rule => rule.split(' ').slice(1))
  expect(new Set(allowed.filter(source => source.includes('//')))).toEqual(new Set([own]))
  expect(policyOf(shown)).not.toContain('connect-src')
  const answers = [
    shown,
    await load(preview, 'frame', { 'sec-fetch-dest': 'iframe' }),
    await beside(preview, 'a.png'),
    await beside(preview, 'none.png'),
  ]
  for (const answer of answers) {
    expect(policyOf(answer)).toStartWith("default-src 'none'; base-uri 'none'; form-action 'none'; sandbox")
    expect(policyOf(answer)).not.toContain('allow-same-origin')
    expect(answer.headers.get('connection-allowlist')).toBe('(response-origin)')
    expect(answer.headers.get('x-content-type-options')).toBe('nosniff')
    expect(answer.headers.get('referrer-policy')).toBe('no-referrer')
    expect(answer.headers.get('cache-control')).toBe('no-store')
  }
})

test('a page’s own script runs, sealed', async () => {
  await put('page.html', '<button onclick="go()">')
  const shown = await page(await open('page.html'))
  expect(policyOf(shown)).toContain("sandbox allow-scripts; script-src 'unsafe-inline'")
})

test('a script file beside a page is off where the page could send out what the file holds', async () => {
  await put('page.html', '<script src="config.js"></script>')
  await put('config.js', 'window.held = 1')
  const safari = 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Version/26.2 Safari/604.1'
  const chromeOnIphone = 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 CriOS/170.0 Safari/604.1'
  const chrome = (version: number) => `Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/${version}.0.0.0 Safari/537.36`
  const noted = expect.stringContaining('script files are off')
  for (const [isInApp, agent, status, text] of [
    [true, safari, 200, ''],
    [false, safari, 404, noted],
    [false, chromeOnIphone, 404, noted],
    [false, '', 404, noted],
    [false, chrome(158), 404, noted],
    [false, chrome(159), 200, ''],
  ] as const) {
    const preview = await open('page.html', { isInApp })
    const headers = { 'sec-fetch-dest': 'script', 'user-agent': agent }
    const script = await load(preview, 'files/config.js', headers)
    const note = await previewTabRoute(new Request(`${ORIGIN}/preview/${preview.token}/note`), ORIGIN, opener)
    expect([agent, script.status, await note?.json()]).toEqual([agent, status, { text }])
  }
})

test('in Safari a page loads its style files, which bring in nothing from outside its folder or another site', async () => {
  const outside = ['../outside.css', '../outside.png', '../outside.woff2', '/api/view.css', '//example.com/a.css']
  await put('site/page.html', '<link rel="stylesheet" href="styles/main.css">')
  await put('site/styles/main.css', '@import "more.css"; @import "../../outside.css"; @import "../held.js";')
  const urls = outside.map(name => `url("${name.replace('../', '../../')}")`).join()
  await put('site/styles/more.css', `@import "https://example.com/a.css"; a{background:${urls},url(../leaf.png)}`)
  await Promise.all(
    ['outside.css', 'outside.png', 'outside.woff2', 'site/held.js', 'site/leaf.png'].map(path => put(path)),
  )
  const preview = await open('site/page.html', { isInApp: false })
  const safari = 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Version/26.2 Safari/604.1'
  const status = async (path: string, use: string) =>
    (await load(preview, `files/${path}`, { 'sec-fetch-dest': use, 'user-agent': safari })).status
  expect(await status('styles/main.css', 'style')).toBe(200)
  expect(await status('styles/more.css', 'style')).toBe(200)
  expect(await status('leaf.png', 'image')).toBe(200)
  expect(await status('held.js', 'script')).toBe(404)
  for (const name of outside) expect([name, await status(encodeURIComponent(name), 'style')]).toEqual([name, 404])
  const own = `${ORIGIN}/api/previews/${preview.token}/files/`
  const policy = policyOf(await page(preview))
  for (const rule of [
    "default-src 'none'",
    `style-src 'unsafe-inline' ${own}`,
    `font-src ${own} data:`,
    `img-src ${own} data: blob:`,
  ])
    expect(policy.split('; ')).toContain(rule)
})

test('a preview ends after its time, and a reload says how to open it again', async () => {
  await put('page.html', 'hello')
  const preview = await open('page.html')
  const now = performance.now()
  const clock = spyOn(performance, 'now').mockReturnValue(now + PREVIEW_TTL_MS - 1000)
  try {
    expect((await page(preview)).status).toBe(200)
    clock.mockReturnValue(now + PREVIEW_TTL_MS + 1000)
    const late = await page(preview)
    const tab = await previewTabRoute(new Request(`${ORIGIN}/preview/${preview.token}`), ORIGIN, opener)
    expect(late.status).toBe(404)
    expect([tab?.status, await tab?.text()]).toEqual([404, expect.stringContaining('Open it again from its row')])
  } finally {
    clock.mockRestore()
  }
})

test('the ninth open preview ends the oldest', async () => {
  await put('page.html', 'hello')
  const previews = []
  for (let count = 0; count < 9; count++) previews.push(await open('page.html'))
  const statuses = await Promise.all(previews.map(async preview => (await page(preview)).status))
  expect(statuses).toEqual([404, ...Array.from({ length: 8 }, () => 200)])
})

test('the tab names the file and its session, and says how many files were left out', async () => {
  const names = Array.from({ length: 102 }, (_, index) => `p${index}.png`)
  await put('<page>.html', names.map(name => `<img src="${name}">`).join(''))
  const preview = await open('<page>.html')
  await Promise.all(names.map(name => beside(preview, name)))
  const get = async (part = '') =>
    (await previewTabRoute(new Request(`${ORIGIN}/preview/${preview.token}${part}`), ORIGIN, opener)) ?? new Response()
  const tab = await get()
  const html = await tab.text()
  expect(html).toContain('<h1>&lt;page&gt;.html</h1><p>Page from Garden</p>')
  expect(html).toContain('sandbox="allow-scripts"')
  expect(policyOf(tab)).toContain("frame-ancestors 'none'")
  expect(tab.headers.get('cross-origin-opener-policy')).toBe('same-origin')
  expect(await (await get('/note')).json()).toEqual({ text: '2 files were too large or too many to show.' })
}, 30000)

test('a PDF opens only behind the key', async () => {
  await put('plan.pdf', '%PDF-1.7 plan')
  const preview = await open('plan.pdf')
  expect((await page(preview)).status).toBe(404)
  const file = await keyedFile(preview)
  expect([file?.headers.get('content-type'), await file?.text()]).toEqual(['application/pdf', '%PDF-1.7 plan'])
})

test('the iPhone’s own viewer gets a picture, and no SVG, page or text', async () => {
  await Promise.all(['shot.png', 'drawing.svg', 'page.html', 'notes.txt', 'plan.pdf'].map(path => put(path)))
  const picture = await keyedFile(await open('shot.png'))
  expect([picture?.headers.get('content-type'), await picture?.text()]).toEqual(['image/png', 'x'])
  for (const path of ['drawing.svg', 'page.html', 'notes.txt', 'plan.pdf'])
    expect([path, (await keyedFile(await open(path)))?.status]).toEqual([path, 404])
})

test('a download ends when the device that opened it is removed', async () => {
  await put('plan.zip', new Uint8Array([0, 255, 1]))
  const id = keepDownload(await open('plan.zip')).slice('/api/artifacts/'.length)
  expect((await artifactResponse(id)).status).toBe(200)
  hasKey = false
  expect((await artifactResponse(id)).status).toBe(404)
})

test('media can be read in parts', async () => {
  await put('page.html', '<video src="clip.mp4">')
  await put('clip.mp4', '0123456789')
  const preview = await open('page.html')
  const read = (range: string) => load(preview, 'files/clip.mp4', { 'sec-fetch-dest': 'video', range })
  const part = await read('bytes=2-4')
  expect([part.status, part.headers.get('content-range'), await part.text()]).toEqual([206, 'bytes 2-4/10', '234'])
  expect((await read('bytes=20-')).status).toBe(416)
})

test('a preview opens only recorded options, each at its own address', async () => {
  await put('one.html', '<img src="one-only.png">')
  await Promise.all([put('two.png'), put('unrecorded.html'), put('one-only.png')])
  const choices = ['one.html', 'two.png', 'unrecorded.html'].map(name => ({ name, preview: join(folder, name) }))
  await put('previews.html', '<plaintext id="compare-data" hidden>' + JSON.stringify({ pick: 'one.html', choices }))
  const preview = await open('previews.html', { optionPreviews: choices.slice(0, 2).map(c => c.preview) })
  const html = await (await page(preview)).text()
  const [one, two, unrecorded] = JSON.parse(html.slice(html.lastIndexOf('hidden>') + 7)).choices as Record<
    string,
    string
  >[]
  expect(unrecorded).toEqual({ name: 'unrecorded.html', elsewhere: join(folder, 'unrecorded.html') })
  const at = (address: string | undefined, use: string) => {
    if (!address) throw new Error('Missing preview URL')
    const url = new URL(address, `${ORIGIN}/api/previews/${preview.token}/files/`)
    return previewFileRoute(new Request(url, { headers: { 'sec-fetch-dest': use } }), ORIGIN)
  }
  expect((await at(one?.shown, 'iframe')).status).toBe(200)
  expect((await at(one?.full, 'iframe')).status).toBe(200)
  expect((await at(two?.shown, 'image')).status).toBe(200)
  expect((await at(`${one?.shown}one-only.png`, 'image')).status).toBe(200)
  expect((await beside(preview, 'one-only.png')).status).toBe(404)
  endPreview(preview.token)
  expect((await at(one?.shown, 'iframe')).status).toBe(404)

  const source = await (await page(await open('previews.html'))).text()
  expect(source).toContain('one.html')
  expect(source).not.toContain('"shown"')
})

test('a page in an older encoding keeps its letters', async () => {
  await put('declared.html', Buffer.from([...Buffer.from('<meta charset="shift_jis">'), 0x93, 0xfa]))
  await put('plain.html', Buffer.from('café', 'latin1'))
  expect(await (await page(await open('declared.html'))).text()).toEndWith('日')
  expect(await (await page(await open('plain.html'))).text()).toBe('café')
})

test('a folder swapped for another one under an open page offers nothing', async () => {
  await put('site/page.html', '<script src=k.js></script><img src=a.png>')
  await Promise.all(['site/a.png', 'other/k.js'].map(path => put(path)))
  const preview = await open('site/page.html')
  expect((await beside(preview, 'a.png')).status).toBe(200)
  await rename(join(folder, 'site'), join(folder, 'first'))
  await symlink(join(folder, 'other'), join(folder, 'site'))
  expect((await beside(preview, 'k.js', 'script')).status).toBe(404)
})

test('an address ends after its time even when the Mac slept through it', async () => {
  await put('page.html')
  const preview = await open('page.html')
  const clock = spyOn(Date, 'now').mockReturnValue(Date.now() + PREVIEW_TTL_MS)
  const response = await page(preview).finally(() => clock.mockRestore())
  expect(response.status).toBe(404)
})

test('a page with a long script still loads its files, and one that names too many says so', async () => {
  const noteOf = async (preview: Preview) => {
    const note = await previewTabRoute(new Request(`${ORIGIN}/preview/${preview.token}/note`), ORIGIN, opener)
    return ((await note?.json()) as { text: string }).text
  }
  await put('script.html', `<script>${'list.map(x);'.repeat(MOST_NAMES + 1)}</script><img src="art/a.png">`)
  await put('art/a.png')
  const long = await open('script.html')
  expect([(await beside(long, 'art/a.png')).status, await noteOf(long)]).toEqual([200, ''])
  await put('many.html', '<img src="b.png">'.repeat(MOST_NAMES + 1))
  expect(await noteOf(await open('many.html'))).toStartWith('This page names more files than Inbox reads')
})

const endings: [string, (preview: Preview) => void][] = [
  ['closing a page', preview => endPreview(preview.token)],
  ['removing the device that opened a page', () => (hasKey = false)],
]
test.each(endings)('%s drops the files still waiting to be read', async (_name, end) => {
  const names = Array.from({ length: 20 }, (_, index) => `p${index}.png`)
  await put('page.html', names.map(name => `<img src="${name}">`).join(''))
  await Promise.all(names.map(name => put(name)))
  const preview = await open('page.html')
  let release = () => {}
  const held = new Promise<boolean>(resolve => (release = () => resolve(true)))
  const holdReader = () => readAgentFile(binding, join(folder, 'page.html'), null, { isWanted: () => held })
  const reading = [holdReader(), holdReader()]
  const asked = names.map(name => beside(preview, name))
  try {
    const deadline = performance.now() + 2000
    while (preview.files.size < names.length) {
      if (performance.now() > deadline) throw new Error('The preview never queued all the files')
      await Bun.sleep(1)
    }
    end(preview)
  } finally {
    release()
    await Promise.all(reading)
  }
  const read = (await Promise.all(asked)).filter(({ status }) => status === 200)
  expect(read).toHaveLength(0)
})

test('a page that names thousands of files opens at once', async () => {
  await put('page.html', 'a.js '.repeat(1_000_000))
  const began = performance.now()
  await open('page.html')
  expect(performance.now() - began).toBeLessThan(2000)
})
