import { API_ERROR_STOPS, isApiErrorStop } from './scoped-resume'
import { askNeedRank } from '../domain/ask-order'
import { sessionDisplayName, type Scope, type SessionKey } from '../domain/session-tree'
import type { ScopedAskRow, ScopedFindingRow } from './scoped-view'

export type ScopedGroup = {
  id: string
  title: string
  direct?: boolean
  sessionKey?: SessionKey
}

/** The group of the rows that hold a session up until the person acts, as an open dialog does. */
export const NEEDS_YOU_NOW = { id: 'urgent', title: 'Needs you now' } as const

export type ScopedAskGroup = ScopedGroup & { urgent: boolean; rows: ScopedAskRow[] }
type ScopedFindingGroup = ScopedGroup & { rows: ScopedFindingRow[] }

function scopedGroupKey(
  row: Pick<ScopedAskRow, 'sessionKey' | 'sessionName' | 'lineage' | 'lineageKeys'>,
  scope: Scope | undefined,
  directLabel: string,
): { id: string; label: string; direct: boolean; sessionKey?: SessionKey } {
  const fullNames = [...row.lineage, row.sessionName]
  const fullKeys =
    row.lineageKeys && row.lineageKeys.length === row.lineage.length ? [...row.lineageKeys, row.sessionKey] : null
  if (scope?.kind === 'fleet') {
    const rootIdx = fullKeys
      ? fullKeys.indexOf(scope.rootKey)
      : row.sessionKey === scope.rootKey
        ? row.lineage.length
        : -1
    const relStart = rootIdx >= 0 ? rootIdx + 1 : 0
    const relNames = fullNames.slice(relStart)
    if (relNames.length === 0) return { id: 'direct', label: directLabel, direct: true }
    const label = sessionDisplayName(relNames[0] ?? row.sessionName)
    const childKey = fullKeys?.[relStart]
    const sessionKey = childKey ?? (relNames.length === 1 ? row.sessionKey : undefined)
    return { id: childKey ? `child:${childKey}` : `child:${label.toLowerCase()}`, label, direct: false, sessionKey }
  }
  const label = sessionDisplayName(fullNames[0] ?? row.sessionName)
  const rootKey = fullKeys?.[0]
  const sessionKey = rootKey ?? (fullNames.length === 1 ? row.sessionKey : undefined)
  return { id: rootKey ? `root:${rootKey}` : `root:${label.toLowerCase()}`, label, direct: false, sessionKey }
}

export const askKindRank = (kind: ScopedAskRow['ask']['kind']): number => (kind === 'pr' ? 2 : kind === 'task' ? 1 : 0)

function compareAskRecency(a: ScopedAskRow, b: ScopedAskRow): number {
  const aUnknown = a.ask.at <= 0
  const bUnknown = b.ask.at <= 0
  if (aUnknown !== bUnknown) return aUnknown ? -1 : 1
  if (a.ask.at !== b.ask.at) return b.ask.at - a.ask.at
  return a.sessionKey.localeCompare(b.sessionKey) || a.ask.id.localeCompare(b.ask.id)
}

/** Whether the ask is a question that its agent has stopped for. */
export const isStopping = ({ ask }: ScopedAskRow): boolean => ask.stopsAgent === true

const compareStopping = (a: ScopedAskRow, b: ScopedAskRow): number => Number(isStopping(b)) - Number(isStopping(a))

/** Questions before tasks, tasks before pull requests, then the more urgent, then the newer. */
export function compareGroupedAsks(a: ScopedAskRow, b: ScopedAskRow): number {
  const kindDiff = askKindRank(a.ask.kind) - askKindRank(b.ask.kind)
  if (kindDiff !== 0) return kindDiff
  return askNeedRank(a.ask) - askNeedRank(b.ask) || compareAskRecency(a, b)
}

/**
 * As `compareGroupedAsks`, with the questions that stopped an agent first, then the asks of session `own` first among
 * the questions, and among the tasks. Those compare as equal, so a stable sort keeps them as the session's summary lists
 * them, which is the order of its own Asks tab.
 */
export function compareAsksOwnFirst(own: SessionKey): (a: ScopedAskRow, b: ScopedAskRow) => number {
  const otherRank = (row: ScopedAskRow) => (row.sessionKey === own ? 0 : 1)

  return (a, b) => {
    const kindDiff = askKindRank(a.ask.kind) - askKindRank(b.ask.kind)
    const placeDiff = kindDiff || compareStopping(a, b) || otherRank(a) - otherRank(b)
    const areBothOwn = otherRank(a) === 0 && otherRank(b) === 0

    return placeDiff !== 0 || areBothOwn ? placeDiff : compareGroupedAsks(a, b)
  }
}

function compareUrgentAsks(a: ScopedAskRow, b: ScopedAskRow): number {
  return compareAskRecency(a, b)
}

export const findingKindRank = (kind: ScopedFindingRow['finding']['kind']): number => (kind === 'issue' ? 0 : 1)

/** Issues before opportunities, then the newer. */
export function compareGroupedFindings(a: ScopedFindingRow, b: ScopedFindingRow): number {
  const kindDiff = findingKindRank(a.finding.kind) - findingKindRank(b.finding.kind)
  if (kindDiff !== 0) return kindDiff
  if (a.finding.at !== b.finding.at) return b.finding.at - a.finding.at
  return a.sessionKey.localeCompare(b.sessionKey) || a.finding.id.localeCompare(b.finding.id)
}

