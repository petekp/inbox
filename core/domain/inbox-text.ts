import type { Closed, Finding, Item, Ledger, Point, Told } from '../../types'
import type { DelegateRead, DelegateSession } from '../remote/hc-terminals'
import { NL, outcomeText } from './ledger-prompt'
import { isInboxRow } from './inbox-rows'
import { reopenItem } from './ledger-close'
import type { Host } from './model-text'
import { pointStates, spotWords } from './point-answers'
import type { PointState } from './point-answers'
import { isOpen } from './status-limits'

export const START_TITLE =
  'inbox: where this session stands, as of the last reply. An "inbox:" text beside a later prompt replaces this.'

function surfaceAtStart(host: Host): string {
  return host.surface.charAt(0).toUpperCase() + host.surface.slice(1)
}

/** The tab the inbox shows: its label, and whether it shows a page instead of rows. */
export type ScreenTab = { label: string; isPage: boolean }

export function screenText(host: Host, isOpen: boolean, tab: ScreenTab | null): string {
  if (!isOpen) return `${surfaceAtStart(host)} is closed.`
  if (tab?.isPage)
    return `${surfaceAtStart(host)} is open beside the conversation, on its ${tab.label} tab, which shows a guide to the session's work, not rows.`

  return `${surfaceAtStart(host)} is open beside the conversation, ${tab ? `on its ${tab.label} tab, ` : ''}listing every open item.`
}

export function latestBatch(ledger: Ledger): Item[] {
  return ledger.batchTurn === 0 ? [] : ledger.items.filter(i => i.turn === ledger.batchTurn && !isInboxRow(i))
}

function pointText({ number, point, answer, isAnswered }: PointState): string {
  const comment = answer?.comment?.replace(/\s+/g, ' ')
  const given = isAnswered
    ? comment
      ? `comment${answer?.spot ? ` about the place ${spotWords(answer.spot)}` : ''}: ${comment}`
      : 'OK'
    : 'not answered'
  const said = point.isAnswerComing ? 'their answer is on its way to you' : given

  return `${number} ${point.name} (${said})`
}

/** Each of `points` with its answer, as the agent reads them. */
export const pointsText = (points: readonly Point[]): string =>
  `points: ${pointStates(points, {}).map(pointText).join(' / ')}`

function describe(item: Item): string {
  const parts = [`"${item.ask}"`]
  if (item.options.length > 0) parts.push(`options: ${item.options.join(' / ')}`)
  if (item.points) parts.push(pointsText(item.points))
  if (item.rec) parts.push(`recommended: ${item.rec}${item.recReason ? `, because ${item.recReason}` : ''}`)
  if (item.kind === 'task') parts.push('an action for the user')

  return parts.join('; ')
}

