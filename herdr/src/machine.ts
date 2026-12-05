/**
 * Herdr names a terminal on another machine `machine/t7`, and a terminal on this computer `t7`. A host on that
 * machine labels and publishes under its own names, so its session file names the bare `t7`.
 */

/** The machine a terminal address names, or null for this computer. */
export function machineOf(address: string): string | null {
  const slash = address.indexOf('/')

  return slash > 0 ? address.slice(0, slash) : null
}

/** The address Herdr reaches a terminal by from this computer: a bare name on `machine` gets its prefix. */
export function addressOn(machine: string | null, terminal: string): string {
  return machine === null || terminal.includes('/') ? terminal : `${machine}/${terminal}`
}

/** Prints the app home a host on another machine publishes to, as `herdrAppHome` in `core/remote/herdr.ts` picks it. */
export const REMOTE_APP_HOME = ['sh', '-c', 'printf %s "${HERDR_APP_HOME:-$HOME/.config/herdr-app}"']

/**
 * Writes `$2` to the new file `$1` on another machine, where Herdr's `writeTextFile` cannot write: it makes the folder,
 * refuses a relative path or a file that is there, and moves a temporary file into place, since hosts read only names ending in `.json`.
 */
export const REMOTE_WRITE = [
  'sh',
  '-c',
  'case "$1" in /*) ;; *) echo "$1 is not absolute" >&2; exit 22 ;; esac; if [ -e "$1" ]; then echo "$1 exists" >&2; exit 17; fi; mkdir -p "$(dirname "$1")" && printf %s "$2" > "$1.$$.tmp" && mv "$1.$$.tmp" "$1"',
  'sh',
]
