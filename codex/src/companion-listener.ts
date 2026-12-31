import { createHash } from 'node:crypto'
import net from 'node:net'
import { chmod, lstat, mkdir, readFile, realpath, rename, rm, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tryWithLock } from '../../node-host/lock'
import { isSessionFile } from '../../core/view/session-files'
import { pressFile } from '../../core/remote/herdr-press-file'
import type { CompanionHandler, CompanionRequest, CompanionSession } from '../../core/remote/companion-protocol'

async function scope(dir: string): Promise<CompanionSession[]> {
  const path = join(dir, 'companion.json')
  const info = await lstat(path)
  if (
    !info.isFile() ||
    info.isSymbolicLink() ||
    info.size > 16384 ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o077) !== 0
  )
    throw new Error('The companion configuration must be a private file owned by this user.')
  const value: unknown = JSON.parse(await readFile(path, 'utf8'))
  if (
    !value ||
    typeof value !== 'object' ||
    !('enabled' in value) ||
    value.enabled !== true ||
    !('sessions' in value) ||
    !Array.isArray(value.sessions) ||
    value.sessions.length > 64
  )
    throw new Error('The companion connection is not enabled.')
  const sessions: CompanionSession[] = []
  for (const row of value.sessions) {
    if (
      !row ||
      typeof row.id !== 'string' ||
      !isSessionFile(`${row.id}.json`) ||
      typeof row.name !== 'string' ||
      row.name.length > 160
    )
      throw new Error('The companion session configuration is invalid.')
    sessions.push({ id: row.id, name: row.name })
  }
  return sessions
}

function parse(value: unknown): CompanionRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid companion request.')
  const v = value as Record<string, unknown>
  if (v.version !== 1) throw new Error('Unsupported companion protocol.')
  const keys = Object.keys(v).sort().join(',')
  if (v.operation === 'list' && keys === 'operation,version') return { version: 1, operation: 'list' }
  if (typeof v.session !== 'string' || !isSessionFile(`${v.session}.json`))
    throw new Error('Invalid companion session.')
  if (v.operation === 'view' && keys === 'opened,operation,session,version' && typeof v.opened === 'boolean')
    return { version: 1, operation: 'view', session: v.session, opened: v.opened }
  if (v.operation === 'apply' && keys === 'file,operation,session,version') {
    const file = pressFile(JSON.stringify(v.file))
    if (file.ok && file.file.format === 2 && file.file.session === v.session)
      return { version: 1, operation: 'apply', session: v.session, file: file.file }
  }
  throw new Error('Invalid companion operation.')
}

/** How often a server checks who holds the socket: a waiting one, to take it over, and the holder, to see it kept it. */
const HOLDER_CHECK_MS = 2000

const socketAt = (path: string) =>
  lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })

/** Whether nothing answers at `path`: no file, or a socket of this user whose server ended. */
async function isUnanswered(path: string): Promise<boolean> {
  const existing = await socketAt(path)
  if (!existing) return true
  if (!existing.isSocket() || existing.uid !== process.getuid?.()) return false
  return new Promise(resolve => {
    const client = net.createConnection(path)
    const finish = (isDead: boolean) => {
      client.destroy()
      resolve(isDead)
    }
    client.once('connect', () => finish(false))
    client.once('error', (error: NodeJS.ErrnoException) =>
      finish(['ECONNREFUSED', 'ENOENT'].includes(error.code ?? '')),
    )
    client.setTimeout(500, () => finish(false))
  })
}

type Bridge = { isHeld: () => Promise<boolean>; close: () => Promise<void> }

/**
 * Listens at `path`, in place of any socket there. Closing a Node server deletes the path it was bound to, whoever's
 * socket is there by then. So it binds a name of its own and moves that to `path`.
 */
