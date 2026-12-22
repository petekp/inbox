import type { Exchange, Help, Item, Ledger } from '../../types'
import { recommendedOption } from './ask-match'
import { keyWords, words } from './ask-words'
import { baseName } from './open-targets'
import { isUsableLink } from './private-host'
import { commandStepForm, promptCommandHelp } from './step-forms'
import { codeBlocks, CUT, dash } from './text'

const NL = '\n'
const MAX_HELPS = 3

/** Reads a kind the model wrote or an older version saved; anything but a task is a question. */
export function readKind(kind: string | null | undefined): Item['kind'] {
  return kind === 'task' || kind === 'do' ? 'task' : 'question'
}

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
const PERSON_ONLY_REASON =
  /credential|password|passphrase|secret|\btoken|\b2fa\b|\bmfa\b|\bdevice\b|phone|android|tablet|account|sign(?:ed)?[- ]?in|log(?:ged)?[- ]?in|only you|you hold|your (?:mac|machine|laptop|computer|keychain)|\bsudo\b/i

/** The rec an UPDATE line writes to take back an open question's recommendation, since its "-" keeps it. */
export const WITHDRAWN_REC = 'withdrawn'

/** Whether an UPDATE's rec takes back the recommendation: it reads "withdrawn" and names none of the question's options. */
export function withdrawsRec(rec: string | null, options: readonly string[]): boolean {
  return rec?.trim().toLowerCase() === WITHDRAWN_REC && recommendedOption([...options], rec) === null
}

export type Update = {
  closed: { id: string; outcome: string }[]
  added: (Omit<Item, 'id' | 'turn' | 'at' | 'helps' | 'from'> & { helps: Help[] })[]
  helped: { id: string; help: Help }[]
  /** New options, a new recommendation or a new ask for open questions. Null keeps what the question has. */
  updated: { id: string; options: string[] | null; rec: string | null; ask: string | null }[]
  /** Findings an item now asks about: an open item's id, or the place of a NEW item in `added`. */
  asked: { id: string; item: string | number }[]
  todos: string[]
  /**
   * The places in `added` of NEW lines whose recommendation nothing in the exchange said, once `exchangeChecked`
   * checked the update. Such a line that restates a question the agent recorded leaves its recommendation.
   */
  unsaidRecs?: ReadonlySet<number>
}

