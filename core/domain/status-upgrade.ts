import type { Child, ChildKind, DelegateState, SessionStatus, StatusHead, Subject, SubjectStatus } from '../../types'
import { droppedMilestoneIds, goalFields } from './status-upgrade-goal'
import { decisionsOf, stillNeedsOf } from './status-upgrade-steps'
import {
  clipWords,
  DESCRIPTION_KEPT,
  EMPTY_SESSION_STATUS,
  NAME_KEPT,
  nameKey,
  STATUSES,
  OPEN_SUBJECTS,
  TEXT_KEPT,
} from './status-limits'
import type { OpenStatus } from './status-limits'
import { savedWorkLinks } from './status-work-links'

const CHILD_KINDS: readonly ChildKind[] = ['subagent', 'workflow', 'delegate']
const DELEGATE_STATES: readonly DelegateState[] = ['working', 'blocked', 'finished']

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function time(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** Statuses an earlier build saved. An ask linked to the subject now marks one that waited on the person. */
const DROPPED_STATUSES: Record<string, SubjectStatus> = { 'waits-on-you': 'queued', problem: 'queued' }

/** An earlier build kept a merge in `was`, as "<name> folded in" or "<name> folded in; was: <plan>". */
const OLD_MERGE = /^(.+?) folded in(?:; was: (.*))?$/s

function wasAndMerged(was: unknown, merged: unknown): Pick<Subject, 'was' | 'merged'> {
  const old = typeof was === 'string' && typeof merged !== 'string' ? OLD_MERGE.exec(was) : null
  if (old) return { was: old[2] ?? null, merged: old[1]! }

  return { was: typeof was === 'string' ? was : null, merged: typeof merged === 'string' ? merged : null }
}

/**
 * When a closed subject with no known start was created: just before it closed. Most work opens in one answer and
 * closes in a later one, so such work closes its milestone, as it did before subjects saved when they opened.
 */
export function createdBeforeClosing(closedAt: number): number {
  return closedAt - 1
}

function subjectOf(saved: unknown): Subject | null {
  const s = saved as Partial<Record<keyof Subject, unknown>> | null
  const status = STATUSES.find(x => x === s?.status) ?? DROPPED_STATUSES[String(s?.status)]
  const changedAt = time(s?.changedAt)
  const keptAt = time(s?.keptAt)
  const openedAt = time(s?.openedAt)
  if (!s || typeof s.id !== 'string' || typeof s.name !== 'string' || !status || changedAt === null) return null
  const closedAt = time(s.closedAt) ?? (status === 'done' || status === 'dropped' ? changedAt : null)

  return {
    id: s.id,
    name: s.name,
    status,
    text: text(s.text),
    ...wasAndMerged(s.was, s.merged),
    createdAt: time(s.createdAt) ?? (closedAt === null ? changedAt : createdBeforeClosing(closedAt)),
    changedAt,
    closedAt,
    ...(openedAt === null ? {} : { openedAt }),
    ...(keptAt === null ? {} : { keptAt }),
    ...stillNeedsOf(s.stillNeeds),
    into: typeof s.into === 'string' ? s.into : null,
  }
}

/** What a saved delegate's inbox said, with the field left out when nobody had asked. */
function nothingNeededOf(saved: unknown): Pick<Child, 'nothingNeeded'> {
  if (saved === undefined) return {}
  const until = (saved as Partial<Record<'until', unknown>> | null)?.until

  return { nothingNeeded: until === null || time(until) !== null ? { until: time(until) } : null }
}

/** A saved child, or null for one wrongly shaped or of a kind no build makes now, such as an earlier build's `background` command. */
function childOf(saved: unknown): Child | null {
  const c = saved as Partial<Record<keyof Child, unknown>> | null
  const kind = CHILD_KINDS.find(k => k === c?.kind)
  const startedAt = time(c?.startedAt)
  const movedAt = time(c?.movedAt)
  if (!c || typeof c.id !== 'string' || typeof c.ref !== 'string' || !kind || startedAt === null) return null

  return {
    id: c.id,
    ref: c.ref,
    kind,
    name: text(c.name),
    subjectId: typeof c.subjectId === 'string' ? c.subjectId : null,
    startedAt,
    endedAt: time(c.endedAt),
    lastActivityAt: time(c.lastActivityAt),
    delegateState: DELEGATE_STATES.find(state => state === c.delegateState) ?? null,
    ...(typeof c.summary === 'string' && c.summary.trim() ? { summary: c.summary } : {}),
    ...(movedAt === null ? {} : { movedAt }),
    ...nothingNeededOf(c.nothingNeeded),
  }
}

/** The statuses a Status saved before subjects had, as a subject's status; null for one that closed. */
const OLD_STATUS: Record<string, OpenStatus | null> = {
  working: 'working',
  queued: 'queued',
  'waits-on-you': 'queued',
  'waits-on-other': 'waits-on-other',
  problem: 'queued',
  unknown: 'queued',
  done: null,
  'ruled-out': null,
}

/** A goal an earlier build saved, as a head with no description. The next Status call writes the description. */
function headOfGoal(goal: unknown): StatusHead | null {
  const title = clipWords(text(goal), DESCRIPTION_KEPT)

  return title === '' ? null : { title, description: '' }
}

function headOf(saved: unknown): StatusHead | null {
  const h = saved as Partial<Record<keyof StatusHead, unknown>> | null | undefined
  const title = text(h?.title)
  const description = text(h?.description)
  const describedAt = time(h?.describedAt)
  if (title === '') return null

  return description !== '' && describedAt !== null ? { title, description, describedAt } : { title, description }
}

/**
 * A Status saved before subjects, as subjects. Its streams, work and problems that were still open become subjects
 * dated at the last look, since the person saw them then. With no look there is no honest time to give them, and the
 * person never read that page, so only the headline carries over, as the head.
 */
function fromLists(o: Record<string, unknown>): SessionStatus {
  const lastLookAt = time(o.lastLookAt)
  const items =
    lastLookAt === null ? [] : ['workstreams', 'queue', 'open'].flatMap(k => (Array.isArray(o[k]) ? o[k] : []))
  const subjects = items
    .flatMap((raw: unknown) => {
      const item = raw as { status?: unknown; text?: unknown; detail?: unknown } | null
      const status = OLD_STATUS[String(item?.status)] ?? null
      if (!status || typeof item?.text !== 'string') return []

      return [
        { status, name: clipWords(item.text, NAME_KEPT), text: typeof item.detail === 'string' ? item.detail : '' },
      ]
    })
    .filter((s, n, all) => all.findIndex(t => nameKey(t.name) === nameKey(s.name)) === n)
    .slice(0, OPEN_SUBJECTS)
    .map((s, n): Subject => ({
      id: `s${n + 1}`,
      ...s,
      text: clipWords(s.text, TEXT_KEPT),
      was: null,
      merged: null,
      createdAt: lastLookAt!,
      changedAt: lastLookAt!,
      closedAt: null,
      into: null,
    }))

  return {
    ...EMPTY_SESSION_STATUS,
    head: headOfGoal(o.headline),
    subjects,
    nextId: subjects.length + 1,
    lastLookAt,
  }
}

/** The saved subjects a look missed, kept for the subjects in `ids`. A Status saved before them had none. */
function missedOf(saved: unknown, ids: ReadonlySet<string>): Record<string, number | null> {
  const entries = typeof saved === 'object' && saved !== null ? Object.entries(saved) : []

  return Object.fromEntries(entries.filter(([id, at]) => ids.has(id) && (at === null || time(at) !== null)))
}

/**
 * When the newest of `children` ended, or null when none has. A Status saved before `lastCallReadAt` existed counts
 * the finishes it holds as read, so the first call after the upgrade lists none of them.
 */
function newestEnd(children: Child[]): number | null {
  const ends = children.flatMap(c => (c.endedAt === null ? [] : [c.endedAt]))

  return ends.length === 0 ? null : Math.max(...ends)
}

/** A saved Status, from this build or an earlier one, with anything wrongly shaped left out. Null for none. */
export function upgradeStatus(saved: unknown): SessionStatus | null {
  const o = saved as Record<string, unknown> | null | undefined
  if (typeof o !== 'object' || o === null) return null
  if (typeof o.headline === 'string') return fromLists(o)
  if (!Array.isArray(o.subjects)) return null
  const subjects = o.subjects.map(subjectOf).filter((s): s is Subject => s !== null)
  const children = Array.isArray(o.children) ? o.children.map(childOf).filter((c): c is Child => c !== null) : []
  const goal = goalFields(o, subjects)
  const dropped = droppedMilestoneIds(goal.milestones)
  const look = o.look as { startedAt?: unknown } | null | undefined
  const lookAt = time(look?.startedAt)

  return {
    head: 'head' in o ? headOf(o.head) : headOfGoal(o.goal),
    subjects,
    children,
    askSubjects: savedWorkLinks(o.askSubjects, dropped),
    prSubjects: savedWorkLinks(o.prSubjects, dropped),
    nextId: Math.max(time(o.nextId) ?? 1, subjects.length + 1),
    nextChildId: Math.max(time(o.nextChildId) ?? 1, children.length + 1),
    lastLookAt: time(o.lastLookAt),
    missedInLastLook: missedOf(
      o.missedInLastLook,
      new Set([...subjects, ...children, ...goal.milestones].map(w => w.id)),
    ),
    look: lookAt === null ? null : { startedAt: lookAt },
    lastCallReadAt: 'lastCallReadAt' in o ? time(o.lastCallReadAt) : newestEnd(children),
    changedAt: time(o.changedAt),
    quietCalls: time(o.quietCalls) ?? 0,
    ...goal,
    ...decisionsOf(o.decided),
  }
}
