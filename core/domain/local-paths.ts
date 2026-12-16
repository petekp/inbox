/** A Windows path from a drive, as `C:\Users` or `C:/Users`, or a Windows network path, as `\\server\share`. */
const WINDOWS_ROOT = /^([A-Za-z]:[\\/]|\\\\[^\\])/

/** A Windows path written with backslashes: from a drive, as `C:\Users`, or a network path, as `\\server\share`. */
const BACKSLASH_ROOT = /^([A-Za-z]:\\|\\\\[^\\])/

/**
 * Whether `path` is absolute: rooted at `/`, or a Windows path from a drive or a network share. A relative path would
 * resolve against whatever folder each file call or command runs in.
 */
export function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || isWindowsPath(path)
}

/** Whether `path` is a Windows path from a drive or a network share. */
export function isWindowsPath(path: string): boolean {
  return WINDOWS_ROOT.test(path)
}

/**
 * Whether `path` is absolute on the host of `hostPath`, a path there such as its home or project folder. A Windows path
 * counts only where `hostPath` is one too, since on macOS and Linux it is a relative name.
 */
export function isAbsolutePathOn(hostPath: string | null, path: string): boolean {
  return path.startsWith('/') || (hostPath !== null && isWindowsPath(hostPath) && isWindowsPath(path))
}

/**
 * The user's home folder: `HOME`, else `USERPROFILE`, which Windows sets in place of `HOME`. On Windows, a `HOME` that
 * is not a Windows path, such as `/c/Users/x`, gives way to `USERPROFILE`, since Node would read it from the current
 * drive. Null unless absolute.
 */
export function homeFolder(env: Readonly<Record<string, string | undefined>>): string | null {
  const { HOME, USERPROFILE } = env
  const isWindowsProfile = USERPROFILE !== undefined && isWindowsPath(USERPROFILE)
  const home = isWindowsProfile && !(HOME && isWindowsPath(HOME)) ? USERPROFILE : HOME || USERPROFILE

  return home && isAbsolutePath(home) ? home : null
}

/** The separator of paths under `path`: `\` under a Windows path written with backslashes, else `/`. */
export function pathSeparator(path: string): '\\' | '/' {
  return BACKSLASH_ROOT.test(path) ? '\\' : '/'
}

/** `names` under the folder `base`, joined with `base`'s separator. */
export function joinPath(base: string, ...names: string[]): string {
  const separator = pathSeparator(base)
  const folder = base.endsWith(separator) ? base.slice(0, -separator.length) : base

  return [folder, ...names].join(separator)
}
