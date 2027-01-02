import { readdir, readlink } from 'node:fs/promises'
import { join } from 'node:path'

import type { Run } from '../core/domain/gh'

const LSOF_TIMEOUT_MS = 5_000
/** macOS keeps it in a folder that a program started outside a shell may not have on its PATH. */
const LSOF = process.platform === 'darwin' ? '/usr/sbin/lsof' : 'lsof'

/** A file a process closed while its links were read has none. */
const linkOf = (path: string) => readlink(path).catch(() => '')

/**
 * The paths of the files process `pid` holds open, read from `/proc/<pid>/fd` where it exists and from `lsof`
 * elsewhere, or null when they cannot be read.
 */
export async function openFiles(run: Run, pid: number): Promise<string[] | null> {
  const folder = join('/proc', String(pid), 'fd')
  const links = await readdir(folder).catch(() => null)
  if (links !== null) return Promise.all(links.map(link => linkOf(join(folder, link))))
  const r = await run([LSOF, '-n', '-P', '-p', String(pid), '-F', 'n'], { cwd: '/', timeoutMs: LSOF_TIMEOUT_MS })
  if (r.code !== 0) return null

  return r.stdout.split('\n').flatMap(line => (line.startsWith('n') ? [line.slice(1)] : []))
}
