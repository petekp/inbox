import type { PressFiles, PublishFiles } from '../../core/remote/herdr-app'
import type { ModFiles } from '../../core/remote/herdr-install'
import type { SweepFiles } from '../../core/remote/herdr-sweep'
import type { HerdrCalls } from './mod-herdr'
import { pathSeparator } from '../../core/domain/local-paths'

const FILE_TIMEOUT_MS = 5000

const parentOf = (path: string): string | null => {
  const cut = path.lastIndexOf(pathSeparator(path))
  return cut > 0 ? path.slice(0, cut) : null
}

/**
 * Whether `folder` is not there. The engine's failed listing does not say why it failed, so this lists the nearest
 * folder above it that can be listed: `folder` is gone when that listing lacks the next folder on its path. A folder
 * that is there but cannot be listed is not gone.
 */
async function isGone(list: HerdrCalls['list'], folder: string): Promise<boolean> {
  for (let child = folder, parent = parentOf(folder); parent !== null; child = parent, parent = parentOf(parent)) {
    const entries = await list(parent).catch(() => null)
    if (entries === null) continue
    const name = child.slice(parent.length + 1)
    return !entries.some(e => e.name === name)
  }
  return false
}

/**
 * The engine has no call that moves or removes a file, so those run `mv` and `rm`. A `mv` whose file is gone fails.
 * `list` rejects for a folder that is gone with the `ENOENT` code `isMissingFile` reads.
 */
export function herdrFiles(calls: HerdrCalls): PublishFiles & PressFiles & ModFiles & SweepFiles {
  const runOrThrow = async (argv: string[]) => {
    const r = await calls.run(argv, { cwd: '/', timeoutMs: FILE_TIMEOUT_MS })
    if (r.code !== 0) throw new Error(`${argv[0]} exited ${r.code}: ${r.stderr.trim()}`)
  }

  return {
    write: calls.write,
    read: calls.read,
    list: folder =>
      calls.list(folder).then(
        found => found.filter(e => e.kind === 'file' || e.kind === 'dir').map(e => e.name),
        async (err: unknown) => {
          throw (await isGone(calls.list, folder))
            ? Object.assign(new Error(`${folder} is gone`), { code: 'ENOENT' })
            : err
        },
      ),
    move: (from, to) => runOrThrow(['mv', '-f', '--', from, to]),
    remove: path => runOrThrow(['rm', '-f', '--', path]),
    removeFolder: path => runOrThrow(['rm', '-rf', '--', path]),
    makeFolder: path => runOrThrow(['mkdir', '-p', '--', path]),
    kind: path =>
      calls.stat(path).then(
        s => (s.isLink ? 'link' : s.kind === 'dir' ? 'folder' : s.kind),
        () => null,
      ),
  }
}
