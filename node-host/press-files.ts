import { watch } from 'node:fs'
import type { FSWatcher } from 'node:fs'
import { lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import { pressFileProblem } from '../core/remote/press-file-checks'
import type { PressFiles } from '../core/remote/herdr-app'
import type { ModFiles } from '../core/remote/herdr-install'
import type { SweepFiles } from '../core/remote/herdr-sweep'
import { ensurePrivateDir } from './atomic-write'

/** Node's file calls for reading press folders. A file `pressFileProblem` names a problem with is not read. */
export const pressFiles: PressFiles = {
  list: folder => readdir(folder),
  read: async path => {
    const problem = pressFileProblem(await stat(path))
    if (problem) throw new Error(problem)

    return readFile(path, 'utf8')
  },
  move: (from, to) => rename(from, to),
  remove: path => rm(path, { force: true }),
}

/** Node's file calls for installing the inbox's Herdr mod and sweeping a Herdr app home. */
export const startFiles: ModFiles & SweepFiles = {
  kind: path =>
    lstat(path).then(
      s => (s.isSymbolicLink() ? 'link' : s.isDirectory() ? 'folder' : s.isFile() ? 'file' : 'other'),
      () => null,
    ),
  read: path => readFile(path, 'utf8'),
  write: async (path, text) => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
  },
  makeFolder: async path => void (await mkdir(path, { recursive: true })),
  move: (from, to) => rename(from, to),
  remove: path => rm(path, { force: true }),
  removeFolder: path => rm(path, { recursive: true, force: true }),
  list: async folder =>
    (await readdir(folder, { withFileTypes: true })).filter(e => e.isFile() || e.isDirectory()).map(e => e.name),
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** How long after a watch starts the folder is read again, since a watch can miss a write made as it starts. */
const WATCH_START_MS = 500

/**
 * What wakes a press follower: a watch on `folder`, made first if missing, owner-only when `isPrivate`, and of its
 * subfolders too when `isRecursive`. It wakes once the watch starts, `WATCH_START_MS` later for a write the watch
 * missed as it started, and on each change. It returns how to stop.
 */
export function watchedPresses(folder: string, isRecursive: boolean, isPrivate: boolean, log: (text: string) => void) {
  return (wake: () => void) => {
    let isStopped = false
    let watcher: FSWatcher | null = null
    let startRead: ReturnType<typeof setTimeout> | null = null
    let pending: ReturnType<typeof setImmediate> | null = null
    const changed = () => {
      if (pending || isStopped) return
      pending = setImmediate(() => {
        pending = null
        if (!isStopped) wake()
      })
      pending.unref()
    }
    void (isPrivate ? ensurePrivateDir(folder) : mkdir(folder, { recursive: true }))
      .then(() => {
        if (isStopped) return
        watcher = watch(folder, { recursive: isRecursive }, changed)
        watcher.on('error', err => log(`Presses not watched: ${message(err)}`))
        wake()
        startRead = setTimeout(wake, WATCH_START_MS)
        startRead.unref()
      })
      .catch((err: unknown) => log(`Presses not watched: ${message(err)}`))

    return () => {
      isStopped = true
      watcher?.close()
      if (startRead) clearTimeout(startRead)
      if (pending) clearImmediate(pending)
    }
  }
}

/** Runs `fn` every `ms` without keeping the process running, and returns how to stop. */
export function unrefEvery(ms: number, fn: () => void): () => void {
  const timer = setInterval(fn, ms)
  timer.unref()

  return () => clearInterval(timer)
}