function numberOf(label: string | null): number | null {
  const m = label?.match(/(?:^|[^A-Za-z\d])(?:[QqDd#]\s?)?(\d{1,2})(?!\d)/)

  return m ? Number(m[1]) : null
}

function answerableBatch(ledger: Ledger, promptTurn: number): Item[] {
  return ledger.batchTurn === promptTurn - 1 ? latestBatch(ledger) : []
}

function batchNumbers(batch: Item[]): Map<number, Item> {
  const hasLabels = batch.some(i => numberOf(i.label) !== null)
  const byNumber = new Map<number, Item>()
  batch.forEach((item, at) => {
    const n = hasLabels ? numberOf(item.label) : at + 1
    if (n !== null && !byNumber.has(n)) byNumber.set(n, item)
  })

  return byNumber
}

export function questionNumbers(ledger: Ledger, promptTurn: number): Map<string, number> {
  const numbers = new Map<string, number>()
  for (const [n, item] of batchNumbers(answerableBatch(ledger, promptTurn)))
    if (item.kind === 'question') numbers.set(item.id, n)

  return numbers
}

/**
 * The number a closed question had just before it closed, which its settled row keeps. An open question's comes from
 * `questionNumbers`, the numbers the agent reads, where a batch with no labels counts only the open ones.
 */
export function closedQuestionNumber(ledger: Ledger, closed: Closed, promptTurn: number): number | null {
  const closedSince = ledger.closed.filter(c => c.at >= closed.at).map(c => c.id)
  const before = closedSince.reduce(reopenItem, ledger)

  return questionNumbers(before, promptTurn).get(closed.id) ?? null
}

const LINE_ANSWER = /(?:^|\n)\s*(?:[QqDd#]\s?)?(\d{1,2})\s*[.):\-–]\s*\S/g

const INLINE_ANSWER = /\s(?:[QqDd#]\s?)?(\d{1,2})\s*[.)]\s+\S/g

const ACCEPT_ALL =
  /^\s*(go|go ahead|yes|yep|yeah|sure|ok|okay|sgtm|lgtm|sounds good|do it|proceed|all good|ship it)\s*[.!]*\s*$/i

const ACCEPT_RECS = /\b(all|both|everything|your)\b[^.\n]{0,40}\b(recommend\w*|recs?|suggest\w*|picks?|calls?)\b/i

/** What the agent reads beside a message the person typed, about `messages`, which they pressed before it. */
export function pressedFirstNote(host: Host, messages: string): string {
  return [
    `inbox: the user pressed this in ${host.surface} just before they typed this prompt. It counts the same as a message from them:`,
    messages,
    'The prompt is newer. Where the two differ, follow the prompt.',
  ].join(NL)
}

/** Two answers to one question as one message, when the person gave `later` before the agent read `earlier`. */
export const answeredAgainText = (earlier: string, later: string): string =>
  [
    earlier,
    'The user then answered again, before you had read the answer above. Where the two differ, follow this later one:',
    later,
  ].join(NL)

/** What the agent reads beside a message the person typed, about `earlier`, which they sent before it and it has not read. */
export function stillQueuedNote(earlier: string[]): string {
  const [them, two] = earlier.length === 1 ? ['it', 'the two'] : ['them', 'they']

  return `inbox: you may still get the user's earlier ${earlier.join(', and their earlier ')}. They typed this prompt after ${them}. Where ${two} differ, follow the prompt.`
}

/**
 * The line under `count` messages the person pressed before a message they typed. The agent usually reads the typed
 * message first. It can also read it later, or never, since the person can take back a message that waits.
 */
export function pressedEarlierLine(count: number): string {
  const [pressed, answers] = count === 1 ? ['this', 'this answer'] : ['these answers', 'these answers']

  return `The user pressed ${pressed} before the last message they typed. If that message is above, follow it where the two differ. If you see none, go by ${answers}.`
}

export function answerNote(ledger: Ledger, text: string): string | null {
  const lines: string[] = []
  const batch = answerableBatch(ledger, ledger.turn)

  if (batch.length > 0) {
    const numbers = new Set<number>()
    for (const m of text.matchAll(LINE_ANSWER)) numbers.add(Number(m[1]))
    if (/^\s*(?:[QqDd#]\s?)?\d{1,2}\s*[.):\-–]\s/.test(text)) {
      for (const m of text.matchAll(INLINE_ANSWER)) numbers.add(Number(m[1]))
    }
    const byNumber = batchNumbers(batch)
    for (const n of [...numbers].sort((a, b) => a - b)) {
      const item = byNumber.get(n)
      if (item) lines.push(`- ${n} → ${describe(item)}`)
    }
    if (lines.length === 0 && (ACCEPT_ALL.test(text) || ACCEPT_RECS.test(text))) {
      const withRecs = batch.filter(i => i.rec)
      if (withRecs.length > 0) {
        return [
          'inbox: if the user is accepting your recommendations, these are the open ones:',
          ...withRecs.map(i => `- ${i.label ?? '•'} → ${describe(i)}`),
        ].join(NL)
      }
    }
  }

  return lines.length === 0
    ? null
    : ["inbox: if the user's numbered lines answer your open items, these are the ones by number:", ...lines].join(NL)
}

function itemLine(item: Item): string {
  return `- ${item.label ? `(${item.label}) ` : ''}${describe(item)} (close id: ${item.id})`
}

function findingLine(finding: Finding): string {
  return `- ${finding.kind}: ${finding.title} (close id: ${finding.id})`
}

/** What the Status says the session is doing and how it is going. */
function statusSummaryLines(ledger: Ledger): string[] {
  const head = ledger.overview?.head ?? null
  const focus = head ? [head.title, head.description].filter(Boolean).join(': ') : ''
  const open = (ledger.overview?.subjects ?? []).filter(isOpen)

  return [
    ...(focus ? [`Working on: ${focus}`] : []),
    ...(open.length > 0 ? ['Where it stands:', ...open.map(s => `- ${s.name}: ${s.text || '-'} (${s.status})`)] : []),
  ]
}

const CARRY_TITLE =
  'inbox: where the work stood at the last reply. The "inbox:" text beside this prompt lists what waits on the user and what was closed.'

/** The mod's carry at a conversation's first prompt. The `inbox:` text beside that prompt already lists the open items and the closed ones. */
export function statusCarryText(ledger: Ledger): string | null {
  const lines = statusSummaryLines(ledger)

  return lines.length === 0 ? null : [CARRY_TITLE, ...lines].join(NL)
}

/** `unsent` holds the closes whose answer the person gave in the inbox and whose message has not reached the agent. */
export function carryText(ledger: Ledger, title: string, unsent: ReadonlySet<string> = new Set()): string | null {
  const findings = ledger.findings
  const lines = statusSummaryLines(ledger)
  if (lines.length === 0 && ledger.items.length === 0 && findings.length === 0) return null
  const out = [title, ...lines]
  if (ledger.items.length > 0) {
    out.push('Waiting on the user:')
    for (const item of ledger.items) out.push(itemLine(item))
  }
  if (findings.length > 0) {
    out.push('Findings you recorded, still open:')
    for (const f of findings) out.push(findingLine(f))
  }
  const closed = ledger.closed.filter(d => !unsent.has(d.id))
  if (closed.length > 0) {
    out.push('Recently closed:')
    for (const d of closed) out.push(`- "${d.ask}" → ${outcomeText(d)}`)
  }

  return out.join(NL)
}

export const CLOSE_ID_RULE = 'A close id is only for the inbox tools. Never write one in a reply.'

/** The open items and findings with their close ids, as the `inbox:` text lists them. */
export function openLines(ledger: Ledger): string[] {
  return [
    ...(ledger.items.length > 0
      ? ['Waiting on the user:', ...ledger.items.map(itemLine)]
      : ['Nothing is waiting on the user.']),
    ...(ledger.findings.length > 0 ? ['Findings you recorded, still open:', ...ledger.findings.map(findingLine)] : []),
  ]
}

/** Where a delegate session with no brief sends its questions and tasks: the session that started it, and the command that reaches it. */
export function delegateRoute(delegate: DelegateSession): string {
  return delegate.parent
    ? `the session in Herdr terminal ${delegate.parent}, with \`hc send ${delegate.parent}\``
    : 'the session that started this one'
}

const DELEGATE_LINE_START = 'This is a delegate session:'

function delegateLine(delegate: DelegateSession): string {
  const [route, parent] = delegate.brief
    ? [`put questions and tasks where your brief, ${delegate.brief}, says`, 'the session that started this one']
    : [`send questions and tasks to ${delegateRoute(delegate)}`, 'that session']

  return `${DELEGATE_LINE_START} record only findings, and ${route}. When ${parent} relays the user's answer to an open item, close the item with that answer.`
}

/** `delegate` names the session that started this one, or is null when this is not a delegate session. */
export function inboxText(
  host: Host,
  ledger: Ledger,
  isOpen: boolean,
  delegate: DelegateSession | null = null,
): string {
  return [
    `inbox: what waits on the user, as of your last reply. Anything not listed here is closed. ${CLOSE_ID_RULE}`,
    ...openLines(ledger),
    isOpen ? `The user has ${host.surface} open beside the conversation.` : `${surfaceAtStart(host)} is closed.`,
    ...(delegate ? [delegateLine(delegate)] : []),
  ].join(NL)
}

/**
 * The closes the agent has not read, and when the open list goes again with nothing the agent read before beside it,
 * as after a compaction, the ones it read before, under a header of their own. `pressedEarlier` names the closes whose
 * answer the person pressed before the message this goes beside.
 */
export function closedText(
  closed: Closed[],
  readBefore: Closed[] = [],
  pressedEarlier: ReadonlySet<string> = new Set(),
): string | null {
  if (closed.length === 0 && readBefore.length === 0) return null
  const advice = (d: Closed) => {
    if (d.how === 'dismissed') return '. Do not record it again unless the user asks for it back.'
    if (d.how === 'expired') return '. Ask it again if it still matters.'

    return pressedEarlier.has(d.id) ? `. ${pressedEarlierLine(1)}` : ''
  }
  const lines = (list: Closed[], header: string) =>
    list.length === 0 ? [] : [header, ...list.map(d => `- "${d.ask}" → ${outcomeText(d)}${advice(d)}`)]

  return [...lines(readBefore, 'Recently closed:'), ...lines(closed, 'Closed since you last read the inbox:')].join(NL)
}

export const TOLD_NOTHING: Told = { inbox: null, closed: [] }

/**
 * `unsent` holds the closes whose answer the person gave in the inbox and whose message has not reached the agent.
 * `delegate` is whether the session is a delegate. When the lookup could not read it, the delegate line the agent last
 * read stays. `pressedEarlier` is as `closedText` says.
 */
export function promptNotes(
  host: Host,
  ledger: Ledger,
  prompt: { text: string; isPress: boolean; isOpen: boolean },
  told: Told,
  unsent: ReadonlySet<string> = new Set(),
  delegate: DelegateRead = null,
  pressedEarlier: ReadonlySet<string> = new Set(),
): { notes: string[]; told: Told } {
  const notes: string[] = []
  const answer = prompt.isPress ? null : answerNote(ledger, prompt.text)
  if (answer) notes.push(answer)
  const isUnread = typeof delegate === 'string'
  const readLine = isUnread ? told.inbox?.split(NL).find(line => line.startsWith(DELEGATE_LINE_START)) : undefined
  const listed = inboxText(host, ledger, prompt.isOpen, isUnread ? null : delegate)
  const inbox = readLine ? `${listed}${NL}${readLine}` : listed
  const toldClosed = new Set(told.closed)
  const sendable = ledger.closed.filter(d => !unsent.has(d.id))
  const isResent = told.inbox === null && toldClosed.size > 0
  const closed = closedText(
    sendable.filter(d => !toldClosed.has(d.id)),
    isResent ? sendable.filter(d => toldClosed.has(d.id)) : [],
    pressedEarlier,
  )
  const isEmpty = ledger.items.length === 0 && ledger.findings.length === 0 && !inbox.includes(DELEGATE_LINE_START)
  if (!closed && (inbox === told.inbox || (isEmpty && told.inbox === null))) return { notes, told }
  notes.push(closed ? `${inbox}${NL}${closed}` : inbox)

  return { notes, told: { inbox, closed: ledger.closed.flatMap(d => (unsent.has(d.id) ? [] : [d.id])) } }
}
