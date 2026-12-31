import { loadSavedNavigation, storeLeftAt, storeNavigation } from '../client-navigation'
import { pruneExpiredReceipts } from '../bridge/commands'
import { legacySubmissionId } from '../submission-id'
import { VIEW_SCHEMA } from '../wire-schema'
import { SCOPE_ALL_ID, VIEW_REQUEST_BYTES } from '../view-limits'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { access, mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadCachedInbox, loadCachedDirectory } from '../client-cache'
import { startFixture, type FixtureFetch } from './fixture-server'
import type { Result, Storage } from '../app.contract'

let root = '',
  origin = '',
  session = ''
let view: Result<'loadInbox'>
let read: FixtureFetch
let stopFixture = async () => {}
beforeAll(async () => {
  const fixture = await startFixture()
  ;({ root, origin, session, view, fetch: read } = fixture)
  stopFixture = fixture.stop
})
afterAll(() => stopFixture())

test('an Antigravity session that runs agy and published its inbox lists as active and loads its view', async () => {
  const fixture = await startFixture({ agent: 'antigravity' })
  try {
    const response = await fixture.fetch('/api/sessions')
    const data = (await response.json()) as { entries: { id: string; agent: string; state: string; reason: string }[] }
    const entry = data.entries.find(e => e.id === fixture.session)
    expect(entry).toMatchObject({ agent: 'Antigravity', state: 'active', reason: '' })
    expect(fixture.view.asks.length).toBeGreaterThan(0)
  } finally {
    await fixture.stop()
  }
})

test('a stopped Herdr session’s label counts the stop in its asks, as its ask count does', async () => {
  const fixture = await startFixture({ stopped: true })
  try {
    const data = (await (await fixture.fetch('/api/sessions')).json()) as {
      entries: { id: string; asks: number; attention: string }[]
    }
    const entry = data.entries.find(e => e.id === fixture.session)
    if (!entry) throw new Error('the stopped session is not listed')
    expect(entry.attention).toStartWith(`Asks ${entry.asks}`)
  } finally {
    await fixture.stop()
  }
})

test('saved views survive restart as read-only and never cross host or session boundaries', async () => {
  const cacheFile = join(root, 'client-views.json')
  const storage = () =>
    ({
      fs: {
        readFile: async () => new Uint8Array(await readFile(cacheFile)).buffer,
        atomicWriteFile: async (_uri: string, bytes: Uint8Array) => writeFile(cacheFile, bytes),
      },
    }) as unknown as Storage
  const live = { ...view, connected: true, readOnly: false, connectionState: 'connected' }
  const unavailable = async () => {
    throw new Error('Offline')
  }
  expect(await loadCachedInbox(storage(), origin, session, async () => live)).toEqual(live)
  const restored = await loadCachedInbox(storage(), origin, session, unavailable)
  expect(restored.asks).toEqual(live.asks)
  expect(restored).toMatchObject({ key: session, connected: false, readOnly: true, fresh: false, running: false })
  await expect(loadCachedInbox(storage(), origin + '/another-host', session, unavailable)).rejects.toThrow('Offline')
  await expect(loadCachedInbox(storage(), origin, 'f'.repeat(64), unavailable)).rejects.toThrow('Offline')
  const directory = await (await read('/api/sessions')).json()
  await loadCachedDirectory(storage(), origin, async () => directory)
  const sessions = await loadCachedDirectory(storage(), origin, unavailable)
  expect(sessions.entries.map(entry => entry.id)).toContain(session)
  expect(sessions.entries.map(entry => entry.id)).toEqual(directory.entries.map((entry: { id: string }) => entry.id))
  expect(sessions.entries.every(entry => !entry.fresh && entry.readOnly && entry.state === 'disconnected')).toBe(true)
  const reopened = { ...live, name: 'Reconnected session', rowVersion: 'new-view' }
  expect(await loadCachedInbox(storage(), origin, session, async () => reopened)).toEqual(reopened)
  expect((await loadCachedInbox(storage(), origin, session, unavailable)).name).toBe('Reconnected session')
  const denied = async () => {
    throw Object.assign(new Error('Access refused'), { status: 403 })
  }
  await expect(loadCachedInbox(storage(), origin, session, denied)).rejects.toThrow('Access refused')
  await expect(loadCachedDirectory(storage(), origin, denied)).rejects.toThrow('Access refused')
  const incompatible = await loadCachedInbox(storage(), origin, session, async () => {
    throw Object.assign(new Error('Method not allowed'), { status: 405 })
  })
  expect(incompatible).toMatchObject({ connected: false, readOnly: true })
  expect(incompatible.asks).toEqual(reopened.asks)
  expect(incompatible.failure).toContain('helper on your Mac is older')
  await expect(
    loadCachedInbox(storage(), origin + '/fresh-install', session, async () => {
      throw Object.assign(new Error('Method not allowed'), { status: 405 })
    }),
  ).rejects.toMatchObject({ reason: 'helper-version' })
  const shared = storage()
  const slowView = Promise.withResolvers<unknown>()
  const older = loadCachedInbox(shared, origin, session, () => slowView.promise)
  const latest = { ...live, name: 'After the second update', rowVersion: 'latest-view' }
  await loadCachedInbox(shared, origin, session, async () => latest)
  slowView.resolve(live)
  await older
  expect((await loadCachedInbox(storage(), origin, session, unavailable)).name).toBe(latest.name)
  const oversized = { ...directory, error: 'x'.repeat(4 * 1024 * 1024) }
  await loadCachedDirectory(shared, origin, async () => oversized)
  expect((await loadCachedInbox(shared, origin, session, unavailable)).name).toBe(latest.name)
  expect((await loadCachedDirectory(shared, origin, unavailable)).error.length).toBeLessThan(1000)
  const other = origin + '/other'
  const slow = Promise.withResolvers<unknown>()
  const prior = loadCachedInbox(shared, origin, session, () => slow.promise)
  const replacement = { ...live, name: 'Other host' }
  await loadCachedInbox(shared, other, session, async () => replacement)
  slow.resolve(reopened)
  await prior
  expect((await loadCachedInbox(shared, other, session, unavailable)).name).toBe('Other host')
  expect((await loadCachedInbox(storage(), other, session, unavailable)).name).toBe('Other host')
  await expect(loadCachedInbox(shared, origin, session, unavailable)).rejects.toThrow('Offline')
  await writeFile(cacheFile, '{broken')
  await expect(loadCachedInbox(storage(), origin, session, unavailable)).rejects.toThrow('Offline')
})

