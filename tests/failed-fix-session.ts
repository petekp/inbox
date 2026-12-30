import type { LastAction, Session } from '../types'
import { checkKey } from '../core/domain/prs'
import { prMarkId } from '../core/view/pr-rows'
import { pressRowId } from '../core/view/pr-press'
import type { PrPress } from '../core/view/pr-press'
import { linkRowId } from '../core/view/status-links'
import { BLOCKED_PR } from './session-helpers'
import { statusOf } from './steps-helpers'

const REFS = ['acme/app#12', 'acme/app#13'] as const

export const NOT_SENT = 'the chat is closed'
export const FIXES = REFS.map((ref, n) => ({
  ref,
  line: linkRowId(`m${n + 1}`, prMarkId(ref)),
  press: { action: 'check-fix', ref, check: checkKey({ name: 'test' }) } satisfies PrPress,
}))

export function withFailedFixes<S extends Session>(s: S, now: number): S {
  const status = statusOf(
    [
      ['Ship the parser', 'waits-on-other'],
      ['Ship the menu', 'waits-on-other'],
    ],
    now,
  )
  const texts = ['Dana tries it on the phone', 'Sam reads the copy']
  const last: LastAction = {
    kind: 'handoff',
    action: 'check-fix',
    text: 'Fix',
    at: now - 1000,
    turnsStarted: 0,
    delivery: { state: 'failed', reason: NOT_SENT },
  }
  const viewOf = (ref: string, number: number) => ({
    ...BLOCKED_PR,
    ref,
    number,
    url: `https://github.com/acme/app/pull/${number}`,
    mergeable: 'MERGEABLE',
    reviewDecision: 'APPROVED',
    checks: [{ name: 'test', bucket: 'fail' as const, url: null }],
    fetchedAt: now,
  })

  return {
    ...s,
    ledger: {
      ...s.ledger,
      items: [],
      prs: [...REFS],
      overview: {
        ...status,
        milestones: status.milestones.map((m, n) => ({ ...m, text: texts[n] ?? '' })),
        prSubjects: Object.fromEntries(REFS.map((ref, n) => [ref, [`m${n + 1}`]])),
      },
    },
    lastActions: Object.fromEntries(FIXES.map(f => [pressRowId(f.press), last])),
    prViews: { ...s.prViews, views: Object.fromEntries(REFS.map((ref, n) => [ref, viewOf(ref, 12 + n)])) },
    presence: { ...s.presence, isTurnRunning: false, back: null },
  }
}
