import { baseName } from './open-targets'
import { clipLabel } from './text'

/** What a tool call does, in the words that follow "Allow Claude to" in the permission row's title. */
export type ToolAction = {
  does: string
  /** The command or code the call runs, when `does` describes it instead of quoting it. */
  command?: string
}

/** What a permission dialog asks: its title's words after "Allow", and the command the title does not quote. */
export type PermissionAsk = { text: string; command?: string }

/** A tool call's arguments, each read as text, a list, an object or a file's name, and empty when the call gives none. */
export type ToolInput = ReturnType<typeof toolInput>

/** The most a title or the line under it quotes of a command. No more of one is saved or published. */
const COMMAND_CHARS = 100
const DESCRIPTION_CHARS = 80
const TITLE_CHARS = 160
const QUOTE_CHARS = 40

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

export function toolInput(input: Record<string, unknown>) {
  const raw = (key: string): string => (typeof input[key] === 'string' ? input[key] : '')
  const text = (key: string): string => clipLabel(oneLine(raw(key)), DESCRIPTION_CHARS)

  return {
    raw,
    text,
    file: (key: string): string => baseName(text(key)),
    list: (key: string): unknown[] => (Array.isArray(input[key]) ? input[key] : []),
    object: (key: string): Record<string, unknown> => ({ ...(input[key] as object | null | undefined) }),
    is: (key: string, otherwise = false): boolean => (typeof input[key] === 'boolean' ? input[key] : otherwise),
  }
}

export function permissionAsk(agent: string, { does, command }: ToolAction): PermissionAsk {
  return { text: clipLabel(`${agent} to ${does}`, TITLE_CHARS), ...(command ? { command } : {}) }
}

/** What a permission's `text` asks for without the agent it starts with, for a line that has no room for both. */
export const askedAction = (text: string): string => text.replace(/^\S+ to /, '')

/** The permission row for a dialog when the host cannot tell which call it is for. */
export const unnamedAsk = (agent: string): PermissionAsk => permissionAsk(agent, { does: 'use a tool' })

/** `text` in quotation marks, cut to a length a title holds. */
export const quoted = (text: string): string => `"${clipLabel(oneLine(text), QUOTE_CHARS)}"`

/** An agent's own description of a call, as the words after "to": "Run the tests." gives "run the tests". */
export function describedAction(description: string): string {
  const said = clipLabel(oneLine(description).replace(/[.?!:;,\s]+$/, ''), DESCRIPTION_CHARS)

  return /^[A-Z][a-z]/.test(said) ? said.charAt(0).toLowerCase() + said.slice(1) : said
}

/** A shell command: the agent's description with the command under it, else the command itself in the title. */
export function commandAction(command: string, description = ''): ToolAction {
  const shown = clipLabel(oneLine(command), COMMAND_CHARS)
  const said = describedAction(description)
  if (shown === '') return { does: said || 'run a command' }

  const saysOnlyTheCommand = [shown, `run ${shown}`].some(same => same.toLowerCase() === said.toLowerCase())

  return said && !saysOnlyTheCommand ? { does: said, command: shown } : { does: `run ${shown}` }
}

/** Code a call runs, which a title does not quote, since its first line seldom says what it does. */
export function codeAction(code: string, does: string): ToolAction {
  return { does, command: clipLabel(oneLine(code), COMMAND_CHARS) }
}

/** The site of `url`, or null when it is not a web address. */
export const siteOf = (url: string): string | null =>
  /^(?:https?|wss?):\/\/(?:[^/?#]*@)?(\[[^\]]*\]|[^/?#:]+)/i.exec(url.trim())?.[1] ?? null

export function filesAction(verb: string, paths: readonly unknown[]): string {
  const [first, ...rest] = paths.flatMap(path =>
    typeof path === 'string' && path.trim() ? [baseName(path.trim()) || path.trim()] : [],
  )
  if (first === undefined) return `${verb} files`

  return rest.length === 0 ? `${verb} ${first}` : `${verb} ${first} and ${rest.length} more`
}

/** A tool's or a server's name as its words: "createIssue", "create_issue" and "create-issue" give "create issue". */
function wordsOfName(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_-]+/)
    .filter(Boolean)
}

/** `does`, and in its own words an operation the Inbox has no words for: "use GitHub: pr merge". */
export function namingOperation(does: string, operation: string): string {
  const words = wordsOfName(operation).join(' ').toLowerCase()

  return words ? `${does}: ${words}` : does
}

const isSameWord = (a: string | undefined, b: string | undefined): boolean => a?.toLowerCase() === b?.toLowerCase()

/**
 * A server's name as the person set it up. Claude Code adds "claude_ai_" to a connector's name and "plugin_" with the
 * plugin's name to a plugin's server, which often repeats it, as in "plugin_slack_slack".
 */
export function serverName(server: string): string {
  const words = wordsOfName(server.replace(/^(?:claude_ai|plugin)_/, ''))
  const named = words.filter((word, n) => !isSameWord(word, 'mcp') && !isSameWord(word, words[n - 1]))
  const [first = server, ...rest] = named

  return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(' ')
}

/** A connected server's tool: "use Linear: create issue". Many servers start each tool's name with their own. */
export function serverToolAction(server: string, tool: string): ToolAction {
  const name = serverName(server)
  const nameWords = name.split(' ')
  const words = wordsOfName(tool)
  const startsWithServer = words.length > nameWords.length && nameWords.every((word, n) => isSameWord(word, words[n]))
  const does = (startsWithServer ? words.slice(nameWords.length) : words).join(' ').toLowerCase()

  return { does: `use ${name}: ${does}` }
}

/** A tool this Inbox has no words for. */
export const otherToolAction = (tool: string): ToolAction => ({
  does: `use its ${wordsOfName(tool).join(' ').toLowerCase()} tool`,
})
