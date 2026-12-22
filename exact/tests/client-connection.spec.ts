import { expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Result, Storage } from '../app.contract'
import { loadCachedDirectory, loadCachedInbox } from '../client-cache'
import {
  appOlderError,
  classifyHttpFailure,
  classifyTransportFailure,
  ConnectionError,
  helperOlderError,
  isLocalOrigin,
  isPermanentDiscoveryRefusal,
  isTailnetOrigin,
} from '../client-connection'
import { VIEW_SCHEMA } from '../wire-schema'

const TAILNET = 'https://mac.tail0000.ts.net:8443'
const LOCAL = 'http://127.0.0.1:8877'

test('origin helpers distinguish tailnet, CGNAT, local, and generic hosts', () => {
  expect(isTailnetOrigin(TAILNET)).toBe(true)
  expect(isTailnetOrigin('https://100.100.5.12:8443')).toBe(true)
  expect(isTailnetOrigin('https://example.com')).toBe(false)
  expect(isTailnetOrigin(LOCAL)).toBe(false)
  expect(isLocalOrigin(LOCAL)).toBe(true)
  expect(isLocalOrigin('http://localhost:8877')).toBe(true)
  expect(isLocalOrigin(TAILNET)).toBe(false)
})

test('transport failure classifier separates Tailscale off, Mac asleep, device offline, helper down, and TLS errors', () => {
  const tailscaleOff = classifyTransportFailure(
    new TypeError('Failed to fetch — A server with the specified hostname could not be found.'),
    { origin: TAILNET, onLine: true },
  )
  expect(tailscaleOff.reason).toBe('tailscale-off')
  expect(tailscaleOff.message).toContain('Tailscale is connected')
  expect(tailscaleOff.message).not.toContain('TypeError')

  const macAsleep = classifyTransportFailure(new TypeError('Failed to fetch — The request timed out.'), {
    origin: TAILNET,
    onLine: true,
  })
  expect(macAsleep.reason).toBe('mac-unreachable')
  expect(macAsleep.message).toContain('Mac')
  expect(macAsleep.message).toContain('Wake')

  const macRefused = classifyTransportFailure(new TypeError('Failed to fetch — Could not connect to the server.'), {
    origin: TAILNET,
    onLine: true,
  })
  expect(macRefused.reason).toBe('mac-unreachable')

  const offline = classifyTransportFailure(
    new TypeError('Failed to fetch — The Internet connection appears to be offline.'),
    { origin: TAILNET, onLine: false },
  )
  expect(offline.reason).toBe('device-offline')
  expect(offline.message).toContain('offline')

  const localDown = classifyTransportFailure(new TypeError('Failed to fetch'), { origin: LOCAL, onLine: true })
  expect(localDown.reason).toBe('helper-down')
  expect(localDown.message).toContain("helper on your Mac isn't running")

  const browserTailnet = classifyTransportFailure(new TypeError('Failed to fetch'), { origin: TAILNET, onLine: true })
  expect(browserTailnet.reason).toBe('tailscale-off')
  expect(browserTailnet.message).toContain('Tailscale')

  const tls = classifyTransportFailure(new TypeError('Failed to fetch — An SSL error has occurred.'), {
    origin: TAILNET,
    onLine: true,
  })
  expect(tls.reason).toBe('tls-error')
})

