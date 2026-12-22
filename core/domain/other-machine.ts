import { isAbsolutePathOn, joinPath } from './local-paths'

/**
 * The Herdr machine a session runs on, when a look on another computer shows it, the folder its relative paths
 * start from, when its host names one, whether its host saves the opens and copies the look ran as a press's result,
 * and whether the look itself can read files from that machine (as Exact's bridge does via file snapshots).
 */
export type OtherMachine = {
  name: string
  projectFolder: string | null
  recordsLookCopies: boolean
  canOpenFiles?: boolean
}

/**
 * A host that names the computer a link opens on: `localhost` and names under it, 127.0.0.0/8, 0.0.0.0, [::1] and
 * 127.0.0.0/8 written as an IPv4-mapped IPv6 address.
 */
const LOOPBACK_HOST =
  /^(localhost|.+\.localhost|127(\.\d{1,3}){3}|0\.0\.0\.0|\[::1\]|\[::ffff:(7f[0-9a-f]{2}:[0-9a-f]{1,4}|127(\.\d{1,3}){3})\])$/i

/** Whether a link opens a page on the computer that opens it, so another computer cannot open it for the session. */
export function isLoopbackLink(url: string): boolean {
  const host = /^https?:\/\/(?:[^@/?#]*@)?(\[[^\]]*\]|[^:/?#]*)/i.exec(url)?.[1]

  return host !== undefined && LOOPBACK_HOST.test(host.replace(/\.$/, ''))
}

/** A path as the session's machine reads it from anywhere: a relative one starts from the project folder, when known. */
function pathThere(path: string, folder: string | null): string {
  const isFromAnywhere = isAbsolutePathOn(folder, path) || path.startsWith('~/') || folder === null

  return isFromAnywhere ? path : joinPath(folder, path.replace(/^\.\//, ''))
}

/** What a look on another computer copies instead of opening a path that only the session's machine has. */
export const pathCopy = (path: string, name: string, there: OtherMachine) => ({
  text: pathThere(path, there.projectFolder),
  name: `path to ${name}`,
})

/**
 * What a look on another computer copies instead of opening a loopback link or a link that opens an app, which would open
 * on the look's computer, or null for a web link any computer opens.
 */
export const linkCopy = (url: string, name: string) =>
  isLoopbackLink(url) || !/^https?:\/\//i.test(url) ? { text: url, name: `link to ${name}` } : null