test('an upgrade leaves the removed demo for the previous real session without losing its place', async () => {
  const storage = {
    fs: {
      readFile: async (uri: string) => new Uint8Array(await readFile(join(root, uri.split('/').at(-1)!))).buffer,
      atomicWriteFile: async (uri: string, bytes: Uint8Array) => writeFile(join(root, uri.split('/').at(-1)!), bytes),
    },
  } as unknown as Storage
  const { earlier: _earlier, ...real } = {
    id: session,
    name: 'Real session',
    tab: 'prs',
    asksExpanded: 'i1',
    findsExpanded: '',
    reply: session + ':i1',
    asksTop: 40,
    findsTop: 0,
    statusTop: 0,
    prsTop: 75,
    folds: ['closed'],
    options: [],
    earlier: [],
    collapsed: [],
  }
  const sample = {
    ...real,
    earlier: ['issue'],
    id: 'f'.repeat(64),
    name: 'Sample Inbox',
    tab: 'asks',
    sample: true,
    returnSession: session,
  }
  const saved = { selected: sample.id, search: '', tab: 'asks', listTop: 20, places: [real, sample] }
  const path = join(root, 'navigation-v2.json')
  await writeFile(path, JSON.stringify(saved))
  const restored = await loadSavedNavigation(storage)
  expect(restored).toMatchObject({ selected: session, tab: 'prs', listTop: 20, places: [real] })
  await storeNavigation(storage, restored)
  expect(await loadSavedNavigation(storage)).toEqual(restored)
  await writeFile(path, JSON.stringify({ ...saved, places: [sample] }))
  expect(await loadSavedNavigation(storage)).toMatchObject({ selected: '', tab: 'sessions', places: [] })
})

test('a place saved before it had a time reads as left long ago, and saving its time changes nothing else', async () => {
  const place = {
    ...{ id: session, name: 'Release', tab: 'status', asksExpanded: '', findsExpanded: '', prsExpanded: '', reply: '' },
    ...{ asksTop: 0, findsTop: 0, statusTop: 0, prsTop: 0, folds: [], options: [], collapsed: [], collapses: [] },
  }
  const saved = { selected: session, search: '', tab: 'status', listTop: 0 }
  let text = JSON.stringify({ ...saved, places: [place] })
  const storage = {
    fs: {
      readFile: async () => new TextEncoder().encode(text).buffer,
      atomicWriteFile: async (_uri: string, bytes: Uint8Array) => {
        text = new TextDecoder().decode(bytes)
      },
    },
  } as unknown as Storage
  const old = await loadSavedNavigation(storage)
  expect(old.places).toMatchObject([{ tab: 'status', leftAt: 0 }])
  await storeLeftAt(storage, session, 1_700_000_000_000)
  await storeLeftAt(storage, 'another', 1)
  expect(await loadSavedNavigation(storage)).toEqual({
    ...old,
    places: old.places.map(p => ({ ...p, leftAt: 1_700_000_000_000 })),
  })
})

