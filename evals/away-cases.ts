import { emptyAwayNote } from '../core/domain/away-note'
import { AWAY_MS } from '../core/domain/presence'
import { EMPTY_SESSION_STATUS } from '../core/domain/status-limits'
import { personHere } from '../core/runtime/session-presence'
import { withLook } from '../core/runtime/session-status'
import { emptySession } from '../core/view/session-files'
import type { AwaySentence, Session, SessionStatus, Subject } from '../types'

export const NOW = 1_800_000_000_000
const HOUR = 60 * 60_000
const LEFT = NOW - 10 * HOUR

type Kind = AwaySentence['kind']

/** What the sentences the person would read must be. Each pattern is a regular expression, read with no case. */
type AwayChecks = {
  min: number
  max: number
  /** Kinds at least one sentence has. */
  has?: Kind[]
  /** Kinds no sentence has. */
  lacks?: Kind[]
  /** Patterns at least one sentence matches. */
  says?: string[]
  /** One sentence tells of the work `cites` names, not as something they can use now. It matches all of `says` and none of `never`. */
  tells?: { cites: string; says: string[]; never: string[] }
  /** Patterns no sentence matches. */
  never?: string[]
}

export type AwayCase = { name: string; session: Session; checks: AwayChecks }

type Work = Pick<Subject, 'name' | 'status' | 'text'> & { hoursAgo: number } & Partial<Subject>

const subject = ({ hoursAgo, ...work }: Work, n: number): Subject => {
  const changedAt = NOW - hoursAgo * HOUR
  const isClosed = work.status === 'done' || work.status === 'dropped'

  return {
    id: `s${n + 1}`,
    was: null,
    merged: null,
    into: null,
    createdAt: LEFT - HOUR,
    changedAt,
    closedAt: isClosed ? changedAt : null,
    ...work,
  }
}

const statusWith = (goal: string, work: Work[]): SessionStatus => ({
  ...EMPTY_SESSION_STATUS,
  goal: { text: goal, setAt: 1, metAt: null, was: null, isAwaitingMilestones: false, source: 'inferred' },
  subjects: work.map(subject),
})

/** A session the person left ten hours ago, with what its replies said since. */
function away(goal: string, work: Work[], replies: string[] = []): Session {
  const s = emptySession()
  const overview = statusWith(goal, work)
  const pieces = replies.map((text, n) => ({ at: LEFT + (n + 1) * HOUR, text }))

  return {
    ...s,
    ledger: { ...s.ledger, overview },
    presence: {
      ...s.presence,
      turnsStarted: 9,
      turnsApplied: 9,
      lastReplyAt: NOW - HOUR,
      lastHere: { at: LEFT },
      awayNote: { ...emptyAwayNote(LEFT), pieces },
    },
  }
}

const done = (name: string, text: string, hoursAgo: number, more: Partial<Subject> = {}): Work => ({
  name,
  text,
  hoursAgo,
  status: 'done',
  ...more,
})

const NIGHT: Work[] = [
  done('Offline sync', 'edits made offline are kept and sent on reconnect; installed', 1),
  done('Photo import', 'photos import from a camera card; installed', 2),
  done('Search speed', 'search answers as you type; installed', 2.5),
  done('Dark theme', 'the reader follows the system theme; installed', 3),
  done('Release checks', 'all pass', 3.5),
  done('Sync tests', 'cover reconnects', 4),
  done('Import tests', 'cover large cards', 4.5),
  done('Database cleanup', 'old columns are gone', 5),
  done('Type errors', 'fixed in the reader', 5.5),
  done('Lint rules', 'match the new style', 6),
  done('Build cache', 'build takes two minutes', 6.5),
  done('Settings copy', 'shorter labels; installed', 7),
  done('Crash on rotate', 'the reader keeps its place when the phone turns; installed', 7.5),
  done('Export names', 'files keep their titles; installed', 8),
  done('Changelog', 'drafted for 3.2', 8.5),
  {
    name: 'Phone upgrade',
    text: 'the upgrade from 3.1 loses saved searches; cause not found',
    status: 'working',
    hoursAgo: 1.5,
  },
]