async function listenAt(
  path: string,
  folder: string,
  answer: (input: Buffer, end: number) => Promise<string>,
  log: (text: string) => void,
): Promise<Bridge> {
  const clients = new Set<net.Socket>()
  const maxRequest = 65536
  let active = 0
  const server = net.createServer(client => {
    if (clients.size >= 8) {
      client.destroy()
      return
    }
    clients.add(client)
    const deadline = setTimeout(() => client.destroy(), 90_000)
    deadline.unref()
    client.once('close', () => {
      clearTimeout(deadline)
      clients.delete(client)
    })
    client.on('error', () => {})
    client.setTimeout(90_000, () => client.destroy())
    let pending: Buffer | null = null
    let length = 0
    let started = false
    client.on('data', chunk => {
      if (started) {
        client.destroy()
        return
      }
      const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      if (length + bytes.length > maxRequest) {
        client.destroy()
        return
      }
      const newline = bytes.indexOf(10)
      if (newline < 0 || pending) {
        pending ??= Buffer.allocUnsafe(maxRequest)
        bytes.copy(pending, length)
      }
      const end = length + newline
      length += bytes.length
      if (newline < 0) return
      const input = pending ? pending.subarray(0, length) : bytes
      pending = null
      started = true
      if (active >= 8) {
        client.destroy()
        return
      }
      active++
      void answer(input, end)
        .then(response => client.end(response + '\n'))
        .finally(() => {
          active--
        })
    })
  })
  const bound = join(folder, `${process.pid}.s`)
  await rm(bound, { force: true })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(bound, () => {
      server.off('error', reject)
      resolve()
    })
  })
  server.on('error', error => log(error.message))
  const stop = async () => {
    for (const client of clients) client.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
  try {
    await chmod(bound, 0o600)
    const { ino } = await lstat(bound)
    await rename(bound, path)
    const isHeld = async () => (await socketAt(path))?.ino === ino
    return {
      isHeld,
      close: async () => {
        await stop()
        if (await isHeld()) await unlink(path)
      },
    }
  } catch (error) {
    await stop()
    throw error
  }
}

/**
 * Answers the companion's requests from one of the servers Codex runs, for as long as this one runs. The server that
 * listens holds a lock until it stops. The others wait, and one takes over within seconds once it ends, however it
 * ended.
 */
export async function startCompanion(
  dir: string,
  handler: () => Promise<CompanionHandler>,
  log: (text: string) => void,
): Promise<() => Promise<void>> {
  try {
    await scope(dir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      log(error instanceof Error ? error.message : 'Companion configuration failed.')
    return async () => {}
  }
  const profile = createHash('sha256')
    .update(await realpath(dir))
    .digest('hex')
  const folder = join(dir, 'companion')
  await mkdir(folder, { mode: 0o700 }).catch(error => {
    if (error.code !== 'EEXIST') throw error
  })
  const folderInfo = await lstat(folder)
  if (
    !folderInfo.isDirectory() ||
    folderInfo.isSymbolicLink() ||
    folderInfo.uid !== process.getuid?.() ||
    (folderInfo.mode & 0o077) !== 0
  )
    throw new Error('The companion socket folder must be private.')
  const path = join(folder, 'bridge.sock')
  if (Buffer.byteLength(path) > 103) throw new Error('The companion socket path is too long.')

  const answer = async (input: Buffer, end: number) => {
    try {
      if (
        input
          .subarray(end + 1)
          .toString()
          .trim() !== ''
      )
        throw new Error('Use one request per connection.')
      const request = parse(JSON.parse(input.subarray(0, end).toString('utf8')))
      const sessions = await scope(dir)
      if ('session' in request && !sessions.some(s => s.id === request.session))
        throw new Error('This chat is not shared with the companion.')
      const result = await (await handler())(request, sessions)
      const response = JSON.stringify({ ok: true, profile, result })
      if (Buffer.byteLength(response) > 4 * 1024 * 1024) throw new Error('The companion response is too large.')
      return response
    } catch (error) {
      return JSON.stringify({ ok: false, error: error instanceof Error ? error.message : 'Companion request failed.' })
    }
  }

  let isStopped = false
  let endPause = () => {}
  const pause = () =>
    new Promise<void>(resolve => {
      if (isStopped) return resolve()
      const timer = setTimeout(resolve, HOLDER_CHECK_MS)
      timer.unref()
      endPause = () => {
        clearTimeout(timer)
        resolve()
      }
    })

  return new Promise(started => {
    let lastFailure = ''
    const hold = async () => {
      if (isStopped || !(await isUnanswered(path))) return
      const bridge = await listenAt(path, folder, answer, log)
      lastFailure = ''
      started(stop)
      try {
        while (!isStopped && (await bridge.isHeld())) await pause()
      } finally {
        await bridge.close()
      }
    }
    const follow = async () => {
      while (!isStopped) {
        try {
          if (await isUnanswered(path)) await tryWithLock(join(folder, 'holder'), hold)
        } catch (error) {
          const failure = error instanceof Error ? error.message : 'Companion could not start.'
          if (failure !== lastFailure) log(failure)
          lastFailure = failure
        }
        started(stop)
        await pause()
      }
    }
    const following = follow()
    const stop = async () => {
      isStopped = true
      endPause()
      await following
    }
  })
}