test('recovering an unknown Resume all operation leaves every stop in place', async () => {
  const f = await startFixture({ stopped: true })
  try {
    const url = new URL('/api/view', f.origin)
    url.searchParams.set('session', SCOPE_ALL_ID)
    url.searchParams.set('schema', String(VIEW_SCHEMA))
    const all = (await f.fetch(url.pathname + url.search).then(r => r.json())) as Result<'loadInbox'>
    const action = all.askGroups.find(g => g.id === 'api-error-stops')?.actions[0]
    if (!action) throw new Error('Expected Resume all')
    const before = await readFile(join(f.root, 'state.json'), 'utf8')
    const send = async (recover: boolean) =>
      f
        .fetch('/api/press', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            session: SCOPE_ALL_ID,
            key: action.key,
            operation: 'a'.repeat(32),
            text: '',
            recover,
            shownSince: 0,
          }),
        })
        .then(r => r.json()) as Promise<Result<'press'>>
    const refused = await send(true)
    expect(refused.state).toBe('refused')
    expect(await send(false)).toEqual(refused)
    expect(await readdir(join(f.root, 'receipts'))).toEqual([refused.id + '.json'])
    expect(await readFile(join(f.root, 'state.json'), 'utf8')).toBe(before)
  } finally {
    await f.stop()
  }
})

test('recovery never publishes a reply the helper did not previously accept', async () => {
  const row = view.asks.find(row => row.allActions.some(action => action.command === 'reply'))!
  const action = row.allActions.find(action => action.command === 'reply')!
  const before = JSON.parse(await readFile(join(root, 'state.json'), 'utf8')).remoteCommands
  const operation = '7'.repeat(32)
  const body = { session, key: action.key, text: 'Unsent reply', operation, shownSince: 0 }
  const recover = await read('/api/press', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...body, recover: true }),
  })
  const receipt = await recover.json()
  expect(receipt).toMatchObject({ ok: false, state: 'refused' })
  expect(receipt.error).toContain('not sent')
  const late = await read('/api/press', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  expect(await late.json()).toEqual(receipt)
  expect(await (await read('/api/receipt?id=' + receipt.id)).json()).toEqual(receipt)
  expect(JSON.parse(await readFile(join(root, 'state.json'), 'utf8')).remoteCommands).toEqual(before)
  const edited = await read('/api/press', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...body, operation: '8'.repeat(32), text: 'A deliberate new reply' }),
  })
  expect((await edited.json()).state).toBe('submitted')
})

test('a missing session has a durable final refusal instead of an unconfirmed send', async () => {
  const body = { session: 'e'.repeat(64), key: 'f'.repeat(64), text: '', operation: '9'.repeat(32), shownSince: 0 }
  const response = await read('/api/press', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const receipt = await response.json()
  expect(response.status).toBe(200)
  expect(receipt).toMatchObject({ ok: false, state: 'refused' })
  expect(await (await read('/api/receipt?id=' + receipt.id)).json()).toEqual(receipt)
})

test('a known local session can accept a press while unrelated discovery is stalled', async () => {
  const fixture = await startFixture()
  const release = join(fixture.root, 'release-discovery')
  let discovery: Promise<Response> | undefined
  let sending: Promise<Result<'press'>> | undefined
  try {
    const hc = join(fixture.root, 'bin', 'hc')
    const entered = join(fixture.root, 'discovery-entered')
    const script = await readFile(hc, 'utf8')
    const wait = `if(r.method==='machine.list'){await Bun.write(${JSON.stringify(entered)},'waiting');while(!await Bun.file(${JSON.stringify(release)}).exists())await Bun.sleep(10);}`
    await writeFile(hc, script.replace('const result=', wait + 'const result='))
    discovery = fixture.fetch('/api/sessions')
    for (
      let i = 0;
      i < 200 &&
      !(await access(entered).then(
        () => true,
        () => false,
      ));
      i++
    )
      await Bun.sleep(10)
    expect(
      await access(entered).then(
        () => true,
        () => false,
      ),
    ).toBe(true)
    const action = fixture.view.asks.flatMap(row => row.allActions).find(action => action.label === 'Explain')!
    sending = fixture
      .fetch('/api/press', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          session: fixture.session,
          key: action.key,
          text: '',
          operation: '6'.repeat(32),
          shownSince: 0,
        }),
      })
      .then(response => response.json())
    const result = await Promise.race([sending, Bun.sleep(3000).then(() => ({ state: 'blocked-on-discovery' }))])
    expect(result.state).toBe('submitted')
  } finally {
    await writeFile(release, 'continue')
    await discovery
    await sending?.catch(() => undefined)
    await fixture.stop()
  }
})

