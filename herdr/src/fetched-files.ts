import { CHANGED_CODE, FIND_AGENT_FILE, FIND_BESIDE, READ_PARTS } from '../../core/domain/agent-file-read'
import { COMPARISON_MARKER, comparisonIn, type Comparison } from '../../core/domain/comparison'
import { FILE_REFUSALS } from '../../core/domain/file-text'
import type { Run } from '../../core/domain/gh'
import { joinPath } from '../../core/domain/local-paths'
import { isProgramType, isShownInFinderByType } from '../../core/domain/open-targets'
import { isPage, isPicture, namedFiles } from '../../core/domain/page-files'
import {
  comparisonArgv,
  dropArgv,
  fetchArgv,
  namesArgv,
  placeArgv,
  redrawArgv,
  splitArgv,
  startArgv,
  tidyArgv,
} from './fetched-scripts'

const MB = 1024 * 1024
/** The largest file a press fetches. */
const MOST_FILE_BYTES = 100 * MB
/** The most one press brings: a page with the files it loads, and the previews it shows with theirs. */
const MOST_PRESS_BYTES = 200 * MB
const MOST_PRESS_FILES = 200
/** How many names one call asks the machine for, since a command may only be so long. */
const MOST_ASKED = 100
const LONGEST_PLACE = 1000
/** How much one call brings. Herdr cuts what a command prints at 8 MB, and a call must end in time on a slow network. */
const PART_BYTES = 4 * MB
const MOST_IN_PART = 50
const PART_MS = 30_000
const FIND_MS = 15_000
const LOCAL_MS = 30_000
/** How many of a previews page's files are fetched at once. */
const PREVIEWS_AT_ONCE = 4

type FetchIo = {
  appHome: () => string
  run: Run
  runOn: (machine: string) => Run
  write: (path: string, text: string) => Promise<unknown>
}

/**
 * What a press fetches from `machine`: the file at `path`, a relative one from `projectFolder`. `shows` lists the files the
 * row recorded for a previews page to show. `stillRunning` hears before each step how long it may take.
 */
export type Wanted = {
  machine: string
  path: string
  projectFolder: string | null
  shows: readonly string[]
  stillRunning: (withinMs: number) => void
}

/** A press being fetched, and the bytes and files it may still bring. */
type Press = Wanted & { room: { bytes: number; files: number } }

/** The copy on this computer, by its full path, or why there is none. */
export type Fetched = { path: string } | { why: string }

/** Why a file did not come. `isLost` says the machine stopped answering, so no other file would come either. */
class NotFetched extends Error {
  constructor(
    readonly why: string,
    readonly isLost = false,
  ) {
    super(why)
  }
}

type FoundFile = { name: string; size: number; state: string }
/** The folder a file was found in, by its path and its number on disk. */
type Folder = { path: string; number: string }
type Found = FoundFile & { folder: Folder }

/** A copy being brought up to date: its folder, this fetch's folder in it, and the files of each. */
type Copy = { folder: string; fresh: string; held: Map<string, string>; taken: Map<string, string> }

/** Where the copy of one file is, and for a comparison page its data and where in the file that starts. */
type Copied = { folder: string; name: string; comparison: { data: Comparison; at: number } | null }

const pathOf = ({ folder, name }: Copied) => joinPath(folder, 'files', name)

const isText = (value: unknown): value is string => typeof value === 'string'

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

const recordOf = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

function foundFile(value: unknown): FoundFile | null {
  const { name, size, state } = recordOf(value)
  const isSize = typeof size === 'number' && Number.isSafeInteger(size) && size >= 0

  return isText(name) && isText(state) && isSize ? { name, size, state } : null
}

const isPlainName = (name: string) => name !== '' && name !== '.' && name !== '..' && !/[/\0]/.test(name)

/** A path the machine gave, as one line of a row. */
const placeText = (path: string) => path.replace(/\p{Cc}+/gu, ' ').slice(0, LONGEST_PLACE)

/** Takes the room `file` needs from what the press has left, or gives false when it does not fit. */
function takesRoom({ room }: Press, file: FoundFile): boolean {
  const hasRoom = file.size <= MOST_FILE_BYTES && file.size <= room.bytes && room.files > 0
  if (hasRoom) {
    room.bytes -= file.size
    room.files -= 1
  }

  return hasRoom
}

