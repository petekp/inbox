import { loadSavedNavigation, storeNavigation } from './client-navigation'
import { cachedGoal, loadCachedInbox, loadCachedDirectory } from './client-cache'
import { planReplies } from './saved-reply-lines'
import {
  ConnectionError,
  appOlderError,
  classifyHttpFailure,
  classifyTransportFailure,
  helperOlderError,
  isLocalOrigin,
  isPermanentDiscoveryRefusal,
} from './client-connection'
import {
  loadSavedReplies,
  nextRecovery,
  settlePending,
  prepareSubmission,
  SubmissionRefusedError,
  storeDrafts,
  discardSavedDraft,
} from './client-recovery'
import { codeDigits, deviceKeyHeader, saveDeviceKey } from './device-key'
import { finishCopy, giveCopyText, startCopy } from './client-copy'
import {
  advanceMotion,
  advanceSelection,
  formatLocal,
  helpLegend,
  loadKeys,
  changeFolds,
  planConnection,
} from './client-shared.js'
import { withDrawnGoals } from './client-goal-blocks'
import { expectPdf, localEffects, previewPathOf, showFile } from './client-local-work'
import { knownProjects, knownVersions, withKnownProjects } from './client-projects'
import { record, strings, isReceipt, isSnapshot } from './client-view'
import { HELPER_HEADER, VIEW_SCHEMA, VIEW_SCHEMA_HEADER } from './wire-schema'
import type { Answer, Result, Sources, Store } from './app.contract.d.ts'

const CONFIGURED_API = import.meta.env.API_BASE_URL ?? 'http://127.0.0.1:8877'
const ALLOWED_ORIGINS = [CONFIGURED_API, 'http://127.0.0.1:8877', 'http://localhost:8877']
const ORIGIN_DISCOVERY_TIMEOUT_MS = 3000
let resolvedApi: string | null = null
let resolvingApi: Promise<string> | null = null
let discoveryEpoch = 0

function resolveApi(forceReset = false): Promise<string> {
  if (resolvedApi !== null) return Promise.resolve(resolvedApi)
  if (forceReset) {
    discoveryEpoch += 1
    resolvingApi = null
  }
  if (resolvingApi !== null) return resolvingApi
  const epoch = discoveryEpoch
  const lookup = fetch('/assets/runtime-origin.json', {
    exactTimeout: ORIGIN_DISCOVERY_TIMEOUT_MS,
    redirect: 'error',
  })
    .then(async response => {
      if (!response.ok) return CONFIGURED_API
      const value: unknown = await response.json().catch(() => null)
      if (record(value) && typeof value.origin === 'string' && ALLOWED_ORIGINS.includes(value.origin)) {
        if (epoch === discoveryEpoch) resolvedApi = value.origin
        return value.origin
      }
      return CONFIGURED_API
    })
    .catch((error: unknown) => {
      if (epoch === discoveryEpoch && isPermanentDiscoveryRefusal(error)) resolvedApi = CONFIGURED_API
      return CONFIGURED_API
    })
    .finally(() => {
      if (resolvingApi === lookup) resolvingApi = null
    })
  resolvingApi = lookup
  return lookup
}
export const grants = `net.fetch ${CONFIGURED_API}\nnet.fetch http://127.0.0.1:8877\nnet.fetch http://localhost:8877\nfs.read app:/data/drafts.json\nfs.write app:/data/drafts.json\nfs.read app:/data/navigation.json\nfs.read app:/data/navigation-v2.json\nfs.write app:/data/navigation-v2.json\nfs.read app:/data/pending\nfs.write app:/data/pending\nfs.read app:/data/views.json\nfs.write app:/data/views.json\nsecret.keep inbox-device-key`
let deviceStore: Store | null = null
let viewing: { session: string; since: number } | null = null

async function request(
  path: string,
  init: RequestInit = {},
  options: { expectViewSchema?: number; origin?: string } = {},
): Promise<unknown> {
  const api = options.origin ?? (await resolveApi())
  const onLine =
    isLocalOrigin(api) || (typeof navigator === 'object' && 'onLine' in navigator ? navigator.onLine !== false : true)
  let response: Response
  try {
    response = await fetch(`${api}${path}`, {
      ...init,
      exactTimeout: 10000,
      redirect: 'error',
      headers: { 'content-type': 'application/json', ...init.headers, ...deviceKeyHeader(deviceStore, api) },
    })
  } catch (error) {
    throw classifyTransportFailure(error, { origin: api, onLine })
  }
  const value: unknown = await response.json().catch(error => {
    if (response.ok) throw error
    return null
  })
  if (!response.ok)
    throw classifyHttpFailure({
      status: response.status,
      body: value,
      isHelperHeader: response.headers.get(HELPER_HEADER) === '1',
      origin: api,
    })
  if (options.expectViewSchema !== undefined) {
    const schemaHeader = response.headers.get(VIEW_SCHEMA_HEADER)
    if (schemaHeader !== null) {
      const answered = Number(schemaHeader)
      if (answered < options.expectViewSchema) throw helperOlderError(response.status)
      if (answered > options.expectViewSchema) throw appOlderError(response.status)
    } else if (!isSnapshot(value)) {
      throw helperOlderError(response.status)
    }
  }
  return value
}

