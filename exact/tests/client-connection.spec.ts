import { expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Result, Storage } from '../app.contract'
import { NO_SUGGESTED } from '../bridge/suggested-view'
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
  expect(tailscaleOff.message).toContain('Open the Tailscale app on this device')
  expect(tailscaleOff.message).not.toContain('TypeError')

  const macAsleep = classifyTransportFailure(new TypeError('Failed to fetch — The request timed out.'), {
    origin: TAILNET,
    onLine: true,
  })
  expect(macAsleep.reason).toBe('mac-unreachable')
  expect(macAsleep.message).toContain('Open the Tailscale app on this device')
  expect(macAsleep.message).toContain('Your Mac')
  expect(macAsleep.message).toContain('awake')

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

  const localOfflineBrowser = classifyTransportFailure(new TypeError('Failed to fetch'), {
    origin: LOCAL,
    onLine: false,
  })
  expect(localOfflineBrowser.reason).toBe('helper-down')

  const localTimeout = classifyTransportFailure(
    Object.assign(new Error('the request timed out after 10000 ms'), { kind: 'Timeout' }),
    { origin: LOCAL, onLine: false },
  )
  expect(localTimeout.reason).toBe('helper-down')

  const tailnetTimeout = classifyTransportFailure(Object.assign(new Error('request failed'), { kind: 'Timeout' }), {
    origin: TAILNET,
    onLine: true,
  })
  expect(tailnetTimeout.reason).toBe('mac-unreachable')

  const browserTailnet = classifyTransportFailure(new TypeError('Failed to fetch'), { origin: TAILNET, onLine: true })
  expect(browserTailnet.reason).toBe('tailscale-off')
  expect(browserTailnet.message).toContain('Open the Tailscale app on this device')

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

  const oldHelperUnknownField = classifyHttpFailure({
    status: 400,
    body: { error: 'Unknown view field.' },
    isHelperHeader: true,
    origin: TAILNET,
  })
  expect(oldHelperUnknownField.reason).toBe('helper-version')
  expect(oldHelperUnknownField.code).toBe('helper-older')
  expect(oldHelperUnknownField.message).toBe(
    'The Inbox helper on your Mac is older than this app. Update the helper to reconnect.',
  )

  const otherHelper400 = classifyHttpFailure({
    status: 400,
    body: { error: 'Invalid session.' },
    isHelperHeader: true,
    origin: TAILNET,
  })
  expect(otherHelper400.reason).toBe('helper-error')
  expect(otherHelper400.message).toContain('Invalid session.')

  const denied = classifyHttpFailure({
    status: 403,
    body: { error: 'This device cannot access this Inbox.' },
    isHelperHeader: true,
    origin: TAILNET,
  })
  expect(denied.reason).toBe('access-refused')
  expect(denied.message).toBe('This device cannot access this Inbox.')

  const unpaired = classifyHttpFailure({
    status: 403,
    body: { error: 'This browser is not paired. Reload the page to pair it.', code: 'not-paired' },
    isHelperHeader: true,
    origin: TAILNET,
  })
  expect(unpaired.reason).toBe('not-paired')
  expect(unpaired.message).toBe('This browser is not paired. Reload the page to pair it.')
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

    const emptyDirectory: Result<'loadSessions'> = { defaultId: '', error: '', entries: [] }
    await loadCachedDirectory(storage, TAILNET, async () => emptyDirectory)
    await expect(
      loadCachedDirectory(storage, TAILNET, async () => {
        throw downError
      }),
    ).rejects.toBe(downError)

    const sessionId = 'b'.repeat(64)
    const snapshot = {
      points: { sessions: [], rows: [] },
      banners: [],
      prVersion: 'p1',
      foldVersion: 'f1',
      foldPlans: [],
      collapseInput: { ids: [], entries: [] },
      collapsed: [],
      collapses: [],
      rowVersion: 'r1',
      connectionState: 'active',
      key: sessionId,
      readOnly: false,
      session: sessionId,
      name: 'Saved session',
      connected: true,
      updatedAt: 1,
      serverNow: 1,
      running: false,
      failure: '',
      fresh: true,
      statusError: '',
      asks: [],
      findings: [],
      askGroups: [],
      findingGroups: [],
      asksEmptyTitle: '',
      asksEmptyTitleEnd: '',
      asksEmptyHint: '',
      findsEmptyTitle: '',
      findsEmptyHint: '',
      prLines: [],
      projects: [],
      prNotice: '',
      prNoticeTone: '',
      prNoOpenText: '',
      prEmptyTitle: '',
      prEmptyHint: '',
      asksBadge: '',
      findsBadge: '',
      prsBadge: '',
      statusVersion: 's1',
      sendLabel: 'Send',
      discardLabel: 'Discard',
      statusGoalHint: '',
      statusGoalId: 'goal',
      statusNameId: 'name',
      statusGoalKey: '',
      statusSubmitLabel: '',
      statusLabel: '',
      statusMark: '',
      statusMarkColor: '',
      statusHasGoal: false,
      statusIsMet: false,
      statusSegments: [],
      statusBarLabel: '',
      statusSummary: '',
      statusStop: { key: '', label: '', sentLabel: '', isSent: false, disabled: true, note: '', isFailure: false },
      statusSince: {
        title: '',
        isOpen: false,
        fold: '',
        isEmpty: false,
        sentences: [],
        later: '',
      },
      statusDecided: { id: '', fold: '', isOpen: false, text: '', replyHint: '', choices: [] },
      statusNotes: [],
      statusResult: [],
      statusHeadingActions: [],
      statusActions: [],
      statusSuggested: NO_SUGGESTED,
      statusTitle: '',
      statusDetail: '',
      statusRows: [],
      questionCount: 0,
      taskCount: 0,
    } as Result<'loadInbox'>
    await loadCachedInbox(storage, TAILNET, sessionId, async () => snapshot)

    const cachedAppOlder = await loadCachedInbox(storage, TAILNET, sessionId, async () => {
      throw appOlderError()
    })
    expect(cachedAppOlder.connectionState).toBe('cached:app-version')
    expect(cachedAppOlder.failure).toContain('Showing the last loaded Inbox')

    const cachedHelperOlder = await loadCachedInbox(storage, TAILNET, sessionId, async () => {
      throw helperOlderError(426)
    })
    expect(cachedHelperOlder.connectionState).toBe('cached:helper-version')

    const helperDisconnected = await loadCachedInbox(storage, TAILNET, sessionId, async () => ({
      ...snapshot,
      connected: false,
      connectionState: 'disconnected',
      failure: 'Remote host offline.',
    }))
    expect(helperDisconnected.connectionState).toBe('disconnected')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
