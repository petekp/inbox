import type { Run } from '../../core/domain/gh'
import { commandsAbove } from './ancestor-commands'

const PS_TIMEOUT_MS = 5_000

const CHAT_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/

/** The options of `codex` and `codex resume` that take a value, in Codex 0.180.0. */
const VALUE_OPTIONS = new Set(
  '-c --config --enable --disable --remote --remote-auth-token-env --env -m --model --local-provider -p --profile -s --sandbox -C --cd --add-dir -a --ask-for-approval'.split(
    ' ',
  ),
)

const FLAGS = new Set(
  '--strict-config --cloud --oss --approve-for-me --dangerously-bypass-approvals-and-sandbox --yolo --dangerously-bypass-hook-trust --worktree --search --no-alt-screen --no-daemon --all --include-non-interactive'.split(
    ' ',
  ),
)

/** They take every word up to the next option, so `codex -i a.png resume` opens a new chat with two images. */
const IMAGE_OPTIONS = new Set(['-i', '--image'])

/** An option with its value in the same word, such as `-mgpt-5` or `--model=gpt-5`. */
function isJoined(word: string): boolean {
  const name = word.startsWith('--') ? word.split('=', 1).join('') : word.slice(0, 2)

  return word.length > name.length && (VALUE_OPTIONS.has(name) || IMAGE_OPTIONS.has(name))
}

/** The words from the first one that is no option, or null when an option before it is unknown. */
function afterOptions(words: string[]): string[] | null {
  let at = 0
  for (let word = words[at]; word?.startsWith('-'); word = words[at]) {
    if (VALUE_OPTIONS.has(word)) at += 2
    else if (FLAGS.has(word) || isJoined(word)) at += 1
    else if (IMAGE_OPTIONS.has(word))
      do at += 1
      while (words[at]?.startsWith('-') === false)
    else return null
  }

  return words.slice(at)
}

/** The words after `codex` in a command line, or null for another program. */
function codexWords(command: string): string[] | null {
  const [program = '', ...words] = command.trim().split(/\s+/)

  return /(?:^|\/)codex$/.test(program) ? words : null
}

/** The subcommand of a `codex` command line and the words after it. A prompt's first word reads as one too. */
const subcommandOf = (command: string): string[] => afterOptions(codexWords(command) ?? []) ?? []

/**
 * The chat a `codex resume <id>` command line opens, or null for any other. `ps` prints a prompt with no quotes, so an
 * id counts only where Codex takes one: as the first word after the options of `resume`.
 */
export function resumedChatOf(command: string): string | null {
  const [name, ...words] = subcommandOf(command)
  const id = name === 'resume' ? afterOptions(words)?.[0] : undefined

  return id !== undefined && CHAT_ID.test(id) ? id : null
}

/** Whether a command line is `codex resume`, which opens a saved chat for a person, whether or not it names the chat. */
export const isResume = (command: string): boolean => subcommandOf(command)[0] === 'resume'

/** Whether a command line is `codex exec resume`, which runs a saved chat with no person in it. */
export function isExecResume(command: string): boolean {
  const [name, ...words] = subcommandOf(command)

  return (name === 'exec' || name === 'e') && words.includes('resume')
}

/** The command line of process `pid`, or an empty one when it cannot be read. */
export async function commandOf(run: Run, pid: number): Promise<string> {
  const ps = await run(['ps', '-ww', '-o', 'args=', '-p', String(pid)], { cwd: '/', timeoutMs: PS_TIMEOUT_MS })

  return ps.code === 0 ? ps.stdout : ''
}

/** Whether the nearest Codex process that `pid` runs under is a `codex exec resume`. */
export async function isInExecResume(run: Run, pid: number): Promise<boolean> {
  for await (const command of commandsAbove(run, pid)) if (codexWords(command) !== null) return isExecResume(command)

  return false
}