type Viewer = {
  session: string
  id: string
  generation: number
  sequence: number
  active: boolean
  tab: string
  startedAt: number
  shownRows: string[]
  seenAt: number
}
let activeViewer: Viewer | null = null
let viewerId = ''
/** The id of this client, which the helper keeps its lists by, from the first load on. */
const ownViewerId = (): string =>
  (viewerId ||= `viewer-${Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('')}`)
let generation = 0
const viewerFor = (session: string) => (activeViewer?.session === session ? activeViewer : null)

async function endPreview(address: string): Promise<void> {
  const path = previewPathOf(address)
  if (path !== null) await request(path, { method: 'DELETE' }).catch(() => undefined)
}

const sources: Sources = {
  loadApiOrigin: async ([wake]) => {
    const origin = await resolveApi(wake > 0)
    return { origin, local: isLocalOrigin(origin), known: true }
  },
  // Only Safari's engine, which every browser on iPhone uses, has this global.
  loadTabRule: () => ({ opensOnlyInTap: 'GestureEvent' in globalThis }),
  planConnection: args => planConnection(args),
  planReplies: args => planReplies(args),
  pairDevice: async ([typed], store) => {
    const refused = (error: string) => ({ ok: false, id: '', state: 'refused' as const, error })
    const code = codeDigits(typed)
    if (code === null) return refused('Enter the 8 digits of the code.')
    try {
      const value = await request('/pair', {
        method: 'POST',
        body: `code=${code}`,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
      })
      const isSaved = record(value) && saveDeviceKey(store, await resolveApi(), value.key)
      return isSaved
        ? { ok: true, id: '', state: 'stored', error: '' }
        : refused('Inbox sent no key for this device. Run “bun run pair” again on the Mac that runs Inbox.')
    } catch (error) {
      return refused(error instanceof Error ? error.message : 'This device could not be paired. Try again.')
    }
  },
  loadKeys: () => loadKeys(),
  changeFolds: args => changeFolds(args),
  prepareLocal: async (
    [sequence, session, key, row, version, viewerFile, viewerName, buttonId],
    _store,
    _storage,
    native,
  ) => {
    startCopy(native, sequence)
    const operation = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join(
      '',
    )
    const asked = { id: operation, session, row, version }
    try {
      const api = await resolveApi()
      if (viewerFile !== '') {
        const isShown = await showFile(native, {
          name: viewerFile,
          buttonId,
          url: `${api}/api/file`,
          method: 'POST',
          body: JSON.stringify({ session, key, row, version }),
          headers: { 'content-type': 'application/json', ...deviceKeyHeader(deviceStore, api) },
        })
        const shown = { kind: 'shown', value: '', name: viewerName, title: '', from: '', isCommand: false }
        return { ...asked, ok: true, error: '', sequence, effects: isShown ? [shown] : [] }
      }
      const body = JSON.stringify({ session, key, row, version, operation })
      const value = await request('/api/local', { method: 'POST', body }, { origin: api })
      const effects = localEffects(value, asked, api)
      giveCopyText(native, sequence, effects.find(effect => effect.kind === 'copy')?.value ?? null)
      return { ...asked, ok: true, error: '', sequence, effects }
    } catch (error) {
      giveCopyText(native, sequence, null)
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'This action could not be prepared.',
        id: operation,
        sequence,
        session,
        row,
        version,
        effects: [],
      }
    }
  },
  openedTab: async ([sequence, key, opening]) => {
    try {
      const value = await request('/api/opened', { method: 'POST', body: JSON.stringify({ key, opening }) })
      if (!record(value) || !strings(value, ['error'])) throw new Error('The browser tab could not be checked.')
      return { sequence, error: String(value.error) }
    } catch (error) {
      return {
        sequence,
        error: error instanceof Error ? error.message : 'The browser tab could not be checked.',
      }
    }
  },
  endPreview: async ([address]) => {
    await endPreview(address)
    return { ok: true, id: '', state: 'stored', error: '' }
  },
  showFile: async ([url, name, buttonId], _store, _storage, native) => {
    try {
      const headers = deviceKeyHeader(deviceStore, new URL(url).origin)
      const isShown = await showFile(native, { name, buttonId, url, method: 'GET', headers })
      return { ok: true, id: url, state: isShown ? 'shown' : 'closed', error: '' }
    } catch (error) {
      const words = error instanceof Error ? error.message : 'The file could not be opened.'
      return { ok: false, id: url, state: 'refused', error: words }
    }
  },
  copyLocal: async ([sequence, index, text], _store, _storage, native) => {
    try {
      await finishCopy(native, sequence, text)
      return { sequence, index, error: '' }
    } catch {
      return { sequence, index, error: 'The device did not allow copying.' }
    }
  },
  formatLocal: args => formatLocal(args),
  advanceSelection: args => advanceSelection(args),
  advanceMotion: args => advanceMotion(args),
  heartbeat: async ([session, active, tab, replies, drafted, shownRows, seenAt, clientNow, listActive]) => {
    const hostTab = tab === 'status' ? 'overview' : tab === 'asks' || tab === 'sessions' ? 'needsYou' : tab
    const previous = activeViewer
    const leaving = previous && (previous.session !== session || previous.tab !== hostTab || !active)
    if (leaving) {
      activeViewer = null
      if (viewing?.session === previous.session && (!active || previous.session !== session)) viewing = null
      previous.sequence += 1
      await request('/api/viewer', {
        method: 'POST',
        body: JSON.stringify({
          session: previous.session,
          id: previous.id,
          generation: previous.generation,
          sequence: previous.sequence,
          active: false,
          replies: [],
          drafted: [],
          shownRows: previous.shownRows,
          seenAt: previous.seenAt,
          tab: previous.tab,
          listActive: false,
          visibleForMs: Math.max(0, clientNow - previous.startedAt),
        }),
      }).catch(() => undefined)
    }
    if (!active) {
      const prev = previous?.session === session ? previous : null
      return {
        enabled: true,
        generation: prev?.generation ?? 0,
        sequence: prev?.sequence ?? 0,
        expiresAt: 0,
        hostNow: clientNow,
        released: true,
      }
    }
    let viewer = viewerFor(session)
    if (!viewer) {
      viewer = {
        session,
        id: ownViewerId(),
        generation: 0,
        sequence: 0,
        active: false,
        tab: hostTab,
        startedAt: clientNow,
        shownRows: [],
        seenAt: 0,
      }
      activeViewer = viewer
    }
    if (active && !viewer.active) {
      viewer.generation = ++generation
      viewer.startedAt = clientNow
    }
    viewer.active = active
    viewer.tab = hostTab
    viewer.shownRows = hostTab === 'overview' ? shownRows : []
    viewer.seenAt = seenAt
    viewer.sequence += 1
    const result = await request('/api/viewer', {
      method: 'POST',
      body: JSON.stringify({
        session,
        id: viewer.id,
        generation: viewer.generation,
        sequence: viewer.sequence,
        active,
        replies,
        drafted,
        tab: hostTab,
        shownRows: viewer.shownRows,
        seenAt,
        visibleForMs: Math.max(0, clientNow - viewer.startedAt),
        listActive,
      }),
    })
    if (
      !record(result) ||
      typeof result.enabled !== 'boolean' ||
      typeof result.released !== 'boolean' ||
      !['generation', 'sequence', 'expiresAt', 'hostNow'].every(k => typeof result[k] === 'number')
    )
      throw new Error('The viewer acknowledgment could not be read.')
    if (
      result.enabled &&
      result.generation === viewer.generation &&
      (result.released || Number(result.expiresAt) <= Number(result.hostNow))
    )
      viewer.active = false
    return {
      enabled: result.enabled,
      generation: Number(result.generation),
      sequence: Number(result.sequence),
      expiresAt: Number(result.expiresAt),
      hostNow: Number(result.hostNow),
      released: result.released,
    }
  },
  loadRecovery: async ([session, active], _store, storage) =>
    nextRecovery(storage, session, active, async pending => {
      const origin = await resolveApi()
      const value = await request(`/api/receipt?id=${encodeURIComponent(pending.id)}`, {}, { origin }).catch(error => {
        if (!(error instanceof ConnectionError) || error.status !== 404) throw error
        return request(
          '/api/press',
          {
            method: 'POST',
            body: JSON.stringify({
              session,
              recover: true,
              operation: pending.protocol === 2 ? pending.journal : undefined,
              viewer: pending.viewer,
              key: pending.key,
              text: pending.text,
              shownSince: 0,
            }),
          },
          { origin },
        )
      })
      return isReceipt(value) && value.id === pending.id ? value.state : ''
    }),
  forgetPending: async ([id, confirmed], _store, storage) => {
    await settlePending(storage, id, confirmed)
    return { ok: true, id, state: 'stored', error: '' }
  },
  loadHelp: async ([session]) => {
    const value = await request(`/api/help?session=${encodeURIComponent(session)}`).catch(() => helpLegend())
    if (
      !record(value) ||
      !strings(value, ['heading', 'version']) ||
      !Array.isArray(value.rows) ||
      !value.rows.every(
        row => record(row) && strings(row, ['id', 'mark', 'words', 'color']) && typeof row.running === 'boolean',
      )
    )
      throw new Error('The Help page could not be read.')
    const guide = helpLegend()
    return { ...value, keysHeading: guide.keysHeading, keys: guide.keys } as Result<'loadHelp'>
  },
  loadSessions: async ([session], _store, storage) => {
    const origin = await resolveApi()
    return loadCachedDirectory(storage, origin, () =>
      request(`/api/sessions?session=${encodeURIComponent(session)}`, {}, { origin }),
    )
  },
  loadNavigation: (_args, _store, storage) => loadSavedNavigation(storage),
  saveNavigation: async ([selected, search, places, tab, listTop], _store, storage) => {
    await storeNavigation(storage, { selected, search, places, tab, listTop })
    return { ok: true, id: '', state: 'stored', error: '' }
  },
  loadReplies: async (_args, _store, storage) =>
    loadSavedReplies(
      storage,
      () => request('/api/sessions'),
      async session => cachedGoal(storage, await resolveApi(), session),
    ),
  saveDrafts: async ([drafts], _store, storage) => {
    await storeDrafts(storage, drafts)
    return { ok: true, id: '', state: 'stored', error: '' }
  },
  discardDraft: async ([id, drafts], _store, storage) => {
    await discardSavedDraft(storage, id, drafts)
    return { ok: true, id, state: 'stored', error: '' }
  },
  loadInbox: async ([session, folds, collapsed, collapses, mode, openRow], _store, storage, native) => {
    if (viewing?.session !== session) viewing = { session, since: 0 }
    const visit = viewing
    const shownSince = visit.since
    const origin = await resolveApi()
    const held = knownProjects(session)
    const value = await loadCachedInbox(storage, origin, session, async () => {
      const answer = await request(
        '/api/view',
        {
          method: 'POST',
          body: JSON.stringify({
            schema: VIEW_SCHEMA,
            session,
            since: shownSince,
            viewer: ownViewerId(),
            mode,
            folds,
            collapsed,
            collapses,
            openRow,
            knownProjects: knownVersions(held),
          }),
        },
        { expectViewSchema: VIEW_SCHEMA, origin },
      )
      return withKnownProjects(answer, held)
    })
    if (value.connected && visit.since === 0) visit.since = value.serverNow
    expectPdf(native, [...value.asks, ...value.findings, ...value.projects.flatMap(p => p.rows)])
    return withDrawnGoals(session, value)
  },
  press: async ([session, key, text, row, draft, previousId, undo, revision], _store, storage) => {
    let prepared: Awaited<ReturnType<typeof prepareSubmission>>
    try {
      prepared = await prepareSubmission(
        storage,
        { session, key, text, row, draft, previousId, undo, revision, viewer: viewerFor(session)?.id },
        receiptState,
      )
    } catch (error) {
      if (!(error instanceof SubmissionRefusedError)) throw error
      return { ok: false, id: '', state: 'refused', error: error.message }
    }
    const id = prepared.kind === 'receipt' ? prepared.id : prepared.action.id
    try {
      const value =
        prepared.kind === 'receipt'
          ? await request(`/api/receipt?id=${encodeURIComponent(id)}`)
          : await request('/api/press', {
              method: 'POST',
              body: JSON.stringify({
                session: prepared.action.session,
                operation: prepared.action.protocol === 2 ? prepared.action.journal : undefined,
                viewer: prepared.action.viewer,
                key: prepared.action.key,
                text: prepared.action.text,
                shownSince: viewing?.session === session ? viewing.since : 0,
              }),
            })
      if (!isReceipt(value) || value.id !== id) throw new Error('The local Inbox helper returned an invalid receipt.')
      const repeatNotice = prepared.kind === 'send' ? prepared.repeatNotice : ''
      const isUnsentRepeat = repeatNotice !== '' && value.state === 'unconfirmed'
      return isUnsentRepeat ? { ...value, error: repeatNotice } : value
    } catch {
      return { ok: false, id, state: 'unconfirmed', error: 'Delivery is not confirmed. Your reply is kept.' }
    }
  },
  loadReceipt: async ([id]) => {
    const value = await request(`/api/receipt?id=${encodeURIComponent(id)}`)
    if (!isReceipt(value) || value.id !== id) throw new Error('The local Inbox helper returned an invalid receipt.')
    return value
  },
}

async function receiptState(id: string): Promise<string> {
  const value = await request(`/api/receipt?id=${encodeURIComponent(id)}`).catch(() => null)
  return isReceipt(value) && value.id === id ? value.state : ''
}

export const answer: Answer = (source, args, store, storage, native) => {
  deviceStore = store
  return sources[source](args, store, storage, native)
}
