import { lstat, mkdir, readdir, readFile } from 'node:fs/promises'

/** A saved file or folder that is damaged, or that another account could read or change. */
export class UnreadablePathError extends Error {
  constructor(readonly path: string) {
    super(`${path} cannot be read, or is not a private file or folder of yours.`)
    this.name = 'UnreadablePathError'
  }
}

export const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'

async function privateInfo(path: string) {
  const info = await lstat(path).catch(error => {
    if (isMissing(error)) return null
    throw new UnreadablePathError(path)
  })
  const isPrivate = info === null || (info.uid === process.getuid?.() && (info.mode & 0o077) === 0)
  if (!isPrivate) throw new UnreadablePathError(path)
  return info
}

/** Whether `folder` exists. Throws unless it is a real folder that only this account can use. */
export async function hasPrivateFolder(folder: string): Promise<boolean> {
  const info = await privateInfo(folder)
  if (info !== null && !info.isDirectory()) throw new UnreadablePathError(folder)
  return info !== null
}

export async function privateNames(folder: string): Promise<string[]> {
  if (!(await hasPrivateFolder(folder))) return []
  return readdir(folder).catch(() => {
    throw new UnreadablePathError(folder)
  })
}

export async function makePrivateFolder(folder: string): Promise<void> {
  await mkdir(folder, { recursive: true, mode: 0o700 }).catch(() => undefined)
  if (!(await hasPrivateFolder(folder))) throw new UnreadablePathError(folder)
}

/** The JSON in `file`, or null when it is missing. Throws unless it is a real file that only this account can use. */
export async function readPrivate(file: string): Promise<unknown> {
  const info = await privateInfo(file)
  if (info === null) return null
  if (!info.isFile()) throw new UnreadablePathError(file)
  let saved: unknown
  try {
    saved = JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if (isMissing(error)) return null
    throw new UnreadablePathError(file)
  }
  if (saved === null) throw new UnreadablePathError(file)
  return saved
}
