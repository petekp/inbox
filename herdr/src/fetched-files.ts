import { CHANGED_CODE, FIND_AGENT_FILE, FIND_BESIDE, READ_PARTS } from '../../core/domain/agent-file-read'
import { COMPARISON_MARKER, comparisonIn, type Comparison } from '../../core/domain/comparison'
import { FILE_REFUSALS } from '../../core/domain/file-text'
import type { Run } from '../../core/domain/gh'
import { joinPath } from '../../core/domain/local-paths'
import { isProgramType, isShownInFinderByType } from '../../core/domain/open-targets'
import { besideNames, isPage, isPicture, MOST_NAMES } from '../../core/domain/page-files'
import type { LocalPart } from '../../types'
import {
  askedArgv,
  comparisonArgv,
  dropArgv,
  fetchArgv,
  namesArgv,
  OVERTAKEN_CODE,
  placeArgv,
  redrawArgv,
  splitArgv,
  startArgv,
  tidyArgv,
} from './fetched-scripts'
import {
  foundFile,
  isPlainName,
  isText,
  parsed,
  partsOf,
  placeText,
  recordOf,
  type Folder,
  type Found,
  type FoundFile,
} from './found-files'

const MB = 1024 * 1024
/** The largest file a press fetches. */
const MOST_FILE_BYTES = 100 * MB
/** The most one press brings: a page with the files it loads, and the previews it shows with theirs. */
const MOST_PRESS_BYTES = 200 * MB
const MOST_PRESS_FILES = 200
/** How many names one call asks the machine for, and how long they may be together, since a command may only be so long. */
const MOST_ASKED = 500
const MOST_ASKED_CHARS = 30_000
/** How many names the look reads at once, each in two forms, since reading them holds up its draws. */
const MOST_READ = 125
/** How often a press fetches, when each time the file or its copy changed meanwhile. */
const MOST_TRIES = 3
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

/**
 * A press being fetched, and the bytes and files it may still bring. `lacks` says whether files that its page loads are
 * left out. `copies` has the copy of each file it fetches, which two previews may share. On the last try, a preview that
 * still changes is left out.
 */
type Press = Wanted & {
  room: { bytes: number; files: number }
  lacks: LocalPart['lacks']
  copies: Map<string, Promise<Copied>>
  isLastTry: boolean
}

/** The copy on this computer, by its full path, and the files it lacks, or why there is none. */
export type Fetched = { path: string; lacks?: LocalPart['lacks'] } | { why: string }

/** Why a file did not come. `isLost` says the machine stopped answering, so no other file would come either. */
class NotFetched extends Error {
  constructor(
    readonly why: string,
    readonly isLost = false,
  ) {
    super(why)
  }
}

/** The file, or its copy here, changed since this press asked for it. */
class Overtaken extends Error {}

/** A copy being brought up to date: its folder, this fetch's folder in it, the folder that dates it, and the files of each. */
type Copy = { folder: string; fresh: string; asked: string; held: Map<string, string>; taken: Map<string, string> }

/** Where the copy of one file is, its files' states, and for a comparison page its data and where in the file that starts. */
type Copied = { folder: string; name: string; states: string; comparison: { data: Comparison; at: number } | null }

const pathOf = ({ folder, name }: Pick<Copied, 'folder' | 'name'>) => joinPath(folder, 'files', name)

const megabytes = (bytes: number) => `${Math.ceil(bytes / MB)} MB`

