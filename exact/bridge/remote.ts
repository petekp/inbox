import { forgetRemoteClock } from './remote-clock'
import { readFile, stat } from 'node:fs/promises'
import { resolve, isAbsolute } from 'node:path'
import { runtimeRoot } from '../tools/paths'
import { publishedSessionPath } from '../../core/remote/herdr'
import { PUBLISH_LIMIT_BYTES } from '../../core/remote/publish-limit'
import { isTooLargeError } from '../../core/remote/herdr-read'
import { coreRequest, SlowCoreError } from './core'
import type { SessionBinding } from './binding'

type Remote = { name: string; id: string; appHome: string }
const settings: unknown = await readFile(resolve(runtimeRoot, 'remote-hosts.json'), 'utf8')
  .then(JSON.parse)
  .catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
if (
  !Array.isArray(settings) ||
  !settings.every(
    v =>
      v &&
      typeof v.name === 'string' &&
      /^[\w.-]+$/.test(v.name) &&
      typeof v.id === 'string' &&
      v.id !== '' &&
      typeof v.appHome === 'string' &&
      isAbsolute(v.appHome),
  )
)
  throw new Error('Invalid remote Inbox hosts.')
const hosts = settings as Remote[]

export class HostUnreachableError extends Error {
  constructor(message = 'The agent host is disconnected.') {
    super(message)
    this.name = 'HostUnreachableError'
  }
}

export class MissingSessionError extends Error {
  constructor() {
    super('This session has not published an Inbox yet.')
    this.name = 'MissingSessionError'
  }
}

export class TooLargeSessionError extends Error {
  constructor() {
    super('The agent’s Inbox file is over 1 MiB.')
    this.name = 'TooLargeSessionError'
  }
}

export class SessionReadError extends Error {
  constructor(readonly reason: string) {
    super('The agent’s Inbox could not be read.')
    this.name = 'SessionReadError'
  }
}

export function remoteHost(address: string) {
  const name = address.split('/')[0]
  return hosts.find(h => h.name === name)
}

export function publishedTerminal(binding: SessionBinding) {
  return binding.machine ? binding.terminal.slice(binding.machine.length + 1) : binding.terminal
}

const isMissingCode = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'

const isRemoteTooLarge = (error: unknown): boolean =>
  isTooLargeError(error) || /line \d+ is over \d+|over \d+\s*[kmg]i?b|too large|exceeds .*limit/i.test(String(error))

const isRemoteMissing = (error: unknown): boolean =>
  isMissingCode(error) ||
  /\benoent\b|no such file|does not exist|cannot find the file|file not found/i.test(String(error))

const isRemoteUnreachable = (error: unknown): boolean =>
  /not connected|disconnected|offline|unreachable|timed out|timeout|unknown machine|machine .* not found|herdr core did not answer|herdr core returned no/i.test(
    String(error),
  )

function classifyRemoteReadError(error: unknown): Error {
  if (
    error instanceof HostUnreachableError ||
    error instanceof MissingSessionError ||
    error instanceof TooLargeSessionError ||
    error instanceof SessionReadError
  )
    return error
  if (error instanceof SlowCoreError) return new SessionReadError('Herdr took too long to answer')
  if (isRemoteTooLarge(error)) return new TooLargeSessionError()
  if (isRemoteMissing(error)) return new MissingSessionError()
  if (isRemoteUnreachable(error)) return new HostUnreachableError()
  return new SessionReadError('remote file read failed')
}

async function readLocalPublished(path: string): Promise<string> {
  try {
    const info = await stat(path)
    if (info.size > PUBLISH_LIMIT_BYTES) throw new TooLargeSessionError()
    const text = await readFile(path, 'utf8')
    if (Buffer.byteLength(text, 'utf8') > PUBLISH_LIMIT_BYTES) throw new TooLargeSessionError()
    return text
  } catch (error) {
    if (error instanceof TooLargeSessionError) throw error
    if (isMissingCode(error)) throw new MissingSessionError()
    const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'read error'
    throw new SessionReadError(code)
  }
}

const remoteReads = new Map<string, { at: number; result: Promise<string> }>()

export async function readPublished(
  binding: SessionBinding,
  fresh = false,
  options: { verifiedConnected?: boolean } = {},
): Promise<string> {
  const path = publishedSessionPath(binding.appHome, binding.session)
  if (!binding.machine) return readLocalPublished(path)
  const machineId = binding.machineId
  if (!machineId) {
    forgetRemoteClock(binding)
    throw new HostUnreachableError()
  }
  if (!options.verifiedConnected) {
    let machines: { id: string; name: string; state: string }[]
    try {
      ;({ machines } = await coreRequest('machine.list', {}, binding))
    } catch (error) {
      forgetRemoteClock(binding)
      throw error instanceof SlowCoreError ? classifyRemoteReadError(error) : new HostUnreachableError()
    }
    if (!machines.some(m => m.name === binding.machine && m.id === machineId && m.state === 'connected')) {
      forgetRemoteClock(binding)
      throw new HostUnreachableError()
    }
  }
  const key = JSON.stringify([binding.socket, machineId, binding.machine, path])
  const now = performance.now()
  const cached = remoteReads.get(key)
  if (!fresh && cached && now - cached.at < 1000) return cached.result
  const result = coreRequest('file.read', { on: machineId, path }, binding)
    .then(value => {
      if (value.last < value.lines || Buffer.byteLength(value.text, 'utf8') > PUBLISH_LIMIT_BYTES)
        throw new TooLargeSessionError()
      return value.text
    })
    .catch(error => {
      if (remoteReads.get(key)?.result === result) remoteReads.delete(key)
      const classified = classifyRemoteReadError(error)
      if (classified instanceof HostUnreachableError) forgetRemoteClock(binding)
      throw classified
    })
  const at = now
  remoteReads.set(key, { at, result })
  setTimeout(() => {
    if (remoteReads.get(key)?.at === at) remoteReads.delete(key)
  }, 1000).unref()
  return result
}
