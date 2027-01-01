import type { Run } from '../../core/domain/gh'
import { joinPath } from '../../core/domain/local-paths'
import { PRESS_LABEL } from '../../core/remote/herdr-labels'
import { FetchedFiles } from './fetched-files'
import { REMOTE_WRITE, addressOn } from './machine'
import { placesOn } from './place'
import { PointPictures } from './point-pictures'
import { claimedPath } from './queue-io'
import type { QueueIo } from './queue-io'
import type { HereIo } from './run-here'
import type { SameIo } from './same-finds'
import type { TypedIo } from './typed-files'

type Ran = { code: number; stdout: string; stderr: string }

/** The calls of the Herdr app the look's files and commands go through. Only `main.ts` imports them. */
export type HerdrCalls = {
  exec: (
    command: string,
    args: string[],
    options: { cwd?: string; on?: string | null; timeout: number },
  ) => Promise<Ran>
  hc: (args: string[]) => Promise<Ran>
  readTextFile: (path: string, options?: { on?: string | null }) => Promise<string | null>
  writeTextFile: (path: string, text: string, expected: string | null) => Promise<null>
  home: () => string
  appHome: () => string
}

/** Runs a command on the machine `on`, or on this computer in the command's folder when `on` is null. */
function runOn({ exec }: HerdrCalls, on: string | null): Run {
  return (args, opts) =>
    exec(args[0] ?? '', args.slice(1), {
      ...(on === null ? { cwd: opts.cwd } : { on }),
      timeout: opts.timeoutMs,
    }).catch((e: unknown) => ({ code: 127, stdout: '', stderr: String(e) }))
}

const REMOTE_CHECK_MS = 10_000

/** The exit codes of `REMOTE_WRITE` itself, which ran and wrote nothing. Any other end may have written the file. */
const WRITE_REFUSED_CODES = new Set([1, 22])

/** Writes a new press file on `machine`: null when written, why when refused, `unsure` when the machine gave no answer. */
async function writeOn({ exec }: HerdrCalls, machine: string, path: string, text: string) {
  const [command = '', ...args] = REMOTE_WRITE
  const r = await exec(command, [...args, path, text], { on: machine, timeout: REMOTE_CHECK_MS }).catch(
    (e: unknown) => ({ code: null, stdout: '', stderr: String(e) }),
  )
  if (r.code === 0) return null
  const why = r.stderr.trim() || `could not write on ${machine}`
  return r.code !== null && WRITE_REFUSED_CODES.has(r.code) ? why : { unsure: why }
}

/**
 * The press queue's files and commands on `machine`, where the session's host runs: null for this computer, else a
 * machine's name, which Herdr reaches through herdr-core. Herdr's `writeTextFile` writes only here, so a file for
 * another machine goes through a command there.
 */
export function queueIoOn(calls: HerdrCalls, machine: string | null): QueueIo {
  const { hc, writeTextFile } = calls
  const hostRun = runOn(calls, machine)

  return {
    now: () => Date.now(),
    random: () => Math.random(),
    write: (path, text) =>
      machine === null
        ? writeTextFile(path, text, null).then(
            () => null,
            (e: unknown) => String(e),
          )
        : writeOn(calls, machine, path, text),
    isGone: async path => {
      const r = await hostRun(['test', '-e', path], { cwd: '/', timeoutMs: REMOTE_CHECK_MS })
      return r.code === 0 ? false : r.code === 1 ? true : null
    },
    async claim(path) {
      const moved = await hostRun(['mv', path, claimedPath(path)], { cwd: '/', timeoutMs: 5_000 })
      if (moved.code !== 0) return false
      await hostRun(['rm', '-f', claimedPath(path)], { cwd: '/', timeoutMs: 5_000 })
      return true
    },
    async wake(terminal, pressId) {
      try {
        await hc(['label', addressOn(machine, terminal), `${PRESS_LABEL}=${pressId}`])
      } catch {
        return
      }
    },
  }
}

/**
 * Makes the empty file `$1` with mode 0600, in a folder of mode 0700, and leaves one that is there as it is. Herdr's own
 * `writeTextFile` makes a file others can read, and keeps the mode of one it replaces.
 */
const MAKE_PRIVATE = [
  '-c',
  'umask 077; d=$(dirname "$1"); mkdir -p "$d" && chmod 700 "$d" && set -C && { true > "$1"; } 2>/dev/null; test -f "$1"',
  'sh',
]

/** The files of what the person typed, on this computer. Their words go only through the calls that take a file's text. */
function typedIoOn(calls: HerdrCalls): TypedIo {
  const run = runOn(calls, null)
  const folder = () => joinPath(calls.appHome(), 'inbox', 'drafts')
  const opts = { cwd: '/', timeoutMs: 5_000 }

  return {
    pathOf: name => joinPath(folder(), name),
    read: path => calls.readTextFile(path),
    write: calls.writeTextFile,
    make: async path => (await run(['sh', ...MAKE_PRIVATE, path], opts)).code === 0,
    removeEmpty: path => run(['sh', '-c', 'test -s "$1" || rm -f "$1"', 'sh', path], opts),
    changedAt: async path => {
      const { code, stdout } = await run(['stat', '-f', '%m', path], opts)
      return code === 0 && stdout.trim() !== '' ? Number(stdout) * 1_000 : null
    },
    names: async () => (await run(['ls', folder()], opts)).stdout.split('\n').filter(name => name.endsWith('.json')),
  }
}

/**
 * How the look runs commands and writes its press files, through Herdr's `calls`. Opens and copies run on
 * this computer. `placeOn` gives the press queue and session file of a host on any machine.
 */
export function herdrIo(calls: HerdrCalls) {
  const herdrRun = runOn(calls, null)
  const queueIo = queueIoOn(calls, null)

  const pictures = new PointPictures({
    home: () => calls.appHome(),
    run: herdrRun,
    runOn: machine => runOn(calls, machine),
    write: (path, text) => calls.writeTextFile(path, text, null),
  })

  const fetched = new FetchedFiles({
    appHome: calls.appHome,
    run: herdrRun,
    runOn: machine => runOn(calls, machine),
    write: (path, text) => calls.writeTextFile(path, text, null),
  })

  /**
   * What a press's opens and copies run with: the session's project folder, the machine its host runs on, and the
   * clipboard of the task `cx`.
   */
  const hereIo = (
    projectFolder: string | null,
    machine: string | null,
    cx: { write_to_clipboard(text: string): void },
  ): HereIo => ({
    machine,
    run: herdrRun,
    runThere: runOn(calls, machine),
    home: calls.home(),
    projectFolder,
    fetch: async wanted =>
      machine === null ? { path: wanted.path } : fetched.fetch({ ...wanted, machine, projectFolder }),
    copy: text => cx.write_to_clipboard(text),
  })

  const typedIo = typedIoOn(calls)
  const sameIo: SameIo = { ...typedIo, path: () => joinPath(calls.appHome(), 'inbox', 'finds', 'same.json') }

  return {
    queueIo,
    typedIo,
    sameIo,
    pictures,
    hereIo,
    tidyFetched: () => fetched.tidy(),
    run: herdrRun,
    placeOn: placesOn(calls, queueIo, m => queueIoOn(calls, m)),
  }
}
