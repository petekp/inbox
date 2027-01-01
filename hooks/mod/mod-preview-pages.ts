import { NO_POINT_PICTURES } from '../../core/domain/point-pictures'
import { foundToolPaths, toolPicturePaths } from '../../core/domain/tool-files'
import type { ToolFiles } from '../../core/domain/tool-files'
import { copyPictures, pictureFailure, syncPointPictures } from '../../core/runtime/point-pictures'
import type { PictureFiles } from '../../core/runtime/point-pictures'
import { previewFailure, previewPlace, writePreviewPages } from '../../core/runtime/preview-pages'
import type { PreviewPlace, PreviewSource, SessionPreviews } from '../../core/runtime/preview-pages'
import type { AgentTool } from '../../core/runtime/tools'
import { runOf } from './mod-commands'
import { comparePagePath } from './mod-plugin-files'
import type { Mod } from './mod-ports'

type PreviewCalls = Pick<Mod, 'commands' | 'history' | 'herdr' | 'pluginRoot'>

const madeFolders = new Set<string>()

/**
 * The engine reads and writes text alone, and has no call that copies, moves or removes a file or makes a folder, so
 * those run a command.
 */
function previewFiles(m: PreviewCalls): PictureFiles {
  const run = async (argv: string[]) => {
    const r = await m.commands.run(argv, { cwd: '/', timeoutMs: 5000 })
    if (r.exitCode !== 0) throw new Error(`${argv[0]} exited ${r.exitCode}: ${r.stderr.trim()}`)

    return r.stdout.trim()
  }
  const makeFolderOf = async (path: string) => {
    const folder = path.slice(0, path.lastIndexOf('/'))
    if (madeFolders.has(folder)) return
    await run(['mkdir', '-p', '-m', '700', '--', folder])
    madeFolders.add(folder)
  }

  return {
    list: folder => m.history.fs.list(folder).catch(() => []),
    read: async path => ((await m.commands.exists(path)) ? m.history.fs.read(path) : null),
    write: async (path, text) => {
      await makeFolderOf(path)
      await m.commands.write(path, text)
    },
    remove: async path => void (await run(['rm', '-f', '--', path])),
    size: path =>
      m.herdr.stat(path).then(
        s => (s.kind === 'file' ? s.size : null),
        () => null,
      ),
    copy: async (from, to) => {
      await makeFolderOf(to)
      await run(['cp', '--', from, to])
    },
    move: async (from, to) => void (await run(['mv', '-f', '--', from, to])),
    head: async (path, count) => {
      const bytes = await run(['od', '-An', '-v', '-tu1', '-N', String(count), path])
      return Uint8Array.from(bytes === '' ? [] : bytes.split(/\s+/).map(Number))
    },
    contentId: async path => Number((await run(['cksum', path])).split(' ')[0]).toString(16),
  }
}

/** Where the previews pages of conversation `id` go, or null when no state folder is known. */
export async function modPreviewPlace(m: PreviewCalls, id: string): Promise<PreviewPlace | null> {
  return previewPlace(await m.history.stateEnv(), 'claude-code', id)
}

/** What a call of `tool` names on this computer, and the copies of its pictures. */
export async function modToolFiles(
  m: PreviewCalls,
  id: string,
  tool: AgentTool,
  input: Record<string, unknown>,
): Promise<ToolFiles> {
  const copied = async () => {
    const place = await modPreviewPlace(m, id)
    const log = (text: string) => m.herdr.log(text)
    return place
      ? copyPictures(previewFiles(m), place, toolPicturePaths(tool, input), Date.now(), log)
      : NO_POINT_PICTURES
  }
  const [found, pictures] = await Promise.all([
    foundToolPaths(tool, input, { ...m.commands, run: runOf(m.commands) }),
    copied().catch(() => NO_POINT_PICTURES),
  ])

  return { ...found, pictures }
}

/** Writes the previews pages `s` names, removes its others, and keeps the pictures its questions name. A failure is logged. */
export async function writeModPreviewPages(m: PreviewCalls, place: PreviewPlace, s: PreviewSource): Promise<void> {
  const files = previewFiles(m)
  await writePreviewPages(files, place, s.ledger, comparePagePath(m.pluginRoot), Date.now()).catch((error: unknown) =>
    m.herdr.log(previewFailure(error)),
  )
  await syncPointPictures(files, place, s, Date.now()).catch((error: unknown) => m.herdr.log(pictureFailure(error)))
}

/** The previews pages of conversation `id`, or none when no state folder is known. */
export async function modSessionPreviews(m: PreviewCalls, id: string): Promise<SessionPreviews | undefined> {
  const place = await modPreviewPlace(m, id).catch(() => null)

  return place ? { place, write: s => writeModPreviewPages(m, place, s) } : undefined
}
