import { prNeedsYou, readiness } from '../domain/prs'
import { RECORD_LIMITS, MAX_OPTIONS } from '../domain/field-limits'
import type {
  LocalPressOutcome,
  SessionKey,
  SessionRole,
  SessionState,
  SessionSummary,
  SummaryAsk,
  SummaryDelegate,
  SummaryFinding,
  SummaryHandedOff,
  SummaryPr,
  SummaryRowFeedback,
} from '../domain/session-tree'
import { isAskedForChoices } from '../domain/ask-match'
import { prPageOf } from '../domain/forge'
import type { SummaryPrAsk, SummaryPrMove } from '../domain/pr-ask'
import { stopsAgent } from '../domain/ask-order'
import { isMessageOnItsWay } from '../domain/last-actions'
import { lostTurn } from '../domain/presence'
import { clipLabel, drawableText } from '../domain/text'
import { resumeOf, stopText } from '../view/banners'
import { takesRemoteResume } from './remote-actions'
import { isMaybeStale, unsentWords } from '../view/band'
import { withDialogRow, type OpenDialog } from '../view/dialog-row'
import { feedbackText, feedbackTone, hasAge, isWithAgent } from '../view/feedback'
import { askedPrs, needsYouRows } from '../view/needs-you'
import { isWholePrSend } from '../view/pr-press'
import { threadSentIn } from '../view/pr-rows'
import { closedState, MAX_CLOSED } from '../domain/ledger-close'
import { isRowOpen, reopenOnFailure } from '../domain/ledger-reopen'
import { isDoneNoticeDue } from '../view/press-reducer'
import { rowPresses } from '../view/row-presses'
import { DOT, type ActionView, type RowView } from '../view/rows'
import type { SessionView } from '../view/session-view'
import { heldWorkOf } from '../view/status-goal-page'
import { stepLinksOf, type StepLinks } from './summary-steps'
import type { Closed, ClosedFinding, PrAsk, Session } from '../../types'

