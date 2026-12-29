import { afterAll, beforeAll, expect, test } from 'bun:test'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Result } from '../app.contract'
import { hashOf } from '../bridge/devices'
import { openedBrowser, PRIVATE, SERVE_HEADERS, startFixture } from './fixture-server'

const TAB_LOAD = {
  'sec-fetch-site': 'cross-site',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
  accept: 'text/html',
}
const SAME_PAGE = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }
const SEALED = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' }

let fixture: Awaited<ReturnType<typeof startFixture>>
let press: URLSearchParams
function pressOf(label: string) {
  const row = fixture.view.asks.find(({ allActions }) => allActions.some(action => action.label === label))
  const action = row?.allActions.find(action => action.label === label)
  if (!row || !action) throw new Error(`The fixture has no ${label} button.`)
  return new URLSearchParams({ session: fixture.session, key: action.key, row: row.id, version: row.version })
}
beforeAll(async () => {
  fixture = await startFixture({ privateEntrance: PRIVATE })
  press = pressOf('Open sample-comparison.html')
})
afterAll(() => fixture.stop())

const send = (path: string, headers: Record<string, string>, init: RequestInit = {}) =>
  fetch(fixture.origin + path, { redirect: 'manual', ...init, headers })
async function openTab(opening = '1', cookie = fixture.cookie) {
  const response = await send(`/preview/open?${press}&opening=${opening}`, { ...TAB_LOAD, cookie })
  const tab = response.headers.get('location')
  expect(response.status).toBe(303)
  if (!tab || !/^\/preview\/[a-f0-9]{64}$/.test(tab)) throw new Error('Missing the preview redirect')
  return tab
}
const filesOf = (tab: string) => `${tab.replace('/preview/', '/api/previews/')}/files/`

test('a row’s file opens in a tab that needs the key, over a page that needs only its address', async () => {
  const tab = await openTab()
  for (const entrance of [{}, SERVE_HEADERS] as Record<string, string>[]) {
    expect((await send(tab, { ...entrance, ...TAB_LOAD, cookie: fixture.cookie })).status).toBe(200)
    for (const path of [tab, `${tab}/note`, `${tab}/file`]) expect((await send(path, entrance)).status).toBe(403)
    expect((await send(filesOf(tab), { ...entrance, ...SEALED })).status).toBe(200)
    expect((await send(filesOf(tab), { ...entrance, ...SEALED, origin: 'null' })).status).toBe(200)
    expect((await send(filesOf(tab), { ...entrance, ...SEALED, origin: 'https://evil.example' })).status).toBe(403)
    expect((await send(filesOf(tab), { ...entrance, ...SEALED }, { method: 'POST' })).status).toBe(403)
  }
  const stranger = { ...SERVE_HEADERS, ...SEALED, 'tailscale-user-login': 'other@example.com' }
  expect((await send(filesOf(tab), stranger)).status).toBe(403)
  expect((await send(filesOf(tab), { ...SEALED, host: 'evil.example' })).status).toBe(403)
})

test('a page cannot use what it knows to call the rest of the helper', async () => {
  const tab = await openTab()
  const token = tab.slice('/preview/'.length)
  for (const path of [
    '/api/sessions',
    '/api/view',
    '/api/local',
    '/api/file',
    '/api/opened',
    '/',
    `/api/previews/${token}`,
    `/api/previews/${token}/../../sessions`,
  ])
    for (const method of ['GET', 'POST'])
      expect([path, method, (await send(path, { ...SEALED, origin: 'null' }, { method })).status]).toEqual([
        path,
        method,
        403,
      ])
  expect((await send(tab, { origin: 'null' }, { method: 'DELETE' })).status).toBe(403)
})

test('only a browser’s own tab may say it comes from another site', async () => {
  const tab = await openTab()
  const load = (path: string, headers: Record<string, string>) => send(path, { cookie: fixture.cookie, ...headers })
  expect((await load(tab, { ...TAB_LOAD, 'sec-fetch-dest': 'iframe' })).status).toBe(403)
  expect((await load(tab, { ...TAB_LOAD, 'sec-fetch-mode': 'cors' })).status).toBe(403)
  expect((await load(`${tab}/note`, TAB_LOAD)).status).toBe(403)
  expect((await load(`${tab}/file`, TAB_LOAD)).status).toBe(404)
  expect((await load('/', TAB_LOAD)).status).toBe(403)
  expect((await load('/api/sessions', TAB_LOAD)).status).toBe(403)
})

test('the row learns that its tab opened, could not show the file, or never came', async () => {
  const opened = async (opening: string) => {
    const body = JSON.stringify({ key: press.get('key'), opening })
    const headers = { cookie: fixture.cookie, 'content-type': 'application/json' }
    return (await send('/api/opened', headers, { method: 'POST', body })).json()
  }
  await openTab('good')
  expect(await opened('good')).toEqual({ name: 'sample-comparison.html', error: '' })
  const changed = new URLSearchParams(press)
  changed.set('row', 'i1')
  await send(`/preview/open?${changed}&opening=changed`, { ...TAB_LOAD, cookie: fixture.cookie })
  expect(await opened('changed')).toEqual({ name: '', error: expect.stringContaining('This item changed') })
  expect(await opened('blocked')).toEqual({ name: '', error: expect.stringContaining('Allow pop-ups') })
}, 15000)

test('a press that copies a line and opens a file gives a browser both', async () => {
  const headers = { ...SAME_PAGE, cookie: fixture.cookie, 'content-type': 'application/json' }
  const press = Object.fromEntries(pressOf('Copy setup line and open sample-setup.txt'))
  const body = JSON.stringify({ ...press, operation: 'a'.repeat(32) })
  const work = (await (await send('/api/local', headers, { method: 'POST', body })).json()) as Result<'prepareLocal'>
  const [copy, tab] = work.effects
  expect([copy?.kind, copy?.value, tab?.kind]).toEqual(['copy', 'MODE=glance', 'tab'])
  const opened = await send(`${tab?.value}&opening=both`, { ...TAB_LOAD, cookie: fixture.cookie })
  expect(opened.status).toBe(303)
})

test('closing a preview ends its address', async () => {
  const tab = await openTab()
  expect((await send(tab, { cookie: fixture.cookie }, { method: 'DELETE' })).status).toBe(200)
  expect((await send(filesOf(tab), SEALED)).status).toBe(404)
})

test('a file no page can show is downloaded in the tab', async () => {
  await writeFile(join(fixture.root, 'sample-note.txt'), new Uint8Array([0, 255, 1]))
  const headers = { ...TAB_LOAD, cookie: fixture.cookie }
  const download = await send(`/preview/open?${pressOf('Open sample-note.txt')}&opening=1`, headers)
  expect(download.status).toBe(200)
  expect(download.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''sample-note.txt")
  expect(new Uint8Array(await download.arrayBuffer())).toEqual(new Uint8Array([0, 255, 1]))
})

test('an open page ends when its device is removed', async () => {
  const cookie = await openedBrowser(fixture.origin, fixture.root)
  const tab = await openTab('1', cookie)
  expect((await send(filesOf(tab), SEALED)).status).toBe(200)
  await rm(join(fixture.root, 'devices', hashOf(cookie.split('=')[1] ?? '') + '.json'))
  expect((await send(filesOf(tab), SEALED)).status).toBe(404)
})
