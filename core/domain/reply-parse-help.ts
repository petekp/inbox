import type { Help } from '../../types'
import { isUsableLink } from './private-host'
import { commandStepForm, promptCommandHelp } from './step-forms'
import { CUT, dash } from './text'

/**
 * Commands that sign in or ask for a password. They need the person's own
 * terminal, so their button copies them instead of asking Claude to run them.
 * Each word counts only as a command or subcommand, as in `gh auth login`, so a
 * path or URL holding it, as in `curl https://x/login`, stays the agent's to run.
 */
const NEEDS_PERSON =
  /(?:^|[\s;&|])(?:login|logout|signin|sign-in|sudo|passwd|ssh-add|ssh-keygen)(?=[\s:]|$)|\binit --interactive\b/i

/** Commands that run on another computer, which a Run press would have the agent start from this one. */
const OTHER_COMPUTER = /(?:^|[\s;&|])(?:ssh|mosh)(?=\s)/

/**
 * Words a reply uses when only the person can run a command: their credentials, device or account. The inbox
 * model sometimes marks a command the reply merely asks the person to run as theirs, so a terminal step in a
 * reply with none of these words is the agent's to run.
 */
export const PERSON_ONLY_REASON =
  /credential|password|passphrase|secret|\btoken|\b2fa\b|\bmfa\b|\bdevice\b|phone|android|tablet|account|sign(?:ed)?[- ]?in|log(?:ged)?[- ]?in|only you|you hold|your (?:mac|machine|laptop|computer|keychain)|\bsudo\b/i

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function commandText(text: string): string {
  return text.trim().replace(/^!\s*/, '')
}

export function helpFields(tail: string[], source: string | null): { help: string; name: string | null } {
  const whole = tail.join('|').trim()
  if (tail.length <= 1 || (source !== null && source.includes(commandText(whole.replace(/^`|`$/g, '')))))
    return { help: whole, name: null }

  return { help: tail.slice(0, -1).join('|').trim(), name: dash(tail.at(-1)) }
}

export function readHelp(
  kind: string,
  value: string,
  name: string | null,
  blocks: string[],
  source: string | null,
): Help | null {
  const isQuoted = (text: string) => source === null || source.includes(text)
  const block = value.match(/^block\s+(\d+)$/i)
  const quoted = block ? (blocks[Number(block[1]) - 1] ?? '') : value.replace(/^`|`$/g, '')
  const isFromReply = (text: string) => !text.includes(CUT) && (block !== null || isQuoted(text))
  if (kind === 'open') {
    const path = value.replace(/^`|`$/g, '')
    const isPath = /[/.~]/.test(path) && !/^[a-z]+:/i.test(path) && path.length <= 300
    const standsAlone = (text: string) => new RegExp(`(?<![\\w.~-])${escaped(path)}(?![\\w/-])`).test(text)
    return isPath && (source === null || standsAlone(source)) ? { kind, path } : null
  }
  if (kind === 'copy') {
    return quoted.trim() !== '' && quoted.length <= 8000 && isFromReply(quoted) ? { kind, text: quoted, name } : null
  }
  if (kind === 'run' || kind === 'terminal') {
    const command = commandText(quoted)
    const isUsable = command !== '' && command.length <= 4000 && isFromReply(command)
    const typedInPrompt = isUsable ? promptCommandHelp(command) : null
    if (typedInPrompt) return typedInPrompt
    const isTheirs =
      NEEDS_PERSON.test(command) ||
      OTHER_COMPUTER.test(command) ||
      (kind === 'terminal' && (source === null || PERSON_ONLY_REASON.test(source)))
    return isUsable ? commandStepForm({ kind: isTheirs ? 'terminal' : 'run', command, name }) : null
  }
  if (kind === 'link') {
    try {
      const url = new URL(value)
      return isUsableLink(url) && isQuoted(value) ? { kind, url: url.href, name } : null
    } catch {
      return null
    }
  }

  return null
}