const megabytes = (bytes: number) => `${Math.ceil(bytes / MB)} MB`

/** Cuts `files` into parts of one call each: a file's name, its state, where the part starts and its length. */
function partsOf(files: readonly FoundFile[]): { pieces: [string, string, number, number][]; bytes: number }[] {
  const parts: ReturnType<typeof partsOf> = []
  for (const { name, size, state } of files) {
    for (let start = 0; start < size;) {
      const last = parts.at(-1)
      const hasRoom = last !== undefined && last.bytes < PART_BYTES && last.pieces.length < MOST_IN_PART
      const part = hasRoom ? last : { pieces: [], bytes: 0 }
      if (!hasRoom) parts.push(part)
      const length = Math.min(size - start, PART_BYTES - part.bytes)
      part.pieces.push([name, state, start, length])
      part.bytes += length
      start += length
    }
  }

  return parts
}

/**
 * Copies of the files an agent on another machine offers, in a folder of the app home that only this user can open. A
 * press brings the file as it is then, with the files a page names beside it, and takes again only those that changed.
 */
export class FetchedFiles {
  private fetches = 0

  constructor(private readonly io: FetchIo) {}

  /** Drops the copies no press used for a day, and the oldest ones past the most they may take. */
  async tidy(): Promise<void> {
    await this.run(tidyArgv(this.store()))
  }

  /** Brings the file a press opens, and gives its copy. */
  async fetch(asked: Wanted): Promise<Fetched> {
    const wanted = { ...asked, room: { bytes: MOST_PRESS_BYTES, files: MOST_PRESS_FILES } }
    try {
      wanted.stillRunning(LOCAL_MS)
      await this.tidy()
      const copied = await this.copied(wanted, wanted.path)

      return {
        path: copied.comparison === null ? pathOf(copied) : await this.withPreviews(wanted, copied, copied.comparison),
      }
    } catch (e) {
      return { why: e instanceof NotFetched ? e.why : 'Inbox could not save it on this computer' }
    }
  }

  private store = () => joinPath(this.io.appHome(), 'inbox', 'fetched')

  private run = (argv: string[]) => this.io.run(argv, { cwd: '/', timeoutMs: LOCAL_MS })

  /** Runs a command here that must work, and gives what it printed. */
  private async done(argv: string[]): Promise<string> {
    const { code, stdout, stderr } = await this.run(argv)
    if (code !== 0) throw new Error(stderr)

    return stdout
  }

  /**
   * Brings the file at `path` into a folder in `store` and, for a page, what it loads from beside it. A comparison page
   * loads only its previews.
   */
  private async copied(wanted: Press, path: string, store = this.store()): Promise<Copied> {
    const found = await this.find(wanted, path)
    const from = [wanted.machine, found.folder.path, found.name].join('\n')
    if (!takesRoom(wanted, found)) throw new NotFetched('it is more than one press fetches')
    const copy = await this.started(store, from)
    try {
      await this.take(wanted, copy, found.folder, [found])
      const main = this.localPath(copy, found.name)
      const comparison = isPage(found.name) ? await this.comparisonOf(main) : null
      if (isPage(found.name) && comparison === null) await this.takeBeside(wanted, copy, found)
      const states = JSON.stringify(Object.fromEntries(copy.taken))
      wanted.stillRunning(LOCAL_MS)
      const isDownload = isShownInFinderByType(found.name)
      await this.done(placeArgv(copy.fresh, copy.folder, states, isDownload, [...copy.taken.keys()]))

      return { folder: copy.folder, name: found.name, comparison }
    } finally {
      await this.run(dropArgv(copy.fresh))
    }
  }