test('a deliberate legacy retry can replace a refusal without replaying during recovery', async () => {
  const fixture = await startFixture({ protocol: '1' })
  try {
    const action = fixture.view.asks.flatMap(row => row.allActions).find(action => action.label === 'Explain')!
    const body = { session: fixture.session, key: action.key, text: '', shownSince: 0 }
    const send = async (recover: boolean) =>
      (
        await fixture.fetch('/api/press', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...body, recover }),
        })
      ).json()
    const refused = await send(true)
    expect(refused.state).toBe('refused')
    expect(await send(true)).toEqual(refused)
    const retry = await send(false)
    expect(retry).toMatchObject({ state: 'submitted' })
  } finally {
    await fixture.stop()
  }
})

test('an interrupted Resume all expires without expiring a single session’s Resume', async () => {
  const dir = join(root, 'receipts')
  await mkdir(dir, { recursive: true })
  const old = Date.now() - 25 * 60 * 60_000
  const group = {
    ok: false,
    session: SCOPE_ALL_ID,
    state: 'unconfirmed',
    press: { action: 'resume', id: 'session' },
    error: 'Unknown',
  }
  const states = [
    { ...group, submittedAt: old },
    group,
    { ...group, submittedAt: Date.now() },
    { ...group, session, submittedAt: old },
  ]
  for (const [i, value] of states.entries()) {
    const id = String(i).repeat(64)
    const path = join(dir, id + '.json')
    await writeFile(path, JSON.stringify({ ...value, id }))
    if (i === 1) await utimes(path, new Date(old), new Date(old))
    const response = await read('/api/receipt?id=' + id)
    expect(response.status).toBe(200)
    const state = i < 2 ? 'expired' : 'unconfirmed'
    expect(await response.json()).toMatchObject({ ok: false, id, state })
    expect(JSON.parse(await readFile(path, 'utf8')).state).toBe(state)
  }
})

test('pruneExpiredReceipts removes old final receipts while keeping fresh and non-final ones', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'inbox-prune-receipts-'))
  try {
    const now = Date.now()
    const oldDate = new Date(now - 25 * 60 * 60_000)
    await writeFile(join(dir, 'old-confirmed.json'), JSON.stringify({ state: 'confirmed' }))
    await utimes(join(dir, 'old-confirmed.json'), oldDate, oldDate)
    await writeFile(join(dir, 'old-submitted.json'), JSON.stringify({ state: 'submitted' }))
    await utimes(join(dir, 'old-submitted.json'), oldDate, oldDate)
    await writeFile(join(dir, 'fresh-refused.json'), JSON.stringify({ state: 'refused' }))
    await pruneExpiredReceipts(dir, now)
    expect((await readdir(dir)).sort()).toEqual(['fresh-refused.json', 'old-submitted.json'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the first legacy retry replaces its expired refusal while the server prunes other old receipts', async () => {
  const fixture = await startFixture({ protocol: '1' })
  try {
    const action = fixture.view.asks.flatMap(row => row.allActions).find(action => action.label === 'Explain')
    if (!action) throw new Error('No Explain action in the fixture')
    const body = { session: fixture.session, key: action.key, text: '', shownSince: 0 }
    const id = await legacySubmissionId(action.key, '')
    const other = await legacySubmissionId(action.key, 'other')
    const dir = join(fixture.root, 'receipts')
    await mkdir(dir, { recursive: true })
    const old = new Date(Date.now() - 25 * 60 * 60_000)
    for (const key of [id, other]) {
      const path = join(dir, key + '.json')
      const refused = {
        id: key,
        ok: false,
        key: action.key,
        text: key === id ? '' : 'other',
        state: 'refused',
        error: 'Not sent',
      }
      await writeFile(path, JSON.stringify(refused))
      await utimes(path, old, old)
    }
    const press = async (recover: boolean) => {
      const response = await fixture.fetch('/api/press', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...body, recover }),
      })
      return response.json()
    }
    expect(await press(false)).toMatchObject({ id, state: 'submitted' })
    const deadline = performance.now() + 2000
    while ((await readdir(dir)).includes(other + '.json')) {
      if (performance.now() > deadline) throw new Error('The server did not prune the unrelated receipt')
      await Bun.sleep(10)
    }
    expect(await press(true)).toMatchObject({ id, state: 'submitted' })
  } finally {
    await fixture.stop()
  }
})

test('server rejects malformed asset paths with 400 and oversized press bodies with 413 JSON', async () => {
  const badPath = await read('/%E0%A4%A')
  expect(badPath.status).toBe(400)
  expect(await badPath.json()).toEqual({ error: 'Invalid path.' })

  const oversized = await read('/api/press', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'x'.repeat(VIEW_REQUEST_BYTES + 10) }),
  })
  expect(oversized.status).toBe(413)
  expect(await oversized.json()).toEqual({ error: 'The reply is too long.' })
})
