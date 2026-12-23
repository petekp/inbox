import { expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webDistMissingMessage, webDistStaleWarning, webDistStatus } from '../bridge/web-dist'
import { HELPER_HEADER, VIEW_SCHEMA, VIEW_SCHEMA_HEADER } from '../wire-schema'
import { startFixture } from './fixture-server'

test('webDistStatus reports missing, ready, and stale web builds with clear rebuild commands', async () => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-web-dist-'))
  try {
    const appDir = join(root, 'exact')
    const coreViewDir = join(root, 'core/view')
    const distDir = join(appDir, 'dist')
    await mkdir(join(appDir, 'tools'), { recursive: true })
    await mkdir(coreViewDir, { recursive: true })
    await writeFile(join(appDir, 'app.ts'), 'export const x = 1\n')
    await writeFile(join(appDir, 'app.contract'), 'component App\n')
    await writeFile(join(appDir, 'tools/client-rules.ts'), 'export const y = 2\n')
    await writeFile(join(coreViewDir, 'rows.ts'), 'export const z = 3\n')

    expect(await webDistStatus(distDir, appDir, coreViewDir)).toEqual({ status: 'missing' })
    expect(webDistMissingMessage('https://mac.tail0000.ts.net:8443', false)).toContain(
      'API_BASE_URL=https://mac.tail0000.ts.net:8443 bun run build:web',
    )
    expect(webDistMissingMessage('http://127.0.0.1:8877', true)).toContain('bun run build:web')
    expect(webDistMissingMessage('http://127.0.0.1:8877', true)).not.toContain('API_BASE_URL=')

    await mkdir(distDir, { recursive: true })
    const indexPath = join(distDir, 'index.html')
    await writeFile(indexPath, '<!doctype html><html></html>')
    const now = Date.now()
    const older = new Date(now - 60_000)
    const newer = new Date(now + 10_000)
    await utimes(join(appDir, 'app.ts'), older, older)
    await utimes(join(appDir, 'app.contract'), older, older)
    await utimes(join(appDir, 'tools/client-rules.ts'), older, older)
    await utimes(join(coreViewDir, 'rows.ts'), older, older)
    await utimes(indexPath, new Date(now), new Date(now))

    expect(await webDistStatus(distDir, appDir, coreViewDir)).toEqual({ status: 'ready', indexFile: indexPath })

    await utimes(join(appDir, 'app.ts'), newer, newer)
    const stale = await webDistStatus(distDir, appDir, coreViewDir)
    expect(stale).toEqual({ status: 'stale', newerFile: 'exact/app.ts', indexFile: indexPath })
    if (stale.status !== 'stale') throw new Error('Expected stale status')
    expect(webDistStaleWarning(stale.newerFile, 'https://mac.tail0000.ts.net:8443', false)).toContain(
      'older than exact/app.ts',
    )
    expect(webDistStaleWarning(stale.newerFile, 'https://mac.tail0000.ts.net:8443', false)).toContain(
      'API_BASE_URL=https://mac.tail0000.ts.net:8443 bun run build:web',
    )

    await utimes(join(appDir, 'app.ts'), older, older)
    await writeFile(join(appDir, 'app.contract.d.ts'), 'export type X = number\n')
    await utimes(join(appDir, 'app.contract.d.ts'), newer, newer)
    expect(await webDistStatus(distDir, appDir, coreViewDir)).toEqual({ status: 'ready', indexFile: indexPath })

    await mkdir(join(appDir, 'modules/web'), { recursive: true })
    await writeFile(join(appDir, 'modules/web/index.js'), 'export function app() {}\n')
    await utimes(join(appDir, 'modules/web/index.js'), newer, newer)
    expect(await webDistStatus(distDir, appDir, coreViewDir)).toEqual({
      status: 'stale',
      newerFile: 'exact/modules/web/index.js',
      indexFile: indexPath,
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('server returns 503 on missing web dist, serves older builds, and enforces schema 426 and headers', async () => {
  const fixture = await startFixture()
  try {
    const home = await fetch(fixture.origin + '/')
    expect(home.status).toBe(503)
    expect(home.headers.get(HELPER_HEADER)).toBe('1')
    expect(await home.text()).toContain('bun run build:web')

    const distDir = join(fixture.root, 'unused-dist')
    await mkdir(distDir, { recursive: true })
    const indexPath = join(distDir, 'index.html')
    await writeFile(indexPath, '<!doctype html><html><body>Old web build</body></html>')
    const ancient = new Date(Date.now() - 86_400_000)
    await utimes(indexPath, ancient, ancient)

    const served = await fetch(fixture.origin + '/')
    expect(served.status).toBe(200)
    expect(await served.text()).toContain('Old web build')

    const current = await fetch(`${fixture.origin}/api/view?schema=${VIEW_SCHEMA}&session=${fixture.session}`)
    expect(current.status).toBe(200)
    expect(current.headers.get(HELPER_HEADER)).toBe('1')
    expect(current.headers.get(VIEW_SCHEMA_HEADER)).toBe(String(VIEW_SCHEMA))

    const gen1 = await fetch(`${fixture.origin}/api/view?session=${fixture.session}`)
    expect(gen1.status).toBe(200)
    expect(gen1.headers.get(VIEW_SCHEMA_HEADER)).toBe('1')

    const olderApp = await fetch(fixture.origin + '/api/view', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ schema: 2, session: fixture.session }),
    })
    expect(olderApp.status).toBe(426)
    expect(olderApp.headers.get(HELPER_HEADER)).toBe('1')
    expect(await olderApp.json()).toEqual({
      code: 'client-older',
      error: 'This Inbox app is older than the helper on your Mac. Update the app to reconnect.',
      supportedSchema: VIEW_SCHEMA,
    })

    const olderWeb = await fetch(fixture.origin + '/api/view', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-mode': 'cors' },
      body: JSON.stringify({ schema: 2, session: fixture.session }),
    })
    expect(olderWeb.status).toBe(426)
    expect(await olderWeb.json()).toEqual({
      code: 'client-older',
      error:
        'This Inbox page is older than the helper on your Mac. Reload this page. If that does not help, rebuild the web app on your Mac.',
      supportedSchema: VIEW_SCHEMA,
    })

    const newerClient = await fetch(fixture.origin + '/api/view', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ schema: VIEW_SCHEMA + 1, session: fixture.session }),
    })
    expect(newerClient.status).toBe(426)
    expect(await newerClient.json()).toEqual({
      code: 'helper-older',
      error: 'The Inbox helper on your Mac is older than this app. Update the helper to reconnect.',
      supportedSchema: VIEW_SCHEMA,
    })

    const newerClientUnknownField = await fetch(fixture.origin + '/api/view', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ schema: VIEW_SCHEMA + 1, session: fixture.session, futureField: ['x'] }),
    })
    expect(newerClientUnknownField.status).toBe(426)
    expect(await newerClientUnknownField.json()).toEqual({
      code: 'helper-older',
      error: 'The Inbox helper on your Mac is older than this app. Update the helper to reconnect.',
      supportedSchema: VIEW_SCHEMA,
    })

    const olderClientRetiredField = await fetch(fixture.origin + '/api/view', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ schema: 2, session: fixture.session, retiredField: true }),
    })
    expect(olderClientRetiredField.status).toBe(426)
    expect(await olderClientRetiredField.json()).toEqual({
      code: 'client-older',
      error: 'This Inbox app is older than the helper on your Mac. Update the app to reconnect.',
      supportedSchema: VIEW_SCHEMA,
    })

    const currentUnknownField = await fetch(fixture.origin + '/api/view', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ schema: VIEW_SCHEMA, session: fixture.session, unknownField: true }),
    })
    expect(currentUnknownField.status).toBe(400)
    expect(await currentUnknownField.json()).toEqual({ error: 'Unknown view field.' })
  } finally {
    await fixture.stop()
  }
})