function readHelp(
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

function helpFields(tail: string[], source: string | null): { help: string; name: string | null } {
  const whole = tail.join('|').trim()
  if (tail.length <= 1 || (source !== null && source.includes(commandText(whole.replace(/^`|`$/g, '')))))
    return { help: whole, name: null }

  return { help: tail.slice(0, -1).join('|').trim(), name: dash(tail.at(-1)) }
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function commandText(text: string): string {
  return text.trim().replace(/^!\s*/, '')
}

function commandOf(help: Help): string | null {
  if (isCommand(help)) return help.command
  if (help.kind === 'copy') return commandText(help.text)

  return null
}

function isCommand(help: Help): help is Extract<Help, { kind: 'run' | 'terminal' }> {
  return help.kind === 'run' || help.kind === 'terminal'
}

/**
 * What a step does, so a step that does the same is not added twice. A command for another computer names it, so each
 * computer keeps its own step.
 */
function helpTarget(help: Help): string {
  if (help.kind === 'open') return `open ${help.path}`
  if (help.kind === 'link') return `link ${help.url}`
  if (isForOtherComputer(help)) return `command on ${help.computer.toLowerCase()}: ${commandOf(help)}`

  return `command ${commandOf(help)}`
}

/**
 * `helps` with `help` added, unless a step there does the same. A Copy step of a command gives way to a step with that
 * command. A step for another computer copies its command, so it covers a Copy step of it. It also covers the same
 * command for this computer, as the inbox model writes it, unless `isMeantHere`: a record names both.
 */
export function withHelp(helps: Help[], help: Help, isMeantHere = false): Help[] {
  const command = commandOf(help)
  const isCommandHere = isCommand(help) && !isForOtherComputer(help)
  const kept = isCommand(help) ? helps.filter(h => h.kind !== 'copy' || commandOf(h) !== command) : helps
  const mayBeCoveredThere = help.kind === 'copy' || (isCommandHere && !isMeantHere)
  const isCovered = kept.some(
    h => helpTarget(h) === helpTarget(help) || (mayBeCoveredThere && isForOtherComputer(h) && commandOf(h) === command),
  )

  return isCovered || kept.length >= MAX_HELPS ? kept : [...kept, help]
}

/** The steps a record adds to `helps`. A command for this computer that the record also names for another stays. */
export function withRecordedHelps(helps: Help[], recorded: Help[]): Help[] {
  const isMeantHere = (help: Help) =>
    isCommand(help) &&
    !isForOtherComputer(help) &&
    recorded.some(h => isForOtherComputer(h) && commandOf(h) === help.command)

  return recorded.reduce((all, help) => withHelp(all, help, isMeantHere(help)), helps)
}

/**
 * The open tasks a shell command the person ran completes: those whose run or
 * sign-in step is that exact command, so nothing closes on a guess. A task with
 * results stays open, since running its command does not say which result came.
 * A step for another computer does not count, since the command ran here.
 */
export function tasksRunBy(ledger: Ledger, command: string): Item[] {
  const typed = squash(command)
  const isRunHereBy = (h: Help) => isCommand(h) && !isForOtherComputer(h) && squash(h.command) === typed

  return ledger.items.filter(i => i.kind === 'task' && i.options.length === 0 && i.helps.some(isRunHereBy))
}

const isForOtherComputer = (h: Help): h is Extract<Help, { kind: 'terminal' }> & { computer: string } =>
  h.kind === 'terminal' && h.computer !== undefined

function squash(command: string): string {
  return command.trim().replace(/\s+/g, ' ')
}

const KEY_LINE = /^\s*[-*]?\s*(?:(NONE)(?::|\s|$)|(CLOSED|FIXED|ASKED|NEW|UPDATE|HELP|TODO)\s*:)\s*(.*)$/

function keyOf(line: string): { key: string; value: string } | null {
  const m = KEY_LINE.exec(line)

  return m ? { key: (m[1] ?? m[2])!, value: m[3] ?? '' } : null
}

/**
 * The model sometimes writes an answer, then a prose line that corrects it, and a whole second answer. The answer
 * it settled on is the last run of key lines that follows a prose line after an earlier run.
 */
function lastAnswerStart(lines: string[]): number {
  let start = 0
  let hasKeys = false
  let isAfterProse = false
  lines.forEach((line, i) => {
    if (keyOf(line)) {
      if (hasKeys && isAfterProse) start = i
      hasKeys = true
      isAfterProse = false
    } else if (line.trim() !== '') isAfterProse = true
  })

  return start
}

const LOCAL_DATABASE = /\blocal (?:database|db)\b/i
const DATA_LOAD = /\b(?:(?:load|import|fill|seed)(?:ed|ing|s)?|populat(?:e|es|ed|ing))\b/i

type ImportOffer = { path: string; description: Set<string>; ambiguousName: boolean }

function optionalLocalImports(reply: string): ImportOffer[] {
  const offers: ImportOffer[] = []
  const paths = reply.match(/(?:\.\/)?[\w.-]+\/(?:[\w.-]+\/)*[\w.-]+/g) ?? []
  for (const topic of reply.split(/\bseparately\b/i)) {
    if (
      PERSON_ONLY_REASON.test(topic) ||
      /\b(?:can(?:not|['’]t)|unable to) (?:run|execute|import|load|access|reach)\b/i.test(topic)
    )
      continue
    const statements = topic.split(/(?<=[.!?;])\s+|\n+/)
    for (const [i, statement] of statements.entries()) {
      const line = statement.trim()
      const description = [line, statements[i - 1] ?? ''].find(s => LOCAL_DATABASE.test(s) && DATA_LOAD.test(s))
      if (!description) continue
      const command = /^(?:please +)?(?:run|execute) +`?((?:\.\/)?[\w.-]+\/(?:[\w.-]+\/)*[\w.-]+)`?$/i
      const optional = /^(?:if|when(?:ever)?) you(?: want|(?: would|['’]d) like)\s+(.+)$/i
      const prefix = line.match(/^(.+?),\s*(?:you can\s+)?(.+?)[.!]?$/i)
      const suffix = line.match(/^(.+?)\s+((?:if|when(?:ever)?) you.+?)[.!;]?$/i)
      const withoutLead = (suffix?.[1] ?? '').replace(/^[^,]+,\s*(?:you can\s+)?/i, '')
      const matched = [
        [prefix?.[2], prefix?.[1]],
        [suffix?.[1], suffix?.[2]],
        [withoutLead, suffix?.[2]],
      ]
        .map(([cmd, opt]) => ({
          path: command.exec(cmd ?? '')?.[1],
          purpose: optional.exec(opt ?? '')?.[1] ?? '',
        }))
        .find(pair => pair.path !== undefined && pair.purpose !== '')
      const path = matched?.path
      const purpose = matched?.purpose ?? ''
      if (!path || !DATA_LOAD.test(purpose) || !/\b(?:data|database|db|csv|rows|records|fixtures)\b/i.test(purpose))
        continue
      const ambiguousName = paths.some(
        other => baseName(other) === baseName(path) && localPath(other) !== localPath(path),
      )
      offers.push({ path, description: keyWords(description), ambiguousName })
    }
  }
  return offers
}

function localPath(path: string): string {
  return path.replace(/^\.\//, '')
}

function isOptionalImportTask(item: Update['added'][number], offers: ImportOffer[]): boolean {
  if (item.kind !== 'task' || !offers.length) return false
  const ask = item.ask
    .trim()
    .replace(/\s*\((?:about )?(?:a|one|\d+) (?:minute|second)s?\)\s*[.!]?$/i, '')
    .replace(/[.!]$/, '')
  const execution = /^(?:please )?(?:run|execute|invoke)\s+(?:the )?(.+?)(?:\s+to\s+(.+))?$/i.exec(ask)
  if (!execution && !/^(?:load|import|seed|populate|fill)\b/i.test(ask)) return false
  const target = execution?.[1]?.replaceAll('`', '').toLowerCase()
  const purpose = execution ? execution[2] : ask
  return offers.some(({ path, description, ambiguousName }) => {
    const file = baseName(path)
    const stem = file.replace(/\.[^.]+$/, '').replace(/[-_]/g, ' ')
    const normalized = localPath(path)
    const names = [path, normalized, file, `${stem} script`, `${stem} command`]
    const sameFile = (p: string) => localPath(p) === normalized
    const linked = item.helps.some(h => isCommand(h) && sameFile(h.command))
    if (target ? !names.some(n => n.toLowerCase() === target) : !linked) return false
    if (
      purpose &&
      (!DATA_LOAD.test(purpose) || [...keyWords(purpose)].some(w => !DATA_LOAD.test(w) && !description.has(w)))
    )
      return false
    if (ambiguousName && (!target || localPath(target) !== normalized.toLowerCase()) && !linked) return false
    return item.helps.every(h => (isCommand(h) && sameFile(h.command)) || (h.kind === 'open' && sameFile(h.path)))
  })
}

/** HELP may quote the reply and its activity, or a transcript. Only a current exchange identifies the agent's own offer. */
export function parseReply(
  text: string,
  evidence: Pick<Exchange, 'reply' | 'activity'> | string | null = null,
): Update | null {
  const exchange = typeof evidence === 'object' ? evidence : null
  const source = typeof evidence === 'string' ? evidence : exchange && [exchange.reply, ...exchange.activity].join(NL)
  const blocks = source === null ? [] : codeBlocks(source)
  const closed: Update['closed'] = []
  const helped: Update['helped'] = []
  const updated: Update['updated'] = []
  const helps: { target: string; help: Help }[] = []
  const asks: { id: string; target: string }[] = []
  const todos: string[] = []
  let seen = 0
  const lines = text.split(NL)
  const newLines: (Update['added'][number] | undefined)[] = []

  for (const raw of lines.slice(lastAnswerStart(lines))) {
    const parsed = keyOf(raw)
    if (!parsed) continue
    seen += 1
    const key = parsed.key
    const value = dash(parsed.value) ?? ''
    if (key === 'NONE') continue
    if (key === 'CLOSED' || key === 'FIXED') {
      const [id, outcome] = value.split('|').map(s => s.trim())
      if (id && /^f\d/.test(id) === (key === 'FIXED')) closed.push({ id, outcome: outcome ?? '' })
    } else if (key === 'ASKED') {
      const [id, target] = value.split('|').map(s => s.trim())
      if (id && /^f\d+$/.test(id) && target) asks.push({ id, target })
    } else if (key === 'NEW') {
      const fields = value.split('|')
      const isLabelWords = /\s/.test((fields[1] ?? '').trim())
      const isLabelSkipped = isLabelWords && (!dash(fields[2]) || readsAsChoices(fields[2] ?? ''))
      const [kind, label, ask, ...rest] = (isLabelSkipped ? [fields[0], '-', ...fields.slice(1)] : fields).map(dash)
      // A sixth field is the design mark only when it reads "design" or "-", so an answer written after a stray "|"
      // in an older five-field line stays an answer.
      const last = rest.at(-1)
      const isDesignField = rest.length > 2 && (last === null || /^design$/i.test(last ?? ''))
      if (isDesignField) rest.pop()
      const rec = rest.length > 1 ? rest.pop() : null
      const given = rest.flatMap(o => o?.split(/\s+\/\s+/) ?? []).filter(Boolean)
      // A task's results are outcomes the person picks between, so a single one is not kept as a result.
      const options = readKind(kind) === 'task' && given.length < 2 ? [] : given
      if (!ask || (readKind(kind) === 'question' && isOnlyItsAnswers(ask, options))) {
        newLines.push(undefined)
        continue
      }
      const isDesignChoice = isDesignField && last !== null && readKind(kind) === 'question'
      const item = {
        kind: readKind(kind),
        label: label ?? null,
        ask,
        options,
        rec: readKind(kind) === 'question' ? recommendedOption(options, rec ?? null) : null,
        helps: [],
        ...(isDesignChoice ? { isDesignChoice } : {}),
      }
      newLines.push(item)
    } else if (key === 'TODO' && value && !isTakenUp(value, source)) {
      todos.push(value)
    } else if (key === 'UPDATE') {
      const [target, options, rec, ask] = value.split('|').map(dash)
      const id = target?.match(/\b(i\d+)\b/)?.[1]
      const choices = options ? options.split(/\s+\/\s+/).filter(Boolean) : null
      if (id) updated.push({ id, options: choices, rec: rec ?? null, ask: ask ?? null })
    } else if (key === 'HELP') {
      const [target, kind, ...tail] = value.split('|')
      const { help, name } = helpFields(tail, source)
      const parsed = readHelp((kind ?? '').trim(), help, name, blocks, source)
      if (parsed && target) helps.push({ target: target.trim(), help: parsed })
    }
  }
  for (const { target, help } of helps) {
    // Lenient about extra words: the model sometimes writes "open i9" for "i9".
    const n = target.match(/\bnew\s*(\d+)\b/i)
    const id = target.match(/\b(i\d+)\b/)?.[1]
    const item = n ? newLines[Number(n[1]) - 1] : undefined
    if (item) item.helps = withHelp(item.helps, help)
    else if (!n && id) helped.push({ id, help })
  }
  const scripts = exchange ? optionalLocalImports(exchange.reply) : []
  const added = newLines.filter(
    (item): item is Update['added'][number] => !!item && !isOptionalImportTask(item, scripts),
  )
  const asked: Update['asked'] = []
  for (const { id, target } of asks) {
    const n = target.match(/\bnew\s*(\d+)\b/i)
    const item = n ? added.indexOf(newLines[Number(n[1]) - 1]!) : target.match(/\b(i\d+)\b/)?.[1]
    if (item !== undefined && item !== -1) asked.push({ id, item })
  }

  return seen === 0 ? null : { closed, added, helped, updated, asked, todos }
}

/** A NEW line's options field: two or more answers of at most 5 words each, separated by " / ", and no question. */
function readsAsChoices(field: string): boolean {
  const text = field.trim()
  const choices = text.split(/\s+\/\s+/)

  return choices.length > 1 && !/[?？]$/.test(text) && choices.every(c => c !== '' && words(c).length <= 5)
}

/** Whether a question's ask is only its answer list: it reads as choices, and each option is one of its parts. */
function isOnlyItsAnswers(ask: string, options: readonly string[]): boolean {
  const parts = new Set(ask.split(/\s+\/\s+/).map(part => part.trim().toLowerCase()))

  return readsAsChoices(ask) && options.every(option => parts.has(option.trim().toLowerCase()))
}

function isTakenUp(work: string, reply: string | null): boolean {
  const key = [...keyWords(work)]
  const said = new Set(words(reply ?? ''))

  return key.length > 0 && key.filter(w => said.has(w)).length * 2 >= key.length
}

export function todoAsk(work: string): string {
  return `Ready to start on ${work.replace(/[.?!\s]+$/, '')}?`
}

/** Shell syntax a plain sentence does not use: a flag, `&&`, `||`, a pipe between words, or `$(`, `${` or `$NAME`. */
const SHELL_SYNTAX = /(?:^|\s)--?[A-Za-z]|&&|\|\||\s\|\s|\$[({A-Z_]/

/** A capitalized first word, such as "Press", "Double-tap" or "C", which starts a sentence and seldom a command. */
const CAPITALIZED_START = /^\p{Lu}[\p{L}\p{M}'’-]*(?=[\s,:;.!?]|$)/u

/**
 * A step for a task: a link, a file or a command. A step with no shell syntax that starts with a capitalized word or
 * ends as a sentence does is a plain instruction, and returns null.
 */
export function stepHelp(step: string): Help | null {
  const value = step.trim()
  if (/^https?:\/\//i.test(value)) return readHelp('link', value, null, [], null)
  const typedInPrompt = promptCommandHelp(value)
  if (typedInPrompt) return typedInPrompt
  if (/^(?:\/|~\/|\.{1,2}\/)\S*$/.test(value)) return readHelp('open', value, null, [], null)

  const isSentence = !SHELL_SYNTAX.test(value) && (CAPITALIZED_START.test(value) || /[.!?]$/.test(value))

  return value !== '' && !isSentence ? readHelp('terminal', value, null, [], null) : null
}