type SummaryInput = {
  sessionKey: SessionKey
  sessionId: string
  provider: string
  client: string
  host: string
  name: string
  project: string | null
  agent: string
  role?: SessionRole
  explicitParentKey?: SessionKey | null
  nativeParentKey?: SessionKey | null
  state?: SessionState
  writtenAt: number
  pid?: number | null
  session: Session
  view: SessionView
  openDialog?: OpenDialog | null
  canFocus?: boolean
  remoteActions?: readonly string[]
  unreachableSince?: number | null
  unreachableWhy?: string | null
  pressOutcomes?: Readonly<Record<string, LocalPressOutcome>>
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

function cutSummaryText(text: string, max = 140): string {
  return clipLabel(oneLine(text), max)
}

/** A row's status, whose parts keep `DOT` between them, since `exact/not-sent.contract` finds the first part by it. */
function cutStatusText(text: string): string {
  return clipLabel(text.split(DOT).map(oneLine).join(DOT), 100)
}

function holdsUpSubjectsOf(s: Session, itemId: string): string[] {
  return heldWorkOf(s.ledger.overview, itemId).map(w => w.name)
}

function toSummaryRowFeedback(row: RowView, view: SessionView, s: Session, now: number): SummaryRowFeedback | null {
  const read = { reportedAt: row.item?.reportedAt }
  const { out, again } = rowPresses(row.id, view.lastActions[row.id], { turns: s.presence, now }, read)
  const f = row.feedback
  const explained = again.includes('explain')
  if (!f) return explained ? { text: '', explained: true } : null
  const isExplaining = out.includes('explain')
  return {
    text: cutStatusText(feedbackText(f, 'herdr', row.otherMachine?.name ?? null)),
    tone: feedbackTone(f),
    ...(isExplaining ? { isExplaining: true } : {}),
    ...(explained ? { explained: true } : {}),
    ...(hasAge(f) ? { at: f.at } : {}),
  }
}

/** Longer than an agent's own note can be, since an answer copied from a host's dialog has no limit on its note. */
const MAX_OPTION_NOTE = 400

/** The notes of `options` that have one, or null when none does. */
function toOptionDescriptions(
  options: readonly string[],
  descriptions: Readonly<Record<string, string>>,
): Record<string, string> | null {
  const noted = options.flatMap(option => {
    const note = Object.hasOwn(descriptions, option) ? descriptions[option] : undefined
    return note ? [[option, cutSummaryText(note, MAX_OPTION_NOTE)] as const] : []
  })
  return noted.length > 0 ? Object.fromEntries(noted) : null
}

function toSummaryPrAsk(
  { is, refs }: PrAsk,
  actions: readonly ActionView[],
  views: Session['prViews']['views'],
): SummaryPrAsk | null {
  const [ref] = refs
  if (ref === undefined) return null
  const { url, headSha } = views[ref] ?? {}
  const moves = actions.flatMap(({ press, label, emphasis, hotkey = null, isOut }): SummaryPrMove[] =>
    isWholePrSend(press.action) && 'ref' in press
      ? [{ press: { action: press.action, ref: press.ref }, label, emphasis, hotkey, ...(isOut ? { isOut } : {}) }]
      : [],
  )

  return {
    refs,
    ...(is === 'order' ? {} : { url: prPageOf(url, ref), ...(headSha ? { headSha } : {}) }),
    moves,
  }
}

function toSummaryAsk(
  s: Session,
  row: RowView,
  view: SessionView,
  openDialog: OpenDialog | null,
  links: StepLinks,
  now: number,
): SummaryAsk {
  const item = row.item
  const isDialog = row.type === 'dialog'
  const underAsk =
    row.type === 'pr' ? row.noteLine : (item?.context ?? item?.instructions ?? (isDialog ? row.contextLine : null))
  const isPermission = isDialog && (openDialog?.kind === 'permission' || row.id.startsWith('dialog:permission:'))
  const kind: SummaryAsk['kind'] = isPermission
    ? 'permission'
    : isDialog
      ? 'dialog'
      : row.type === 'question'
        ? 'question'
        : row.type === 'pr'
          ? 'pr'
          : 'task'
  const desktopOnly =
    kind === 'task' &&
    (item?.options.length ?? 0) === 0 &&
    (item?.helps.length ?? 0) > 0 &&
    item!.helps.every(h => h.kind === 'open' || h.kind === 'terminal')
  const feedback = toSummaryRowFeedback(row, view, s, now)
  const options = (item?.options ?? []).slice(0, MAX_OPTIONS)
  const optionDescriptions = toOptionDescriptions(options, item?.optionDescriptions ?? {})
  const pr = item?.prAsk ? toSummaryPrAsk(item.prAsk, row.actions, s.prViews.views) : null

  return {
    id: row.id,
    kind,
    title: cutSummaryText(row.title, RECORD_LIMITS.ask),
    ...(row.commandLine ? { command: cutSummaryText(row.commandLine, 160) } : {}),
    context: underAsk ? cutSummaryText(underAsk, 160) : null,
    ...(row.pointLines ? { pointLines: row.pointLines } : {}),
    options,
    ...(optionDescriptions ? { optionDescriptions } : {}),
    rec: item?.rec ?? null,
    recReason: item?.recReason ? cutSummaryText(item.recReason, 120) : null,
    isDesignChoice: item?.kind === 'question' && item.isDesignChoice === true && item.options.length >= 2,
    ...(item && stopsAgent(item, s, now) ? { stopsAgent: true as const } : {}),
    desktopOnly,
    at: isDialog ? (row.at ?? 0) : (row.at ?? s.presence.lastReplyAt ?? 0),
    holdsUp: holdsUpSubjectsOf(s, row.id),
    steps: links.heldUpBy(row.id),
    actions: row.actions.map(a => a.label).slice(0, 6),
    rowVersion: view.drawnVersions.rows[row.id] ?? null,
    ...(feedback ? { feedback } : {}),
    ...(row.hasResponse ? { hasResponse: true } : {}),
    ...(isWithAgent(row, view.lastActions) ? { isWithAgent: true } : {}),
    ...(pr ? { pr } : {}),
  }
}

const MAX_FINDING_TITLE = 140

function toSummaryFinding(row: RowView, view: SessionView, s: Session, now: number): SummaryFinding | null {
  if (!row.finding) return null
  const feedback = toSummaryRowFeedback(row, view, s, now)
  return {
    id: row.id,
    kind: row.finding.kind,
    title: cutSummaryText(row.title, MAX_FINDING_TITLE),
    detail: row.detail ? cutSummaryText(row.detail, 140) : null,
    path: row.finding.path,
    at: row.at ?? row.finding.at,
    rowVersion: view.drawnVersions.rows[row.id] ?? null,
    ...(feedback ? { feedback } : {}),
    ...(row.hasResponse ? { hasResponse: true } : {}),
  }
}

/** Whether closed row `c` would open again if the message on its way were refused. */
function isUnconfirmed(s: Session, c: Closed | ClosedFinding): boolean {
  const last = s.lastActions[c.id]
  if (last === undefined || !isMessageOnItsWay(last, s)) return false

  return c.how === 'done' ? last.action === 'done' : isRowOpen(reopenOnFailure(s.ledger, c.id, last.at), c.id)
}

/**
 * The newest questions and tasks the person or the agent settled. It leaves out one that expired or no longer applies,
 * one that comes back with choices, and one whose message can still be refused.
 */
const toSummarySettled = (s: Session): string[] =>
  s.ledger.closed
    .filter(c => closedState(c) !== 'lapsed' && !isAskedForChoices(c) && !isUnconfirmed(s, c))
    .slice(-MAX_CLOSED)
    .map(c => c.id)

/**
 * The questions, tasks and findings that are not finished and wait on the agent, so no ask or finding in `listed` names
 * them. A closed row counts while its message is on its way and a refusal would open it again.
 */
function toSummaryHandedOff(s: Session, listed: ReadonlySet<string>): SummaryHandedOff[] {
  const { items, findings, closed, closedFindings } = s.ledger
  const askOf = (kind: 'question' | 'task', ask: string, at: number | null | undefined): SummaryHandedOff => ({
    kind,
    title: cutSummaryText(drawableText(ask), RECORD_LIMITS.ask),
    at: at ?? s.presence.lastReplyAt ?? 0,
  })
  const findingOf = (title: string, at: number): SummaryHandedOff => ({
    kind: 'finding',
    title: cutSummaryText(drawableText(title), MAX_FINDING_TITLE),
    at,
  })
  const canReopen = (c: Closed | ClosedFinding) => isUnconfirmed(s, c)
  const byId = new Map([
    ...closed
      .filter(c => !c.item?.prAsk && (canReopen(c) || isDoneNoticeDue(c, s)))
      .map(c => [c.id, askOf(c.kind, c.ask, c.item?.at)] as const),
    ...closedFindings.filter(canReopen).map(f => [f.id, findingOf(f.title, f.at)] as const),
    ...items.filter(i => !i.prAsk).map(i => [i.id, askOf(i.kind, i.ask, i.at)] as const),
    ...findings.map(f => [f.id, findingOf(f.title, f.at)] as const),
  ])

  return [...byId].flatMap(([id, row]) => (listed.has(id) ? [] : [row]))
}

function toSummaryPr(s: Session, view: SessionView, agent: string, d: SessionView['prs']['drawn'][number]): SummaryPr {
  const isSent = threadSentIn(view.lastActions)
  const status = readiness(d.pr, isSent, agent)
  const hasDanger = status.status === 'blocked'
  const tone: SummaryPr['tone'] = hasDanger ? 'error' : status.status === 'waiting' ? 'warning' : 'notice'
  return {
    ref: d.pr.ref,
    number: d.pr.number,
    title: cutSummaryText(d.pr.title, 120),
    status: cutSummaryText(status.text, 120),
    tone,
    isBranchOwner: s.prViews.branchRef === d.pr.ref || view.prs.branchRef === d.pr.ref,
    updatedAt: d.pr.fetchedAt ?? 0,
    actions: [],
    headSha: d.pr.headSha ?? null,
    ...(d.pr.url ? { url: d.pr.url } : {}),
    needsYou: prNeedsYou(d.pr, isSent) && !askedPrs(s.ledger).has(d.pr.ref),
  }
}

function latestOutcomes(
  outcomes: Readonly<Record<string, LocalPressOutcome>> | undefined,
  max = 16,
): Record<string, LocalPressOutcome> | undefined {
  if (!outcomes) return undefined
  const entries = Object.entries(outcomes)
  if (entries.length === 0) return undefined
  if (entries.length <= max) return Object.fromEntries(entries)
  return Object.fromEntries(entries.sort((a, b) => b[1].at - a[1].at).slice(0, max))
}
const MAX_SUMMARY_DELEGATES = 12

/** The session's helpers, up to `MAX_SUMMARY_DELEGATES`. Past that many, finished ones go first and blocked ones last. */
function toSummaryDelegates(s: Session, links: StepLinks): SummaryDelegate[] {
  const all = (s.ledger.overview?.children ?? [])
    .filter(c => c.kind === 'delegate')
    .map((c): SummaryDelegate => ({
      name: c.name,
      status: c.endedAt !== null ? 'finished' : (c.delegateState ?? 'working'),
      summary: c.summary ? cutSummaryText(c.summary, 100) : null,
      ref: c.ref,
      step: links.servedBy(c),
      since: Math.max(c.startedAt, c.movedAt ?? -Infinity),
      endedAt: c.endedAt,
    }))
  const inStatus = (is: (status: SummaryDelegate['status']) => boolean) => all.filter(d => is(d.status))
  const byNeed = [
    ...inStatus(s => s === 'blocked'),
    ...inStatus(s => s !== 'blocked' && s !== 'finished'),
    ...inStatus(s => s === 'finished'),
  ]
  const kept = new Set(byNeed.slice(0, MAX_SUMMARY_DELEGATES))
  return all.filter(d => kept.has(d))
}

/** `view` with a row for `openDialog` when it draws none, as a summary lists it. */
function withOpenDialog(view: SessionView, openDialog: OpenDialog | null, agent: string): SessionView {
  const hasDialogRow = view.needsYou.questions.some(r => r.type === 'dialog')
  return openDialog && !hasDialogRow ? withDialogRow(view, openDialog, agent) : view
}

const openAskRows = (view: SessionView): RowView[] => needsYouRows(view).filter(r => r.state.is === 'open')

/** What stopped session `s`, as a summary lists it: the stop its host reported, or a turn whose process ended. */
function summaryStop(s: Session): { at: number; title: string; reason: string; kind?: SummaryAsk['stopKind'] } | null {
  if (s.stop)
    return { at: s.stop.at, title: `Stopped: ${stopText(s.stop)}`, reason: stopText(s.stop), kind: s.stop.kind }
  const lost = lostTurn(s.presence)

  return lost && { at: lost.at, title: 'Stopped before it finished', reason: 'stopped before it finished' }
}

/**
 * How many asks a summary of session `s` lists: its stop, its open questions and tasks, and an open dialog `view`
 * draws no row for. A session list counts asks this way, so a Fleet's count matches the Fleet once opened.
 */
export function summaryAskCount(s: Session, view: SessionView, openDialog: OpenDialog | null, agent: string): number {
  return (summaryStop(s) ? 1 : 0) + openAskRows(withOpenDialog(view, openDialog, agent)).length
}

/**
 * Extracts a compact `SessionSummary` (~750 B typical) from a `Session` + `SessionView`.
 * Surfacing stops in `asks` as Tier-1 `stop` items guarantees waiting/stopped work never reads empty.
 */
export function sessionSummaryOf(input: SummaryInput): SessionSummary {
  const { session: s } = input
  const view = withOpenDialog(input.view, input.openDialog ?? null, input.agent)
  const links = stepLinksOf(s)
  const asks: SummaryAsk[] = []
  const stop = summaryStop(s)
  if (stop) {
    const resume = resumeOf(stop, s.lastActions, s.presence.turnsStarted, s.sent)
    const canResume = takesRemoteResume(s, input.remoteActions) && !resume.isSent
    asks.push({
      id: 'session',
      kind: 'stop',
      title: stop.title,
      context: null,
      options: [],
      rec: null,
      recReason: null,
      isDesignChoice: false,
      desktopOnly: false,
      at: stop.at,
      holdsUp: [],
      steps: [],
      actions: canResume ? ['Resume'] : [],
      rowVersion: view.drawnVersions.rows.session ?? null,
      ...(stop.kind === undefined ? {} : { stopKind: stop.kind }),
      lastResume:
        resume.pressedAt !== null
          ? {
              at: resume.pressedAt,
              failure: resume.failure,
              ...(resume.isUnconfirmed ? { isUnconfirmed: true as const } : {}),
            }
          : null,
    })
  }
  for (const r of openAskRows(view))
    asks.push(toSummaryAsk(s, r, view, input.openDialog ?? null, links, input.writtenAt))

  const findings = view.findings.rows
    .filter(r => r.state.is === 'open')
    .map(r => toSummaryFinding(r, view, s, input.writtenAt))
    .filter((f): f is SummaryFinding => f !== null)

  const handedOff = toSummaryHandedOff(s, new Set([...asks, ...findings].map(row => row.id)))

  const prs = view.prs.drawn.filter(d => d.state.is === 'open').map(d => toSummaryPr(s, view, input.agent, d))

  const asked = askedPrs(s.ledger)

  const delegates = toSummaryDelegates(s, links)
  const inferredRole: SessionRole =
    input.role ?? (delegates.length > 0 ? 'coordinator' : input.nativeParentKey ? 'delegate' : 'standalone')

  const state: SessionState =
    input.state ?? (stop ? 'stopped' : asks.length > 0 ? 'waiting' : s.presence.isTurnRunning ? 'running' : 'idle')

  const head = view.statusPage.head
    ? {
        title: cutSummaryText(view.statusPage.head.title, 100),
        description: view.statusPage.head.description ? cutSummaryText(view.statusPage.head.description, 140) : null,
      }
    : null

  const pressOutcomes = latestOutcomes(input.pressOutcomes, 16)
  const unsent = unsentWords(view.lastActions)

  return {
    format: 1,
    sessionKey: input.sessionKey,
    sessionId: input.sessionId,
    provider: input.provider,
    client: input.client,
    host: input.host,
    name: cutSummaryText(input.name, 80),
    project: input.project,
    repo: s.place?.repo ?? null,
    agent: input.agent,
    role: inferredRole,
    explicitParentKey: input.explicitParentKey ?? null,
    nativeParentKey: input.nativeParentKey ?? null,
    state,
    writtenAt: input.writtenAt,
    pid: input.pid ?? null,
    goal: s.ledger.overview?.goal?.text ? cutSummaryText(s.ledger.overview.goal.text, 120) : null,
    steps: links.steps,
    head,
    isTurnRunning: s.presence.isTurnRunning,
    isStopped: stop !== null,
    stopReason: stop?.reason ?? null,
    counts: {
      needsYou: asks.length,
      findings: findings.length,
      prs: prs.filter(pr => !asked.has(pr.ref)).length,
    },
    asks,
    findings,
    ...(unsent === null ? {} : { unsent }),
    ...(isMaybeStale(view.sync.ledger) ? { mayMissRows: true as const } : {}),
    handedOff,
    settled: toSummarySettled(s),
    prs,
    delegates,
    ...(input.role === 'coordinator' ? { hasCoordinatorLabel: true as const } : {}),
    unreachableSince: input.unreachableSince ?? null,
    unreachableWhy: input.unreachableWhy ?? null,
    capabilities: {
      canFocus: input.canFocus ?? false,
      remoteActions: input.remoteActions ?? [],
    },
    ...(pressOutcomes ? { pressOutcomes } : {}),
  }
}
