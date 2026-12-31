import type { Result, Storage } from './app.contract'
import { classifyTransportFailure, ConnectionError, helperOlderError } from './client-connection'
import { REPLIES_KEPT } from './connection-copy'
import { isSnapshot, record, strings } from './client-view'

const FILE = 'app:/data/views.json'
const MAX_BYTES = 4 * 1024 * 1024
const MAX_VIEWS = 32
const statusOf = (error: unknown) =>
  error instanceof Error && 'status' in error && typeof error.status === 'number' ? error.status : null
const accessRefused = (error: unknown) =>
  (error instanceof ConnectionError && error.reason === 'access-refused') || [401, 403].includes(statusOf(error) ?? 0)
const incompatibleHelper = (error: unknown) => [404, 405, 415].includes(statusOf(error) ?? 0)
type Saved = { origin: string; directory?: Result<'loadSessions'>; views: Result<'loadInbox'>[] }
type Cache = {
  origin: string
  loaded: Promise<Saved>
  writing: Promise<void>
  saved: string
  requests: Map<string, symbol>
}
const states = new WeakMap<Storage, Cache>()

const viewBytes = new WeakMap<Result<'loadInbox'>, number>()

function measureView(view: Result<'loadInbox'>): number {
  const bytes = new TextEncoder().encode(JSON.stringify(view)).byteLength
  viewBytes.set(view, bytes)
  return bytes
}

function fitViews(saved: Saved): boolean {
  let bytes = new TextEncoder().encode(JSON.stringify({ ...saved, views: [] })).byteLength
  if (bytes > MAX_BYTES) return false
  for (const [index, view] of saved.views.entries()) {
    const comma = index === 0 ? 0 : 1
    bytes += comma + (viewBytes.get(view) ?? measureView(view))
    if (bytes > MAX_BYTES) {
      saved.views.length = index
      break
    }
  }
  return true
}

function isDirectory(value: unknown): value is Result<'loadSessions'> {
  return (
    record(value) &&
    strings(value, ['defaultId', 'error']) &&
    Array.isArray(value.entries) &&
    value.entries.every(
      s =>
        record(s) &&
        strings(s, ['id', 'session', 'name', 'project', 'location', 'host', 'agent', 'state', 'reason', 'attention']) &&
        typeof s.asks === 'number' &&
        typeof s.fresh === 'boolean' &&
        typeof s.readOnly === 'boolean' &&
        typeof s.duplicate === 'boolean',
    )
  )
}

function stateFor(storage: Storage, origin: string) {
  let state = states.get(storage)
  if (state?.origin !== origin) {
    const writing = state?.writing.catch(() => undefined) ?? Promise.resolve()
    const loaded = (async (): Promise<Saved> => {
      await writing
      try {
        const bytes = await storage.fs.readFile(FILE)
        if (bytes.byteLength > MAX_BYTES) throw new Error('Oversized saved views')
        const value: unknown = JSON.parse(new TextDecoder().decode(bytes))
        if (
          record(value) &&
          value.origin === origin &&
          Array.isArray(value.views) &&
          value.views.length <= MAX_VIEWS &&
          value.views.every(isSnapshot)
        )
          return { origin, views: value.views, ...(isDirectory(value.directory) ? { directory: value.directory } : {}) }
      } catch {
        /* Corrupt or unavailable cached view snapshot; start empty. */
      }
      return { origin, views: [] }
    })()
    state = { origin, loaded, writing, saved: '', requests: new Map() }
    states.set(storage, state)
  }
  return state
}

function begin(storage: Storage, origin: string, key: string) {
  const state = stateFor(storage, origin)
  const token = Symbol()
  state.requests.set(key, token)
  const isCurrent = () => states.get(storage) === state && state.requests.get(key) === token
  return {
    loaded: () => state.loaded,
    save: (update: (saved: Saved) => void) => save(storage, state, update, isCurrent),
    done: () => {
      if (state.requests.get(key) === token) state.requests.delete(key)
    },
  }
}