  /** What the machine has at `path`, or why it is not fetched. */
  private async find(wanted: Wanted, path: string): Promise<Found> {
    const { machine } = wanted
    const printed = recordOf(await this.ask(wanted, FIND_AGENT_FILE, [path, wanted.projectFolder ?? '']))
    const { kind, refused, folder, number } = printed
    const isFull = path.startsWith('/') || path.startsWith('~/') || wanted.projectFolder === null
    const at = placeText(
      isText(printed.path) ? printed.path : isFull ? path : joinPath(wanted.projectFolder ?? '', path),
    )
    if (refused === 'linked-out')
      throw new NotFetched(`it is a link to a file outside its folder, on ${machine} at ${at}`)
    if (refused === 'gone') throw new NotFetched(`it no longer exists on ${machine}`)
    if (refused === 'no-folder' || refused === 'not-a-file') throw new NotFetched(FILE_REFUSALS[refused])
    if (kind === 'folder')
      throw new NotFetched(`it is ${/\.app$/i.test(at) ? 'an app' : 'a folder'} on ${machine}, at ${at}`)
    const file = foundFile(printed)
    if (file === null || !isPlainName(file.name) || !isText(folder) || !isText(number)) throw this.unread(machine)
    const isProgram = kind !== 'file' || isProgramType(file.name)
    if (isProgram) throw new NotFetched(`it is a program on ${machine}, at ${at}`)
    if (file.size > MOST_FILE_BYTES)
      throw new NotFetched(
        `it is ${megabytes(file.size)}, and Inbox fetches files up to ${megabytes(MOST_FILE_BYTES)}. It is on ${machine} at ${at}`,
      )

    return { ...file, folder: { path: folder, number } }
  }

  private unread = (machine: string) => new NotFetched(`Inbox could not read it on ${machine}`)

  /** What a script that reads files prints on the machine. */
  private async ask({ machine, stillRunning }: Wanted, python: string, args: string[]): Promise<unknown> {
    const run = this.io.runOn(machine)
    stillRunning(3 * FIND_MS)
    const opts = { cwd: '/', timeoutMs: FIND_MS }
    const { code, stdout } = await run(['python3', '-c', python, ...args], opts)
    if (code === 0) return parsed(stdout)
    if ((await run(['true'], opts)).code !== 0) throw new NotFetched(`${machine} can't be reached`, true)
    if ((await run(['python3', '-c', ''], opts)).code !== 0)
      throw new NotFetched(`Inbox reads files with Python 3, which ${machine} does not have`, true)
    throw this.unread(machine)
  }

