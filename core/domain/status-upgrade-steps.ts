import { listInputOf } from './presence'
import type { Decision, Milestone, SessionStatus, StepLine } from '../../types'

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** What finished work a saved Status holds still needs, or nothing when it is missing or wrongly shaped. */
export function stillNeedsOf(saved: unknown): Pick<Milestone, 'stillNeeds'> {
  return isText(saved) ? { stillNeeds: saved } : {}
}

/** A saved milestone's step line, or nothing when it is missing or wrongly shaped. The next Status call writes it again. */
export function stepLineOf(saved: unknown): Pick<Milestone, 'step'> {
  const s = saved as Partial<Record<keyof StepLine, unknown>> | null | undefined
  if (!isText(s?.work) || !isTime(s.at) || !Array.isArray(s.who)) return {}

  return { step: { who: s.who.filter(isText), work: s.work, next: isText(s.next) ? s.next : '', at: s.at } }
}

/** The look under way in a saved Status, with the person's use of the page in it, or null for none. */
export function lookOf(saved: unknown): SessionStatus['look'] {
  const look = saved as { startedAt?: unknown; listInput?: unknown } | null | undefined
  if (!isTime(look?.startedAt)) return null
  const listInput = listInputOf(look.listInput)

  return { startedAt: look.startedAt, ...(listInput && { listInput }) }
}

/** The choices a saved Status holds, with any wrongly shaped one left out, and up to when the person has seen them. */
export function decisionsOf(saved: unknown, seenAt: unknown): Pick<SessionStatus, 'decided' | 'decidedSeenAt'> {
  const decided = (Array.isArray(saved) ? saved : []).flatMap((raw: unknown): Decision[] => {
    const d = raw as Partial<Record<keyof Decision, unknown>> | null
    if (!isText(d?.what) || !isTime(d.at)) return []

    return [
      {
        at: d.at,
        what: d.what,
        why: isText(d.why) ? d.why : '',
        ...(isTime(d.seenAt) ? { seenAt: d.seenAt } : {}),
        ...(d.wasListed === true ? { wasListed: true } : {}),
        ...(isTime(d.lineSeenAt) ? { lineSeenAt: d.lineSeenAt } : {}),
      },
    ]
  })

  return decided.length === 0 ? {} : { decided, ...(isTime(seenAt) ? { decidedSeenAt: seenAt } : {}) }
}
