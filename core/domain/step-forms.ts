// The forms a task's step takes besides a web link, a path and a shell command for this computer: a link that opens an
// app, a file:// link, a command typed in the agent's prompt, and a command for another computer.

import type { Help } from '../../types'
import { isUsableLink } from './private-host'
import { clipLabel } from './text'

/** Schemes that run script or carry their content instead of opening an app. */
const CONTENT_SCHEMES = /^(?:javascript|data|vbscript|blob|about)$/i

const APP_LINK = /^([a-z][a-z0-9+.-]*):(\/\/)?\S+$/i

/**
 * Whether `text` is a link that opens an app, such as "x-apple.systempreferences:com.apple.preference.security" or
 * "vscode://file/a.ts": a scheme other than http, https or file, written with "//" or with a dot in the scheme, so
 * "localhost:3000" stays a command.
 */
export function isAppLink(text: string): boolean {
  const [, scheme = '', slashes] = APP_LINK.exec(text) ?? []
  const isOtherScheme = scheme !== '' && !/^(?:https?|file)$/i.test(scheme) && !CONTENT_SCHEMES.test(scheme)

  return isOtherScheme && (slashes !== undefined || scheme.includes('.'))
}

/** The apps whose links have a scheme that does not name them. */
const APP_NAMES: ReadonlyMap<string, string> = new Map([['x-apple.systempreferences', 'System Settings']])

/**
 * The name a link's button gives it: the site for a web link, the app for a link that opens one, or the link itself
 * when it does not parse.
 */
export function linkName(url: string): string {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return url
  }
  const { protocol, host } = parsed
  if (/^https?:$/.test(protocol)) return host
  const scheme = protocol.slice(0, -1)

  return APP_NAMES.get(scheme.toLowerCase()) ?? `${scheme} link`
}

/** The path a file:// link names on this computer, or null for any other text. */
function fileLinkPath(text: string): string | null {
  if (!/^file:\/\//i.test(text)) return null
  try {
    const url = new URL(text)
    const isThisComputer = url.host === '' || url.host === 'localhost'
    return isThisComputer && url.pathname !== '/' ? decodeURIComponent(url.pathname) : null
  } catch {
    return null
  }
}

/**
 * What opens a link: an https link, an http link to a private host, a link that opens an app, or a file:// link, which
 * opens its path. Null for text that is no link, and 'refused' for a link the inbox does not keep.
 */
export function linkTarget(link: string): Help | null | 'refused' {
  const path = fileLinkPath(link)
  if (path !== null) return { kind: 'open', path }
  const isAppStep = isAppLink(link)
  if (!isAppStep && !/^https?:\/\//i.test(link)) return null
  try {
    const url = new URL(link)
    return isAppStep || isUsableLink(url) ? { kind: 'link', url: url.href, name: null } : 'refused'
  } catch {
    return 'refused'
  }
}

/** A command typed in the agent's prompt, such as "/feedback" or "/model opus": a slash and a lowercase name. */
const PROMPT_COMMAND = /^\/[a-z][\w-]*(?::[\w-]+)*(?=\s|$)/

export const isPromptCommand = (text: string) => PROMPT_COMMAND.test(text.trim())

/**
 * A command only the person can type, in the agent's prompt, as a Copy step. A Run press would ask the agent to run it,
 * and a shell cannot.
 */
export function promptCommandHelp(text: string): Help | null {
  const command = text.trim()

  return isPromptCommand(command) ? { kind: 'copy', text: command, name: clipLabel(command, 64) } : null
}

/** A step for another computer, written as "On <computer>: <step>", as in "On the build Mac: sudo reboot". */
const ON_COMPUTER = /^on\s+([^:\s][^:]{0,39}):\s+(\S.*)$/i

/** The computer a step written as "On <computer>: <step>" names, and its step, or null for any other step. */
export function onComputer(step: string): { computer: string; step: string } | null {
  const [, computer, rest] = ON_COMPUTER.exec(step.trim()) ?? []

  return computer && rest ? { computer: computer.trim(), step: rest } : null
}

/**
 * A command step in the form the inbox reads a step in: one written as "On <computer>: <command>" names that computer
 * and is never run here, and an app link opens its app. Applied to the inbox model's steps and to steps saved before
 * the inbox read these forms.
 */
export function commandStepForm(help: Help): Help {
  const isCommandHere = help.kind === 'run' || (help.kind === 'terminal' && help.computer === undefined)
  if (!isCommandHere) return help
  const elsewhere = onComputer(help.command)
  if (elsewhere !== null)
    return { kind: 'terminal', command: elsewhere.step, name: help.name, computer: elsewhere.computer }
  if (!isAppLink(help.command)) return help
  try {
    return { kind: 'link', url: new URL(help.command).href, name: help.name }
  } catch {
    return help
  }
}