/** Takes the room `file` needs from what the press has left, or gives false and notes it as left out when it does not fit. */
function takesRoom(press: Press, file: FoundFile): boolean {
  const { room } = press
  const hasRoom = file.size <= MOST_FILE_BYTES && file.size <= room.bytes && room.files > 0
  if (hasRoom) {
    room.bytes -= file.size
    room.files -= 1
  } else press.lacks = 'some'

  return hasRoom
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
    try {
      asked.stillRunning(LOCAL_MS)
      await this.tidy()
      for (let tries = 0; tries < MOST_TRIES; tries += 1) {
        const fetched = await this.fetchOnce(asked, tries === MOST_TRIES - 1)
        if (fetched !== null) return fetched
      }

      return { why: 'it kept changing while Inbox fetched it' }
    } catch (e) {
      return { why: e instanceof NotFetched ? e.why : 'Inbox could not save it on this computer' }
    }
  }

  /**
   * Brings the file as it is now. Gives null when it or its copy changed meanwhile, or when a step here failed and a try is
   * left, since another press may have dropped the folder that step worked in.
   */
  private async fetchOnce(asked: Wanted, isLastTry: boolean): Promise<Fetched | null> {
    const room = { bytes: MOST_PRESS_BYTES, files: MOST_PRESS_FILES }
    const wanted: Press = { ...asked, room, lacks: undefined, copies: new Map(), isLastTry }
    try {
      const copied = await this.copied(wanted, wanted.path)
      const { comparison } = copied
      const path =
        comparison === null
          ? pathOf(copied)
          : await this.dated(since => this.withPreviews(wanted, copied, comparison, since))

      return { path, lacks: wanted.lacks }
    } catch (e) {
      const isTriedAgain = e instanceof Overtaken || !(e instanceof NotFetched || isLastTry)
      if (isTriedAgain) return null
      throw e
    }
  }

  private store = () => joinPath(this.io.appHome(), 'inbox', 'fetched')

  private run = (argv: string[]) => this.io.run(argv, { cwd: '/', timeoutMs: LOCAL_MS })

  /** Runs a command here that must work, and gives what it printed. */
  private async done(argv: string[]): Promise<string> {
    const { code, stdout, stderr } = await this.run(argv)
    if (code === OVERTAKEN_CODE) throw new Overtaken()
    if (code !== 0) throw new Error(stderr)

    return stdout
  }

  /** What `work` gives, with a folder that dates it, which goes once it ends. */
  private async dated<T>(work: (asked: string) => Promise<T>): Promise<T> {
    const asked = (await this.done(askedArgv(this.store()))).trim()
    try {
      return await work(asked)
    } finally {
      await this.run(dropArgv(asked))
    }
  }

  /**
   * Brings the file at `path` into a folder in `store` and, for a page, what it loads from beside it. A comparison page
   * loads only its previews.
   */
  private copied = (wanted: Press, path: string, store = this.store()): Promise<Copied> =>
    this.dated(async asked => {
      const found = await this.find(wanted, path)
      const from = [wanted.machine, found.folder.path, found.name].join('\n')
      const key = `${store}\n${from}`
      const copied = wanted.copies.get(key) ?? this.copiedSince(asked, wanted, found, { store, from })
      wanted.copies.set(key, copied)

      return copied
    })

  /** Brings `found` into the copy in `store` of what `from` names, for a press that the folder `asked` dates. */
  private async copiedSince(
    asked: string,
    wanted: Press,
    found: Found,
    { store, from }: { store: string; from: string },
  ): Promise<Copied> {
    if (!takesRoom(wanted, found)) throw new NotFetched('it is more than one press fetches')
    const copy = { ...(await this.started(store, from)), asked }
    try {
      await this.take(wanted, copy, found.folder, [found])
      const main = this.localPath(copy, found.name)
      const comparison = isPage(found.name) ? await this.comparisonOf(main) : null
      if (isPage(found.name) && comparison === null) await this.takeBeside(wanted, copy, found)
      const states = JSON.stringify(Object.fromEntries(copy.taken))
      wanted.stillRunning(LOCAL_MS)
      const isDownload = isShownInFinderByType(found.name)
      await this.done(placeArgv(copy, states, isDownload, [...copy.taken.keys()]))

      return { folder: copy.folder, name: found.name, states, comparison }
    } finally {
      await this.run(dropArgv(copy.fresh))
    }
  }

  /** What the machine has at `path`, or why it is not fetched. */
  private async find(wanted: Press, path: string): Promise<Found> {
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
    if (file.size > MOST_FILE_BYTES) {
      wanted.lacks = 'some'
      throw new NotFetched(
        `it is ${megabytes(file.size)}, and Inbox fetches files up to ${megabytes(MOST_FILE_BYTES)}. It is on ${machine} at ${at}`,
      )
    }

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
  private async started(store: string, from: string): Promise<Omit<Copy, 'asked'>> {
    const [folder = '', fresh = '', states = '', ...unchanged] = (await this.done(startArgv(store, from))).split('\n')
    if (!fresh.startsWith(joinPath(folder, 'new.'))) throw new Error('no folder for the fetch')
    const names = new Set(unchanged.map(name => name.replace(/^\.\//, '')))
    const held = Object.entries(recordOf(parsed(states))).flatMap(([name, state]) =>
      names.has(name) && isText(state) ? [[name, state] as const] : [],
    )

    return { folder, fresh, held: new Map(held), taken: new Map() }
  }

  private localPath({ folder, fresh, held, taken }: Copy, name: string): string {
    return pathOf({ folder: held.get(name) === taken.get(name) ? folder : fresh, name })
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
    if (code === CHANGED_CODE) throw new Overtaken()
    const isWhole = code === 0 && Number(stdout.trim()) === bytes
    if (!isWhole) throw new NotFetched(`the connection to ${machine} stopped before all of it came`, true)
  }

  /** Brings the files that the page `page` and its style files name, while they fit. One that is not there is left out. */
  private async takeBeside(wanted: Press, copy: Copy, page: Found): Promise<void> {
    const seen = new Set<string>()
    let sources = [page.name]
    while (sources.length > 0) {
      const fitting = await this.besideFiles(wanted, copy, page.folder, sources, seen)
      await this.take(wanted, copy, page.folder, fitting)
      sources = fitting.map(file => file.name).filter(name => name.toLowerCase().endsWith('.css'))
    }
  }

  /**
   * The files at or under `folder` that the copy's files `sources` name, while they fit. Adds each name to `seen`, and
   * skips those already there. Stops once a file is left out for want of room for another, so a page that names thousands
   * opens without asking for each, and at the most names read from one file.
   */
  private async besideFiles(
    wanted: Press,
    copy: Copy,
    folder: Folder,
    sources: readonly string[],
    seen: Set<string>,
  ): Promise<FoundFile[]> {
    const { room } = wanted
    const files: FoundFile[] = []
    let due: string[] = []
    let dueChars = 0
    const askForDue = async () => {
      const found = await this.foundBeside(wanted, folder, due)
      files.push(...found.filter(file => takesRoom(wanted, file)))
      due = []
      dueChars = 0
    }
    for (const source of sources) {
      let at = 0
      for (let read = 0; read < MOST_NAMES; read += MOST_READ) {
        const isFull = room.files === 0 && wanted.lacks === 'some'
        if (isFull) return files
        const { written, next } = await this.namesIn(copy, source, at)
        for (const name of besideNames(written, source)) {
          if (seen.has(name)) continue
          seen.add(name)
          if (due.length === MOST_ASKED || dueChars + name.length > MOST_ASKED_CHARS) await askForDue()
          due.push(name)
          dueChars += name.length
        }
        at = next
        if (at === 0) break
      }
      if (at > 0) wanted.lacks ??= 'maybe'
    }
    if (due.length > 0) await askForDue()

    return files
  }

  /** The files of `names` that the machine has in `folder`, each once. */
  private async foundBeside(wanted: Press, folder: Folder, names: readonly string[]): Promise<FoundFile[]> {
    const asked = new Set(names)
    const answer = await this.ask(wanted, FIND_BESIDE, [folder.path, folder.number, JSON.stringify(names)])

    return (Array.isArray(answer) ? answer : []).flatMap(value => {
      const file = foundFile(value)

      return file !== null && asked.delete(file.name) ? [file] : []
    })
  }

  /** The next `MOST_READ` names of files written in the copy's file `source` from `at`, and where to go on, or 0. */
  private async namesIn(copy: Copy, source: string, at: number): Promise<{ written: string[]; next: number }> {
    const printed = await this.done(namesArgv(this.localPath(copy, source), at, MOST_READ))
    const written = printed.trimEnd().split('\n')

    return { next: Number(written.pop()), written }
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
    asked: string,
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
      const ends = await Promise.allSettled(
        group.map(async path => {
          const copy = await this.copied(wanted, path, shownIn).catch((e: unknown) => {
            const isLeftOut = e instanceof NotFetched ? !e.isLost : e instanceof Overtaken && wanted.isLastTry
            if (isLeftOut) return null
            throw e
          })
          if (copy !== null) copies.set(path, copy)
        }),
      )
      const failed = ends.find(end => end.status === 'rejected')
      if (failed) throw failed.reason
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
    const from = { folder: page.folder, states: page.states, page: pathOf(page), asked }
    await this.done(redrawArgv(from, at, text, to, folders)).finally(() => this.run(dropArgv(text)))

    return to
  }
}