export function groupScopedAsks(
  asks: readonly ScopedAskRow[],
  scope?: Scope,
  showsResumeResult = false,
): ScopedAskGroup[] {
  const isMultiSession = scope !== undefined && scope.kind !== 'session'
  const apiErrorStops: ScopedAskRow[] = []
  const urgent: ScopedAskRow[] = []
  const byDomain = new Map<
    string,
    {
      label: string
      direct: boolean
      sessionKey?: SessionKey
      hasStopping: boolean
      hasQuestion: boolean
      hasTier2: boolean
      latestQuestionAt: number
      latestAt: number
      rows: ScopedAskRow[]
    }
  >()
  for (const row of asks) {
    if (isMultiSession && isApiErrorStop(row)) {
      apiErrorStops.push(row)
      continue
    }
    if (row.tier === 1) {
      urgent.push(row)
      continue
    }
    const { id, label, direct, sessionKey } = scopedGroupKey(row, scope, 'Asks')
    let entry = byDomain.get(id)
    if (!entry) {
      entry = {
        label,
        direct,
        sessionKey,
        hasStopping: false,
        hasQuestion: false,
        hasTier2: false,
        latestQuestionAt: 0,
        latestAt: 0,
        rows: [],
      }
      byDomain.set(id, entry)
    }
    if (isStopping(row)) entry.hasStopping = true
    if (row.ask.kind === 'question') {
      entry.hasQuestion = true
      if (row.ask.at > entry.latestQuestionAt) entry.latestQuestionAt = row.ask.at
    }
    if (row.tier === 2) entry.hasTier2 = true
    if (row.ask.at > entry.latestAt) entry.latestAt = row.ask.at
    entry.rows.push(row)
  }
  const groups: ScopedAskGroup[] = []
  if (apiErrorStops.length > 0 || (isMultiSession && showsResumeResult))
    groups.push({ ...API_ERROR_STOPS, urgent: true, rows: apiErrorStops })
  if (urgent.length > 0) {
    groups.push({ ...NEEDS_YOU_NOW, urgent: true, rows: [...urgent].sort(compareUrgentAsks) })
  }
  const domainGroups = [...byDomain.entries()].sort(([, a], [, b]) => {
    if (a.hasStopping !== b.hasStopping) return a.hasStopping ? -1 : 1
    if (a.direct !== b.direct) return a.direct ? -1 : 1
    if (a.hasQuestion !== b.hasQuestion) return a.hasQuestion ? -1 : 1
    if (a.hasTier2 !== b.hasTier2) return a.hasTier2 ? -1 : 1
    const recencyDiff =
      (b.hasQuestion ? b.latestQuestionAt : b.latestAt) - (a.hasQuestion ? a.latestQuestionAt : a.latestAt)
    if (recencyDiff !== 0) return recencyDiff
    return a.label.localeCompare(b.label)
  })
  const singleSession = scope?.kind === 'session' && domainGroups.length === 1
  for (const [id, entry] of domainGroups) {
    const direct = singleSession || entry.direct
    groups.push({
      id,
      title: singleSession ? 'Asks' : entry.label,
      urgent: false,
      direct,
      ...(!direct && entry.sessionKey ? { sessionKey: entry.sessionKey } : {}),
      rows: [...entry.rows].sort(compareGroupedAsks),
    })
  }
  return groups
}

export function groupScopedFindings(findings: readonly ScopedFindingRow[], scope?: Scope): ScopedFindingGroup[] {
  const byDomain = new Map<
    string,
    {
      label: string
      direct: boolean
      sessionKey?: SessionKey
      hasIssue: boolean
      latestIssueAt: number
      latestAt: number
      rows: ScopedFindingRow[]
    }
  >()
  for (const row of findings) {
    const { id, label, direct, sessionKey } = scopedGroupKey(row, scope, 'Findings')
    let entry = byDomain.get(id)
    if (!entry) {
      entry = { label, direct, sessionKey, hasIssue: false, latestIssueAt: 0, latestAt: 0, rows: [] }
      byDomain.set(id, entry)
    }
    if (row.finding.kind === 'issue') {
      entry.hasIssue = true
      if (row.finding.at > entry.latestIssueAt) entry.latestIssueAt = row.finding.at
    }
    if (row.finding.at > entry.latestAt) entry.latestAt = row.finding.at
    entry.rows.push(row)
  }
  const sorted = [...byDomain.entries()].sort(([, a], [, b]) => {
    if (a.direct !== b.direct) return a.direct ? -1 : 1
    if (a.hasIssue !== b.hasIssue) return a.hasIssue ? -1 : 1
    const recencyDiff = (b.hasIssue ? b.latestIssueAt : b.latestAt) - (a.hasIssue ? a.latestIssueAt : a.latestAt)
    if (recencyDiff !== 0) return recencyDiff
    return a.label.localeCompare(b.label)
  })
  const singleSession = scope?.kind === 'session' && sorted.length === 1
  return sorted.map(([id, entry]) => {
    const direct = singleSession || entry.direct
    return {
      id,
      title: singleSession ? 'Findings' : entry.label,
      direct,
      ...(!direct && entry.sessionKey ? { sessionKey: entry.sessionKey } : {}),
      rows: [...entry.rows].sort(compareGroupedFindings),
    }
  })
}
