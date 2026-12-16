/** A Windows path from a drive, as `C:\Users` or `C:/Users`, or a Windows network path, as `\\server\share`. */
const WINDOWS_ROOT = /^([A-Za-z]:[\\/]|\\\\[^\\])/

/** A Windows path written with backslashes: from a drive, as `C:\Users`, or a network path, as `\\server\share`. */
const BACKSLASH_ROOT = /^([A-Za-z]:\\|\\\\[^\\])/

/**
 * Whether `path` is absolute: rooted at `/`, or a Windows path from a drive or a network share. A relative path would
 * resolve against whatever folder each file call or command runs in.
 */
export function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || WINDOWS_ROOT.test(path)
}

/** The user's home folder: `HOME`, else `USERPROFILE`, which Windows sets in place of `HOME`. Null unless absolute. */
/**
 * Whether `path` is absolute on the host whose home folder is `home`. A Windows path counts only where the home folder
 * is one too, since on macOS and Linux it is a relative name.
 */
export function isAbsolutePathOn(home: string | null, path: string): boolean {
  return path.startsWith('/') || (home !== null && WINDOWS_ROOT.test(home) && WINDOWS_ROOT.test(path))
}

export function homeFolder(env: Readonly<Record<string, string | undefined>>): string | null {
  const home = env.HOME || env.USERPROFILE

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
