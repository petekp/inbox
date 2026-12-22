import { isAbsolutePath } from '../../core/domain/local-paths'

/**
 * Herdr names a terminal on another machine `machine/t7`, and a terminal on this computer `t7`. A host on that
 * machine labels and publishes under its own names, so its session file names the bare `t7`.
 */

/** The machine a terminal address names, or null for this computer. */
export function machineOf(address: string): string | null {
  const slash = address.indexOf('/')

  return slash > 0 ? address.slice(0, slash) : null
}

/** The machine's part of a session's key: `local` for this computer, which no other machine's part can be. */
export function hostOf(machine: string | null): string {
  if (machine === null) return 'local'
  return machine === 'local' ? 'machine local' : machine
}

/** The address Herdr reaches a terminal by from this computer: a bare name on `machine` gets its prefix. */
export function addressOn(machine: string | null, terminal: string): string {
  return machine === null || terminal.includes('/') ? terminal : `${machine}/${terminal}`
}

/** The app home a terminal's label names, or null when it names none or a relative one. */
export function appHomeOf(label: string | undefined): string | null {
  return label !== undefined && isAbsolutePath(label) ? label : null
}

/**
 * Prints the app home a host on another machine publishes to, as `herdrAppHome` in `core/remote/herdr.ts` picks it,
 * for a host too old to name it in its terminal's `inbox.home` label. Herdr runs it in its own environment on that
 * machine, which has no `HERDR_APP_HOME` a host's terminal was started with.
 */
export const REMOTE_APP_HOME = ['sh', '-c', 'printf %s "${HERDR_APP_HOME:-$HOME/.config/herdr-app}"']

/**
 * Writes `$2` to the new file `$1` on another machine, where Herdr's `writeTextFile` cannot write. It makes the folder
 * and refuses a relative path. It writes a temporary file, since hosts read only names ending in `.json`, then links it
 * to `$1`, which fails when `$1` is there, so it never replaces a file. The temporary file goes in every case.
 */
export const REMOTE_WRITE = [
  'sh',
  '-c',
  'case "$1" in /*) ;; *) echo "$1 is not absolute" >&2; exit 22 ;; esac; tmp="$1.$$.tmp"; trap \'rm -f "$tmp"\' EXIT; mkdir -p "$(dirname "$1")" && printf %s "$2" > "$tmp" && ln "$tmp" "$1"',
  'sh',
]

/** Prints a checksum and the size of the file `$1` names, which a host replaces whole at each publish. */
export const REMOTE_SUM = ['cksum']