  /** Starts a fetch into the copy in `store` of what `from` names. */
  private async started(store: string, from: string): Promise<Copy> {
    const [folder = '', fresh = '', states = '', ...unchanged] = (await this.done(startArgv(store, from))).split('\n')
    if (!fresh.startsWith(joinPath(folder, 'new.'))) throw new Error('no folder for the fetch')
    const names = new Set(unchanged.map(name => name.replace(/^\.\//, '')))
    const held = Object.entries(recordOf(parsed(states))).flatMap(([name, state]) =>
      names.has(name) && isText(state) ? [[name, state] as const] : [],
    )

    return { folder, fresh, held: new Map(held), taken: new Map() }
  }

  private localPath({ folder, fresh, held, taken }: Copy, name: string): string {
    return joinPath(held.get(name) === taken.get(name) ? folder : fresh, 'files', name)
  }

  /** Brings the `files` in `folder` that the copy does not hold in the state they are in now. */
  private async take(wanted: Wanted, copy: Copy, folder: Folder, files: readonly FoundFile[]): Promise<void> {
    const due = files.filter(f => copy.held.get(f.name) !== f.state)
    const all = joinPath(copy.fresh, 'all')
    let bytes = 0
    for (const part of partsOf(due)) {
      bytes += part.bytes
      await this.takePart(wanted, folder, all, part.pieces, bytes)
    }
    let start = 0
    const cuts = due.map(({ name, size }) => {
      start += size

      return { name, size, start: start - size }
    })
    wanted.stillRunning(LOCAL_MS)
    if (due.length > 0) await this.done(splitArgv(all, joinPath(copy.fresh, 'files'), cuts))
    for (const f of files) copy.taken.set(f.name, f.state)
  }

  /** Adds the next part to the file `all`, which must then hold `bytes`. */
  private async takePart(
    { machine, stillRunning }: Wanted,
    folder: Folder,
    all: string,
    pieces: [string, string, number, number][],
    bytes: number,
  ): Promise<void> {
    stillRunning(PART_MS)
    const args = [folder.path, folder.number, JSON.stringify(pieces)]
    const argv = fetchArgv(machine, PART_MS / 1000, all, READ_PARTS, args)
    const { code, stdout } = await this.io.run(argv, { cwd: '/', timeoutMs: PART_MS + 5_000 })
    if (code === CHANGED_CODE) throw new NotFetched('it changed while Inbox fetched it')
    const isWhole = code === 0 && Number(stdout.trim()) === bytes
    if (!isWhole) throw new NotFetched(`the connection to ${machine} stopped before all of it came`, true)
  }

  /** Brings the files that the page `page` and its style files name, while they fit. One that is not there is left out. */
  private async takeBeside(wanted: Press, copy: Copy, page: Found): Promise<void> {
    const seen = new Set<string>()
    let due = await this.namesIn(copy, page.name)
    while (due.length > 0) {
      for (const name of due) seen.add(name)
      const fitting = (await this.besideFiles(wanted, page.folder, due)).filter(file => takesRoom(wanted, file))
      await this.take(wanted, copy, page.folder, fitting)
      const named: string[] = []
      for (const { name } of fitting)
        if (name.toLowerCase().endsWith('.css')) named.push(...(await this.namesIn(copy, name)))
      due = [...new Set(named)].filter(name => !seen.has(name))
    }
  }

  /** The files of `names` that the machine has in `folder`, each once. */
  private async besideFiles(wanted: Press, folder: Folder, names: readonly string[]): Promise<FoundFile[]> {
    const files: FoundFile[] = []
    for (let i = 0; i < names.length; i += MOST_ASKED) {
      const asked = new Set(names.slice(i, i + MOST_ASKED))
      const answer = await this.ask(wanted, FIND_BESIDE, [folder.path, folder.number, JSON.stringify([...asked])])
      for (const value of Array.isArray(answer) ? answer : []) {
        const file = foundFile(value)
        if (file !== null && asked.delete(file.name)) files.push(file)
      }
    }

    return files
  }

  private async namesIn(copy: Copy, name: string): Promise<string[]> {
    const written = new Set((await this.done(namesArgv(this.localPath(copy, name)))).split('\n'))

    return [...new Set([...written].flatMap(text => [...namedFiles(text, name).names]))]
  }

  /** The comparison the page at `path` holds, and where its data starts, or null for any other page. */
  private async comparisonOf(path: string): Promise<Copied['comparison']> {
    const { code, stdout } = await this.run(comparisonArgv(path))
    if (code === 0 && stdout === '') return null
    const tooLarge = new NotFetched('its comparison is too large to show')
    if (code !== 0) throw tooLarge
    const end = stdout.indexOf('\n')
    try {
      const data = comparisonIn(COMPARISON_MARKER + stdout.slice(end + 1))

      return data && { data, at: Number(stdout.slice(0, end)) }
    } catch {
      throw tooLarge
    }
  }

  /**
   * The previews page `page` with each preview's path changed to its copy here. A preview the row did not record, or that
   * did not come, keeps only its name, so the page shows no file of this computer in its place. The copies go below the
   * page, since Safari shows a local page no file from outside its folder.
   */
  private async withPreviews(
    wanted: Press,
    page: Copied,
    { data, at }: NonNullable<Copied['comparison']>,
  ): Promise<string> {
    const shown = data.choices.flatMap(choice => {
      const { preview } = recordOf(choice)

      return isText(preview) && preview.startsWith('/') ? [preview] : []
    })
    const due = [...new Set(shown)].filter(p => wanted.shows.includes(p) && (isPage(p) || isPicture(p)))
    const copies = new Map<string, Copied>()
    const shownIn = joinPath(page.folder, 'shown')
    for (let i = 0; i < due.length; i += PREVIEWS_AT_ONCE) {
      const group = due.slice(i, i + PREVIEWS_AT_ONCE)
      await Promise.all(
        group.map(async path => {
          const copy = await this.copied(wanted, path, shownIn).catch((e: unknown) => {
            if (e instanceof NotFetched && !e.isLost) return null
            throw e
          })
          if (copy !== null) copies.set(path, copy)
        }),
      )
    }
    const choices = data.choices.map(choice => {
      const { preview, ...rest } = recordOf(choice)
      if (!isText(preview) || !preview.startsWith('/')) return choice
      const copy = copies.get(preview)

      return copy === undefined ? { ...rest, elsewhere: preview } : { ...rest, preview: pathOf(copy) }
    })
    this.fetches += 1
    const text = joinPath(page.folder, `data-${Date.now()}-${this.fetches}`)
    await this.io.write(text, JSON.stringify({ ...data, choices }))
    const to = joinPath(shownIn, page.name)
    const folders = [...copies.values()].map(copy => copy.folder)
    await this.done(redrawArgv(pathOf(page), at, text, to, folders)).finally(() => this.run(dropArgv(text)))

    return to
  }
}