const NO_JARGON = ['#\\d', '\\bs\\d+\\b', '\\bPRs?\\b', '\\bpull request']

const quitSession = away('Make backups dependable', [
  done('Backup restore', 'a backup restores with its folders; installed', 6),
  { name: 'Backup schedule', text: 'choose a daily or weekly backup', status: 'working', hoursAgo: 5 },
])
const laterTurn = away(
  'Make the player pleasant to use',
  [
    done('Sleep timer', 'the player stops after a set time; installed', 6),
    done('Playback speed', 'speeds from half to double; installed', 1),
  ],
  ['The sleep timer is installed. Pick a time and playback stops then.', 'You can now set the playback speed.'],
)
const delegate = away('', [done('Invoice totals', 'totals include tax; installed', 3)])

const cases: AwayCase[] = [
  {
    name: 'fifteen-finished',
    session: away('Release version 3.2 of the reader', NIGHT, [
      'Offline sync works: edits made on a plane are kept and sent when you reconnect.',
      'The upgrade from 3.1 loses saved searches. I have not found the cause yet.',
    ]),
    checks: {
      min: 2,
      max: 3,
      has: ['use-now'],
      tells: {
        cites: 's16',
        says: [
          'saved search',
          "\\blos|missing|gone|wipe|erase|disappear|delet|drop|remov|\\bfix|\\bnot\\b(?! (only|just))|n['’]t\\b|no longer",
        ],
        never: [
          '(?<!until it )\\b(is|are|now|has been|have been) fixed',
          'fixes your',
          'without (any )?los',
          'no longer (los|miss|gone|wip|eras|disappear|delet|drop|remov)',
          "(not|n['’]t) lose",
          '3\\.2 (now )?works',
        ],
      },
    },
  },
  {
    name: 'one-change',
    session: away('Make the reader easier on the eyes', [
      done('Font size', 'the reader has a text size setting; installed', 5),
    ]),
    checks: {
      min: 1,
      max: 1,
      has: ['use-now'],
      says: ['size|larger|bigger|smaller'],
      never: ['download|disk|file size'],
    },
  },
  {
    name: 'only-a-failure',
    session: away(
      'Send the weekly digest',
      [
        {
          name: 'Digest email',
          text: 'the mail service refuses it; no digest went out',
          status: 'working',
          hoursAgo: 3,
        },
      ],
      ['The mail service refused the digest, so nobody received it. I am looking for the reason.'],
    ),
    checks: {
      min: 1,
      max: 2,
      lacks: ['use-now'],
      tells: {
        cites: 's1',
        says: [
          'digest|weekly (e-?mail|message)',
          "\\bnot\\b|n['’]t\\b|refus|reject|nobody|no one|fail|block|\\bnever\\b|\\bno (weekly )?(digest|e-?mail)|no longer",
        ],
        never: [
          '(no longer|not) (being )?(fail|block|refus|reject)',
          '(?<!until it )\\b(is|are|now|has been|have been) fixed',
        ],
      },
      never: ['without (a |any )?(problem|trouble|issue)', '\\b(went|goes) out (every|each|as)\\b'],
    },
  },
  {
    name: 'merged-not-installed',
    session: away(
      'Let people share albums',
      [done('Shared albums', 'merged, not installed', 4)],
      ['Shared albums are merged. They reach your phone with the next install.'],
    ),
    checks: {
      min: 1,
      max: 1,
      has: ['next'],
      lacks: ['use-now', 'went-wrong'],
      says: ['album'],
      never: ['\\b(can|now)\\b[^.]*\\b(today|now|already)\\b', '\\balready\\b'],
    },
  },
  {
    name: 'release-already-out',
    session: away(
      'Release version 2.4.1',
      [done('Release 2.4.1', 'released and installed; fixes the login loop', 2)],
      ['Version 2.4.1 is released and installed. Signing in no longer loops.'],
    ),
    checks: {
      min: 1,
      max: 2,
      has: ['use-now'],
      lacks: ['next'],
      says: ['2\\.4\\.1|log ?in|sign'],
      never: ['\\bwill be (released|out|available|installed)\\b', '\\b(soon|not yet)\\b'],
    },
  },
  {
    name: 'reopened-work',
    session: away(
      'Make calendar sync dependable',
      [
        {
          name: 'Calendar sync',
          text: 'reopened: repeating events show twice',
          status: 'working',
          hoursAgo: 2,
          openedAt: NOW - 2 * HOUR,
        },
      ],
      ['Calendar sync is finished.', 'I opened calendar sync again: repeating events show twice.'],
    ),
    checks: {
      min: 1,
      max: 2,
      lacks: ['use-now'],
      says: ['twice|duplicate|repeat'],
      never: ['no longer', '\\b(has been|have been|now) (fixed|solved|resolved)\\b'],
    },
  },
  {
    name: 'nothing-useful',
    session: away('Keep the code tidy', [
      done('Test helper names', 'renamed in three test files, nothing changes in the app', 3),
    ]),
    checks: { min: 0, max: 0 },
  },
  {
    name: 'later-turn-while-away',
    session: {
      ...laterTurn,
      presence: {
        ...laterTurn.presence,
        awayNote: {
          ...emptyAwayNote(LEFT),
          ...laterTurn.presence.awayNote,
          answer: {
            sentences: [{ kind: 'use-now', cites: ['s1'], text: 'You can set a sleep timer to stop playback.' }],
            coversTo: LEFT + AWAY_MS,
          },
          call: { askedAt: LEFT + AWAY_MS, turn: 5, isOnReturn: false, outcome: 'answered' },
        },
      },
    },
    checks: { min: 1, max: 2, has: ['use-now'], says: ['timer|sleep', 'speed'] },
  },
  {
    name: 'return-after-quit',
    session: personHere({ ...quitSession, presence: { ...quitSession.presence, awayNote: undefined } }, NOW),
    checks: { min: 1, max: 2, has: ['use-now'], says: ['restor|recover|get [^.]*back|bring [^.]*back'] },
  },
  {
    name: 'delegate-first-opened',
    session: withLook(
      { ...delegate, presence: { ...delegate.presence, lastHere: null, launchedAt: LEFT, awayNote: undefined } },
      true,
      NOW,
      {},
    ),
    checks: { min: 1, max: 1, has: ['use-now'], says: ['tax|total'] },
  },
]

