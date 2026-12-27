import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { HostBinding } from '../bridge/binding'
import { readAgentFile } from '../bridge/preview-files'
import { previewFileRoute, previewTabRoute, runsScriptsIn } from '../bridge/preview-routes'
import { endPreview, openPreview, PREVIEW_TTL_MS, type Preview } from '../bridge/previews'

const ORIGIN = 'http://127.0.0.1:8877'
const binding = { source: 'codex' } as HostBinding
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 Version/26.2 Safari/604.1'
const CHROME_ON_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 CriOS/170.0 Safari/604.1'
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/170.0.0.0 Safari/537.36'

let folder = ''
let opened: Preview[] = []
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'inbox-previews-'))
  opened = []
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
  const preview = await openPreview(source, isInApp)
  opened.push(preview)
  return preview
}
const load = (preview: Preview, path: string, headers: Record<string, string>) =>
  previewFileRoute(new Request(`${ORIGIN}/api/previews/${preview.token}/${path}`, { headers }), ORIGIN)
const page = (preview: Preview, agent = CHROME) =>
  load(preview, 'files/', { 'sec-fetch-dest': 'iframe', 'user-agent': agent })
const beside = (preview: Preview, path: string, use = 'image') =>
  load(preview, `files/${path}`, { 'sec-fetch-dest': use })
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

test('a page’s script runs in the app and in a browser that closes WebRTC, and elsewhere by one choice', async () => {
  expect([CHROME, SAFARI, CHROME_ON_IPHONE].map(agent => runsScriptsIn(agent, false))).toEqual([true, false, false])
  expect([CHROME, SAFARI, CHROME_ON_IPHONE].map(agent => runsScriptsIn(agent, true))).toEqual([true, true, true])
  await put('page.html', '<button onclick="go()">')
  const inApp = await open('page.html')
  const inTab = await open('page.html', { isInApp: false })
  expect(policyOf(await page(inApp, SAFARI))).toContain("sandbox allow-scripts; script-src 'unsafe-inline'")
  expect(policyOf(await page(inTab, SAFARI)).includes('allow-scripts')).toBe(runsScriptsIn(SAFARI))
})

test('a preview ends after its time, and a reload says how to open it again', async () => {
  await put('page.html', 'hello')
  const preview = await open('page.html', { isInApp: false })
  const now = performance.now()
  const clock = spyOn(performance, 'now').mockReturnValue(now + PREVIEW_TTL_MS - 1000)
  expect((await page(preview)).status).toBe(200)
  clock.mockReturnValue(now + PREVIEW_TTL_MS + 1000)
  const late = await page(preview)
  const tab = await previewTabRoute(new Request(`${ORIGIN}/preview/${preview.token}`), ORIGIN)
  clock.mockRestore()
  expect(late.status).toBe(404)
  expect([tab?.status, await tab?.text()]).toEqual([404, expect.stringContaining('Open it again from its row')])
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
  const preview = await open('<page>.html', { isInApp: false })
  await Promise.all(names.map(name => beside(preview, name)))
  const get = async (part = '') =>
    (await previewTabRoute(
      new Request(`${ORIGIN}/preview/${preview.token}${part}`, { headers: { 'user-agent': CHROME } }),
      ORIGIN,
    )) ?? new Response()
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
  const preview = await open('plan.pdf', { isInApp: false })
  expect((await page(preview)).status).toBe(404)
  const file = await previewTabRoute(new Request(`${ORIGIN}/preview/${preview.token}/file`), ORIGIN)
  expect([file?.headers.get('content-type'), await file?.text()]).toEqual(['application/pdf', '%PDF-1.7 plan'])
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

test('a previews page opens only the option files its question recorded, each at its own address', async () => {
  await put('one.html', '<img src="one-only.png">')
  await Promise.all([put('two.png'), put('unrecorded.html'), put('one-only.png')])
  const choices = ['one.html', 'two.png', 'unrecorded.html'].map(name => ({ name, preview: join(folder, name) }))
  await put('previews.html', '<plaintext id="compare-data" hidden>' + JSON.stringify({ pick: 'one.html', choices }))
  const recorded = [join(folder, 'one.html'), join(folder, 'two.png')]
  const preview = await open('previews.html', { optionPreviews: recorded })
  const html = await (await page(preview)).text()
  const drawn = JSON.parse(html.slice(html.lastIndexOf('hidden>') + 7)).choices as Record<string, string>[]
  const [one, two, unrecorded] = drawn
  expect(unrecorded).toEqual({ name: 'unrecorded.html', elsewhere: join(folder, 'unrecorded.html') })
  const at = (address: string | undefined, use: string) => {
    const url = new URL(address ?? '', `${ORIGIN}/api/previews/${preview.token}/files/`)
    return previewFileRoute(new Request(url, { headers: { 'sec-fetch-dest': use } }), ORIGIN)
  }
  expect((await at(one?.shown, 'iframe')).status).toBe(200)
  expect((await at(one?.full, 'iframe')).status).toBe(200)
  expect((await at(two?.shown, 'image')).status).toBe(200)
  expect((await at(`${one?.shown}one-only.png`, 'image')).status).toBe(200)
  expect((await beside(preview, 'one-only.png')).status).toBe(404)
  endPreview(preview.token)
  expect((await at(one?.shown, 'iframe')).status).toBe(404)

  const agents = await open('previews.html')
  expect(await (await page(agents)).text()).not.toContain('"shown"')
})

test('without scripts, a page keeps its styles and loses every link and frame that could reach another server', async () => {
  const kept = '<link rel="stylesheet" href="a.css?b=1&amp;c=2"><link href=b.css rel=stylesheet /><p>café'
  const hiding = [
    '<link rel=preconnect href=//a.example>',
    '<LINK REL="DNS-Prefetch" href=//a.example>',
    '<link rel="&#112;reconnect" href=//a.example>',
    '<link/rel=preconnect href=//a.example>',
    '<link title=">" rel=preconnect href=//a.example>',
    `<link title=${String.fromCharCode(160)}"a rel=preconnect href=//a.example b">`,
    '<link rel=stylesheet rel=preconnect href=//a.example>',
    '<noscript><link rel=preconnect href=//a.example></noscript>',
    '<select><title></select><link rel=preconnect href=//a.example></title>',
  ]
  const frames = ['<iframe srcdoc="&lt;link rel=preconnect href=//a.example&gt;">', "<iframe SRCDOC = '&lt;p&gt;'>"]
  const written = [...hiding, ...frames, kept].join('')
  await put('page.html', written)
  await put('wide.html', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(written, 'utf16le')]))
  for (const name of ['page.html', 'wide.html']) {
    const preview = await open(name, { isInApp: false })
    const shown = await page(preview, SAFARI)
    const text = await shown.text()
    expect(shown.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(text).toEndWith(kept)
    expect(text.slice(0, -kept.length)).not.toMatch(/<link|[\s"]srcdoc/i)
    expect(await (await page(preview, CHROME)).text()).toBe(written)
  }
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
  const response = await page(preview)
  clock.mockRestore()
  expect(response.status).toBe(404)
})

test('a page that names thousands of files opens at once', async () => {
  await put('page.html', 'a.js '.repeat(1_000_000))
  const began = performance.now()
  await open('page.html')
  expect(performance.now() - began).toBeLessThan(2000)
})
