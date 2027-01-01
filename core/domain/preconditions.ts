import type { Session } from '../../types'
import { prName } from './forge'
import { choiceOf, isChoiceId } from './choices'
import { capitalized } from './press-labels'
import { GOAL_RESULT_ID, shownResult } from './goal-result'
import { shortHash } from './short-hash'

/**
 * What must still hold when a host applies a press, or it sends nothing: the row as the look drew it, the head commit
 * of the PR the look drew, or a time the press must run before. A Cancel names the time of the press it takes back, and
 * an Undo on a row with no held message names `NOTHING_HELD`, so each leaves the message of a newer press on the row alone.
 */
export type Precondition =
  | { kind: 'row-version'; row: string; version: string }
  | { kind: 'pr-head-sha'; ref: string; sha: string }
  | { kind: 'held-press'; row: string; at: number }
  | { kind: 'expires-at'; at: number }

/** The `at` of a `held-press` check from a row that was drawn with no held message. */
export const NOTHING_HELD = 0

/** How long a press written for a host to apply later stays good: a Herdr look's press file or a companion's command. */
export const PRESS_LIFETIME_MS = 24 * 60 * 60_000

/** How long a press made across sessions or machines (Scoped Inbox / remote clients) stays good before expiring. */
export const REMOTE_PRESS_EXPIRY_MS = 2 * 60_000

/** Clamps or appends an `expires-at` precondition so remote presses never fire after `expiryMs`. */
export function withRemoteExpiry(
  when: readonly Precondition[],
  now: number,
  expiryMs: number = REMOTE_PRESS_EXPIRY_MS,
): Precondition[] {
  const deadline = now + expiryMs
  let hasExpiry = false
  const next = when.map(c => {
    if (c.kind !== 'expires-at') return c
    hasExpiry = true
    return { kind: 'expires-at' as const, at: Math.min(c.at, deadline) }
  })

  return hasExpiry ? next : [...next, { kind: 'expires-at', at: deadline }]
}

/** What a row's version reads of a session. */
type RowSource = Pick<Session, 'ledger' | 'stop'> & { presence: Pick<Session['presence'], 'turnsStarted'> }

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

/** JSON with each object's keys sorted and undefined fields left out, so two copies of a row read alike. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(v => (v === undefined ? 'null' : canonical(v))).join(',')}]`
  if (!isRecord(value)) return JSON.stringify(value) ?? 'null'
  const fields = Object.keys(value)
    .filter(key => value[key] !== undefined)
    .sort()
    .map(key => `${JSON.stringify(key)}:${canonical(value[key])}`)

  return `{${fields.join(',')}}`
}

function indexedRows(ledger: RowSource['ledger']) {
  const byId = <T extends { id: string }>(rows: readonly T[], which: 'first' | 'last') => {
    const found = new Map<string, T>()
    for (const row of rows) if (which === 'last' || !found.has(row.id)) found.set(row.id, row)
    return found
  }

  return {
    items: byId(ledger.items, 'first'),
    findings: byId(ledger.findings, 'first'),
    closed: byId(ledger.closed, 'last'),
    closedFindings: byId(ledger.closedFindings, 'last'),
  }
}

/**
 * Row `id` as the person sees it, which a press checks before it acts: its open item without the Codex dialog it
 * copies, its finding, and its newest closed record and closed finding. Its last press is left out, so a second press
 * on the row acts. The goal's row holds only the goal's text and the removed goal, since the Status
 * call rewrites the goal's other fields routinely. The session's row, which Resume presses, holds its stop and how
 * many turns started, so a Resume drawn for one stop never continues past another. A choice's row holds the choice,
 * and the row of what a met goal made holds that.
 */
export function rowFields(s: RowSource, id: string): unknown[] {
  return fieldsOf(s, id)
}