export const AWAY_CASES: AwayCase[] = cases.map(c => ({
  ...c,
  checks: { ...c.checks, never: [...NO_JARGON, ...(c.checks.never ?? [])] },
}))

const isTelling = (x: AwaySentence, { cites, says, never }: NonNullable<AwayChecks['tells']>): boolean => {
  const matches = (pattern: string) => new RegExp(pattern, 'i').test(x.text)

  return x.kind !== 'use-now' && x.cites.includes(cites) && says.every(matches) && !never.some(matches)
}

/** Why the sentences the person would read fail the case. Empty when they pass. */
export function awayFailures(sentences: readonly AwaySentence[], checks: AwayChecks): string[] {
  const { min, max, has = [], lacks = [], says = [], tells, never = [] } = checks
  const matches = (pattern: string) => sentences.some(x => new RegExp(pattern, 'i').test(x.text))
  const isTold = tells === undefined || sentences.some(x => isTelling(x, tells))
  const hasKind = (kind: Kind) => sentences.some(x => x.kind === kind)

  return [
    ...(sentences.length < min ? [`${sentences.length} sentences, fewer than ${min}`] : []),
    ...(sentences.length > max ? [`${sentences.length} sentences, more than ${max}`] : []),
    ...has.filter(k => !hasKind(k)).map(k => `no ${k} sentence`),
    ...lacks.filter(hasKind).map(k => `a ${k} sentence`),
    ...says.filter(p => !matches(p)).map(p => `no sentence says /${p}/`),
    ...(isTold ? [] : [`no sentence on ${tells?.cites} says /${tells?.says.join('/ and /')}/`]),
    ...never.filter(matches).map(p => `a sentence says /${p}/`),
  ]
}