async function save(storage: Storage, state: Cache, update: (saved: Saved) => void, isCurrent: () => boolean) {
  const { origin } = state
  if (!isCurrent()) return
  state.writing = state.writing
    .catch(() => {})
    .then(async () => {
      const previous = await state.loaded
      if (!isCurrent()) return
      const saved = { ...previous, views: [...previous.views] }
      update(saved)
      if (!fitViews(saved)) return
      state.loaded = Promise.resolve(saved)
      const fingerprint = JSON.stringify({
        origin,
        directory: saved.directory,
        views: saved.views.map(view => [
          view.key,
          view.name,
          view.rowVersion,
          view.points,
          view.prVersion,
          view.statusVersion,
          view.foldVersion,
          view.failure,
          view.readOnly,
          view.connectionState,
          view.banners,
        ]),
      })
      if (fingerprint === state.saved) return
      const bytes = new TextEncoder().encode(JSON.stringify(saved))
      if (bytes.byteLength > MAX_BYTES) return
      await storage.fs.atomicWriteFile(FILE, bytes)
      state.saved = fingerprint
    })
  await state.writing.catch(() => {})
}

const offline = (view: Result<'loadInbox'>, reason = '', connectionState = 'disconnected'): Result<'loadInbox'> => ({
  ...view,
  connected: false,
  readOnly: true,
  running: false,
  fresh: false,
  connectionState,
  failure: `${reason || 'Can’t reach your agent.'} Showing the last loaded Inbox.${REPLIES_KEPT}`,
})

export async function loadCachedInbox(
  storage: Storage,
  origin: string,
  session: string,
  load: () => Promise<unknown>,
): Promise<Result<'loadInbox'>> {
  const request = begin(storage, origin, session)
  try {
    const value = await load()
    if (!isSnapshot(value) || value.key !== session)
      throw Object.assign(new Error('The local Inbox helper returned an invalid view.'), { status: 400 })
    if (value.connected && measureView(value) <= MAX_BYTES / 2)
      await request.save(saved => {
        saved.views = [value, ...saved.views.filter(v => v.key !== session)].slice(0, MAX_VIEWS)
      })
    else if (value.connectionState === 'disconnected' || value.connectionState === 'unavailable') {
      const saved = await request.loaded()
      const prior = saved.origin === origin ? saved.views.find(v => v.key === session) : undefined
      if (prior) return offline(prior, value.failure, value.connectionState)
    }
    return value
  } catch (error) {
    if (accessRefused(error)) throw error
    if (!(error instanceof ConnectionError)) {
      if (incompatibleHelper(error)) error = helperOlderError(statusOf(error))
      else if ([426, 502, 503, 504].includes(statusOf(error) ?? 0))
        error = classifyTransportFailure(error, { origin, onLine: true })
    }
    const saved = await request.loaded()
    const prior = saved.origin === origin ? saved.views.find(v => v.key === session) : undefined
    if (prior) {
      const cachedReason = error instanceof ConnectionError ? error.reason : 'network-error'
      return offline(
        prior,
        error instanceof Error ? error.message : 'The Inbox is unavailable.',
        `cached:${cachedReason}`,
      )
    }
    throw error
  } finally {
    request.done()
  }
}

/** The goal a session's last loaded Inbox shows, or '' when none was saved. */
export async function cachedGoal(storage: Storage, origin: string, session: string): Promise<string> {
  const { views } = await stateFor(storage, origin).loaded
  const view = views.find(v => v.key === session)

  return view?.statusHeadingActions.find(action => action.action === 'type-goal')?.text ?? ''
}

export async function loadCachedDirectory(
  storage: Storage,
  origin: string,
  load: () => Promise<unknown>,
): Promise<Result<'loadSessions'>> {
  const request = begin(storage, origin, 'directory')
  try {
    const value = await load()
    if (!isDirectory(value)) throw Object.assign(new Error('The session list could not be read.'), { status: 400 })
    await request.save(saved => {
      saved.directory = value
    })
    return value
  } catch (error) {
    if (accessRefused(error)) throw error
    const saved = await request.loaded()
    if (saved.origin !== origin || !saved.directory || saved.directory.entries.length === 0) throw error
    const reason =
      error instanceof ConnectionError
        ? `${error.message} Showing the last loaded sessions.`
        : 'Can’t reach your hosts. Showing the last loaded sessions.'
    return {
      ...saved.directory,
      error: reason,
      entries: saved.directory.entries.map(entry => ({
        ...entry,
        fresh: false,
        readOnly: true,
        state: entry.state === 'ended' ? 'ended' : 'disconnected',
        reason: 'Host unavailable',
        attention: '',
      })),
    }
  } finally {
    request.done()
  }
}