test('HTTP failure classifier separates helper down (502/503/504), helper error, version mismatch, and access refused', () => {
  for (const status of [502, 503, 504]) {
    const down = classifyHttpFailure({ status, body: null, isHelperHeader: false, origin: TAILNET })
    expect(down.reason).toBe('helper-down')
    expect(down.message).toContain("isn't running")
  }

  const helper503 = classifyHttpFailure({
    status: 503,
    body: { error: 'Core socket unavailable.' },
    isHelperHeader: true,
    origin: TAILNET,
  })
  expect(helper503.reason).toBe('helper-error')
  expect(helper503.message).toContain('Core socket unavailable.')

  const helper500 = classifyHttpFailure({ status: 500, body: null, isHelperHeader: true, origin: TAILNET })
  expect(helper500.reason).toBe('helper-error')
  expect(helper500.message).toContain('HTTP 500')

  const reload = 'This Inbox page is older than the helper on your Mac. Reload this page.'
  const oldPage = classifyHttpFailure({
    status: 426,
    body: { code: 'client-older', supportedSchema: VIEW_SCHEMA, error: reload },
    isHelperHeader: true,
    origin: TAILNET,
  })
  expect(oldPage.reason).toBe('app-version')
  expect(oldPage.message).toBe(reload)

  const oldAppWithoutText = classifyHttpFailure({
    status: 426,
    body: { code: 'client-older', supportedSchema: VIEW_SCHEMA },
    isHelperHeader: true,
    origin: TAILNET,
  })
  expect(oldAppWithoutText.reason).toBe('app-version')
  expect(oldAppWithoutText.message).toContain('Update the app')

  const oldHelper426 = classifyHttpFailure({
    status: 426,
    body: { code: 'helper-older', supportedSchema: VIEW_SCHEMA - 1, error: 'Update helper.' },
    isHelperHeader: true,
    origin: TAILNET,
  })
  expect(oldHelper426.reason).toBe('helper-version')
  expect(oldHelper426.message).toContain('Update the helper')

  const oldHelper405 = classifyHttpFailure({ status: 405, body: null, isHelperHeader: false, origin: TAILNET })
  expect(oldHelper405.reason).toBe('helper-version')

  const denied = classifyHttpFailure({
    status: 403,
    body: { error: 'This device cannot access this Inbox.' },
    isHelperHeader: true,
    origin: TAILNET,
  })
  expect(denied.reason).toBe('access-refused')
  expect(denied.message).toBe('This device cannot access this Inbox.')
})

test('isPermanentDiscoveryRefusal leaves transient browser network errors retryable', () => {
  expect(isPermanentDiscoveryRefusal(new TypeError('Failed to fetch'))).toBe(false)
  expect(isPermanentDiscoveryRefusal(new TypeError('Load failed'))).toBe(false)
  expect(isPermanentDiscoveryRefusal(new TypeError('Failed to fetch — invalid URL'))).toBe(true)
  expect(isPermanentDiscoveryRefusal({ kind: 'Refused', message: 'Denied' })).toBe(true)
  expect(isPermanentDiscoveryRefusal(new Error("outside the app's grants"))).toBe(true)
})

test('cached inbox and directory preserve plain ConnectionError messages and hide cache on access refusal', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'inbox-conn-cache-'))
  try {
    const cacheFile = join(dir, 'views.json')
    const storage = {
      fs: {
        readFile: async () => new Uint8Array(await readFile(cacheFile)).buffer,
        atomicWriteFile: async (_uri: string, bytes: Uint8Array) => writeFile(cacheFile, bytes),
      },
    } as unknown as Storage

    const directory: Result<'loadSessions'> = {
      defaultId: 'a'.repeat(64),
      error: '',
      entries: [
        {
          id: 'a'.repeat(64),
          session: 's1',
          name: 'Main',
          project: 'inbox',
          location: '',
          host: 'mac',
          agent: 'Claude',
          state: 'active',
          reason: '',
          asks: 0,
          attention: '',
          fresh: true,
          readOnly: false,
          duplicate: false,
        },
      ],
    }
    await loadCachedDirectory(storage, TAILNET, async () => directory)

    const downError = new ConnectionError('helper-down', "The Inbox helper on your Mac isn't running.")
    const cachedDir = await loadCachedDirectory(storage, TAILNET, async () => {
      throw downError
    })
    expect(cachedDir.error).toBe("The Inbox helper on your Mac isn't running. Showing the last loaded sessions.")

    await expect(
      loadCachedDirectory(storage, TAILNET, async () => {
        throw new ConnectionError('access-refused', 'This device cannot access this Inbox.', { status: 403 })
      }),
    ).rejects.toThrow('This device cannot access this Inbox.')

    await expect(
      loadCachedInbox(storage, TAILNET, 'a'.repeat(64), async () => {
        throw appOlderError()
      }),
    ).rejects.toMatchObject({ reason: 'app-version' })

    await expect(
      loadCachedInbox(storage, TAILNET, 'a'.repeat(64), async () => {
        throw helperOlderError(426)
      }),
    ).rejects.toMatchObject({ reason: 'helper-version' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