function fieldsOf(s: RowSource, id: string, rows?: ReturnType<typeof indexedRows>): unknown[] {
  if (id === 'session') return [s.stop, s.presence.turnsStarted]
  const l = s.ledger
  if (id === 'goal') {
    const o = l.overview

    return [o?.goal?.text ?? null, o?.goalRemoved?.goal.text ?? null]
  }
  if (id === GOAL_RESULT_ID) return [shownResult(l.overview)]
  if (isChoiceId(id)) return [choiceOf(l.overview, id)]
  const item = rows ? rows.items.get(id) : l.items.find(row => row.id === id)

  return [
    item ? { ...item, dialog: undefined } : null,
    (rows ? rows.findings.get(id) : l.findings.find(row => row.id === id)) ?? null,
    (rows ? rows.closed.get(id) : l.closed.findLast(row => row.id === id)) ?? null,
    (rows ? rows.closedFindings.get(id) : l.closedFindings.findLast(row => row.id === id)) ?? null,
  ]
}

const versionOf = (fields: unknown[]) => shortHash(canonical(fields))

export function rowFieldReader(s: RowSource, ids: ReadonlySet<string>) {
  const ordinary = ids.size - Number(ids.has('session')) - Number(ids.has('goal'))
  const rows = ordinary > 1 ? indexedRows(s.ledger) : undefined
  return (id: string) => fieldsOf(s, id, rows)
}

/** The versions of every row in one draw, using the same first open and last closed records as a single press. */
export function rowVersions(s: RowSource, ids: readonly string[]): Record<string, string> {
  const unique = new Set(ids)
  const read = rowFieldReader(s, unique)
  return Object.fromEntries(Array.from(unique, id => [id, versionOf(read(id))]))
}

/** A short hash of row `id`'s `rowFields`, which a look's press carries. */
export function rowVersion(s: RowSource, id: string): string {
  return versionOf(rowFields(s, id))
}

/**
 * Why a press must not run, as its row reads it, from the first of `when` that no longer holds on the saved session
 * `s` at `now`, or null when all hold. A PR head check fails while the saved view has no head.
 */
export function refusal(
  s: RowSource & Pick<Session, 'prViews' | 'lastActions'>,
  when: readonly Precondition[] | undefined,
  now: number,
): string | null {
  for (const c of when ?? []) {
    if (c.kind === 'row-version' && rowVersion(s, c.row) !== c.version)
      return 'This changed before your press. Nothing was sent.'
    if (c.kind === 'pr-head-sha') {
      const pr = s.prViews.views[c.ref]
      if (pr && pr.headSha === undefined)
        return `The commit of ${prName(c.ref, pr.number)} is not known. Nothing was sent. Refresh the PRs tab, then press again.`
      if (pr && pr.headSha !== c.sha)
        return `${capitalized(prName(c.ref, pr.number))} has new commits since you pressed. Nothing was sent.`
    }
    if (c.kind === 'held-press') {
      const last = s.lastActions[c.row]
      const isNewerHeld = last?.delivery?.state === 'held' && last.at !== c.at
      const label = c.at === NOTHING_HELD ? 'Undo' : 'Cancel'
      if (isNewerHeld) return `This ${label} was for an earlier press, so the newer one still goes.`
    }
    if (c.kind === 'expires-at' && now >= c.at) return 'This press is too old to run. Nothing was sent.'
  }

  return null
}

const isText = (x: unknown) => typeof x === 'string' && x.length <= 1000

function isPrecondition(x: unknown): x is Precondition {
  if (!isRecord(x)) return false
  switch (x.kind) {
    case 'row-version':
      return isText(x.row) && isText(x.version)
    case 'pr-head-sha':
      return isText(x.ref) && isText(x.sha)
    case 'held-press':
      return isText(x.row) && typeof x.at === 'number' && Number.isFinite(x.at)
    case 'expires-at':
      return typeof x.at === 'number' && Number.isFinite(x.at)
    default:
      return false
  }
}

/** The checks a press carries, read from a file or a call: none when absent, null when they are not a list of known checks. */
export function preconditionsOf(raw: unknown): Precondition[] | null {
  if (raw === undefined) return []

  return Array.isArray(raw) && raw.length <= 16 && raw.every(isPrecondition) ? raw : null
}
