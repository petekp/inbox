import { existsSync, watch } from 'node:fs'
import type { FSWatcher } from 'node:fs'
import { readdir, readlink, realpath } from 'node:fs/promises'
import { join } from 'node:path'

import type { RunWithInput } from '../../node-host/run'

const LSOF_TIMEOUT_MS = 5_000

/**
 * The conversation ids whose `presence/<id>.lock` in agy's data folder `cliDir` appear among `paths`, the files a
 * process holds open. agy holds the lock of the conversation its terminal shows open, and `/clear` closes it and opens
 * the new conversation's. The old lock file stays on disk.
 */
export function lockedConversations(paths: readonly string[], cliDirs: readonly string[]): string[] {
  const prefixes = cliDirs.map(dir => `${dir.replace(/\/+$/, '')}/presence/`)
  const ids = paths.flatMap(path => {
    const prefix = prefixes.find(p => path.startsWith(p))
    const name = prefix === undefined ? '' : path.slice(prefix.length)
    const isLock = name.endsWith('.lock') && !name.includes('/')

    return isLock ? [name.slice(0, -'.lock'.length)] : []
  })

  return [...new Set(ids)]
}

/** The paths after `n` in `lsof -F n` output. */
const lsofPaths = (stdout: string) => stdout.split('\n').flatMap(line => (line.startsWith('n') ? [line.slice(1)] : []))

/**
 * The conversations agy process `pid` holds open, read from `/proc/<pid>/fd` where it exists and from `lsof`
 * elsewhere, or null when its open files cannot be read.
 */
export async function openConversations({
  run,
  pid,
  cliDir,
  procDir = '/proc',
  lsof = 'lsof',
}: {
  run: RunWithInput
  pid: number
  cliDir: string
  procDir?: string
  lsof?: string
}): Promise<string[] | null> {
  const cliDirs = [...new Set([cliDir, await realpath(cliDir).catch(() => cliDir)])]
  const fdDir = join(procDir, String(pid), 'fd')
  const fds = await readdir(fdDir).catch(() => null)
  if (fds !== null) {
    const paths = await Promise.all(fds.map(fd => readlink(join(fdDir, fd)))).catch(() => null)
    return paths && lockedConversations(paths, cliDirs)
  }
  const r = await run([lsof, '-n', '-P', '-p', String(pid), '-F', 'n'], { cwd: '/', timeoutMs: LSOF_TIMEOUT_MS }).catch(
    () => null,
  )

  return r?.code === 0 ? lockedConversations(lsofPaths(r.stdout), cliDirs) : null
}

/**
 * Watches agy's presence folder in `cliDir` with one watcher for the process, started at the first subscription. Each
 * subscriber gets the conversation id of every lock created there, as `/clear` creates the new conversation's lock
 * about 50 ms after Enter. A subscription returns its stop, or null when the folder cannot be watched. `close` ends the
 * watcher.
 */
export function lockWatcher(cliDir: string): {
  subscribe: (created: (conversationId: string | null) => void) => (() => void) | null
  close: () => void
} {
  const dir = join(cliDir, 'presence')
  const subscribers = new Set<(conversationId: string | null) => void>()
  let watcher: FSWatcher | null = null
  const started = (): boolean => {
    if (watcher !== null) return true
    try {
      const w = watch(dir, (event, name) => {
        const file = typeof name === 'string' ? name : ''
        const isCreated = event === 'rename' && file.endsWith('.lock') && existsSync(join(dir, file))
        if (isCreated) for (const created of [...subscribers]) created(file.slice(0, -'.lock'.length))
      })
      w.unref()
      w.on('error', () => {
        w.close()
        if (watcher !== w) return
        watcher = null
        for (const changed of [...subscribers]) changed(null)
      })
      watcher = w
      return true
    } catch {
      return false
    }
  }

  return {
    subscribe: created => {
      if (!started()) return null
      subscribers.add(created)
      return () => void subscribers.delete(created)
    },
    close: () => {
      watcher?.close()
      watcher = null
    },
  }
}
